/**
 * Static analysis over one submitted script.
 *
 * The type checker (compiler.ts) answers "is this TypeScript valid". This pass
 * answers the questions a type checker cannot: which steps the user is
 * approving (phases, commands, artifact ids), and which of the PRD's script
 * rules (chapter 2, §2.11) the source breaks.
 *
 * Rule numbers are the engine's own catalogue (PRD OQ-8 leaves the numbering to
 * the implementation): 9001 facade callable aliased, 9002 Node/Web API used,
 * 9003 non-deterministic primitive used, 9004 phase marker invalid, 9005
 * world.run command name not a literal, 9006 artifact id / report tag invalid,
 * 9007 duplicate literal subagent name, 9008 typed answer not a local type,
 * 9009 import/export present, 9010 declare modifier present, 9012 hole rule,
 * 9013 more than one primary artifact, 9014 preset declared outside the top
 * level, 9015 report item not JSON-serializable.
 */
import ts from 'typescript';
import { emptyManifest } from './types.js';
const FORBIDDEN_GLOBALS = new Set([
    'process',
    'require',
    'fetch',
    'Buffer',
    'XMLHttpRequest',
    'WebSocket',
    'Deno',
    'Bun',
    'importScripts',
    'setImmediate',
]);
const FACADE_CALLABLES = new Set([
    'agent',
    'phase',
    'hole',
    'report',
    'log',
    'model',
    'channel',
    'future',
    'world',
    'files',
    'git',
    'artifact',
]);
const FANOUT_METHODS = new Set(['map', 'forEach', 'flatMap', 'filter', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex']);
const PRESET_KINDS = new Set(['chart', 'table', 'metrics', 'board']);
const CONTENT_KINDS = new Set(['file', 'markdown']);
const ARTIFACT_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export function analyze(source, file) {
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const diagnostics = [];
    const manifest = emptyManifest();
    const declaredTypes = new Set();
    const agentNames = new Map();
    const holeNames = new Set();
    const phaseOccurrences = [];
    // Parallel is a static hint for the confirmation plan: an ask inside a
    // fan-out callback, a Promise.all, or a future() start. Runtime scheduling
    // still decides what actually runs at the same time.
    const phaseParallel = new Set();
    // Phase → responsible agents. Runtime events are the source of truth once a
    // phase runs; this static map exists so the panel can already show the agents
    // of a phase that has not started (the confirmation graph has no runtime yet).
    const phaseAgents = new Map();
    const agentHandles = new Map();
    const primaryIds = new Set();
    // Data-flow attribution for the confirmation graph (UI-501): a variable bound
    // to an ask/world.run result remembers the phase that produced it, and a later
    // phase reading it gains an edge from the producer.
    const producers = new Map();
    const flowEdges = [];
    const lineCol = (node) => {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        return { line: pos.line + 1, column: pos.character + 1 };
    };
    const report = (node, code, message) => {
        const { line, column } = lineCol(node);
        diagnostics.push({ file, line, column, message, code });
    };
    // Pass 1: collect locally declared result types so ask<T> can be checked.
    const collectDeclarations = (node) => {
        if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) {
            if (node.name !== undefined)
                declaredTypes.add(node.name.text);
        }
        ts.forEachChild(node, collectDeclarations);
    };
    collectDeclarations(sf);
    const literalText = (node) => {
        if (node === undefined)
            return undefined;
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
            return node.text;
        return undefined;
    };
    const phaseAtLine = (line) => {
        let found;
        for (const occurrence of phaseOccurrences) {
            if (occurrence.line <= line)
                found = occurrence.name;
            else
                break;
        }
        return found;
    };
    const addPhaseAgent = (phase, agent) => {
        if (phase === undefined || agent === undefined || agent.trim() === '')
            return;
        const agents = phaseAgents.get(phase) ?? [];
        if (!agents.includes(agent))
            agents.push(agent);
        phaseAgents.set(phase, agents);
    };
    const markPhaseParallel = (phase) => {
        if (phase !== undefined)
            phaseParallel.add(phase);
    };
    /** Literal args of `world.run`; runtime expressions are recorded as dynamic. */
    const literalArgs = (node) => {
        if (node === undefined)
            return { args: [], dynamic: false };
        if (!ts.isArrayLiteralExpression(node))
            return { args: [], dynamic: true };
        const args = [];
        let dynamic = false;
        for (const element of node.elements) {
            const value = literalText(element);
            if (value !== undefined)
                args.push(value);
            else
                dynamic = true;
        }
        return { args, dynamic };
    };
    /** The literal agent name behind a receiver, for `a.ask(…)` and `agent("a").ask(…)`. */
    const agentNameOf = (node) => {
        if (node === undefined)
            return undefined;
        if (ts.isIdentifier(node))
            return agentHandles.get(node.text);
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'agent') {
            return literalText(node.arguments[0]);
        }
        if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
            return agentNameOf(node.expression);
        }
        return undefined;
    };
    const containsStep = (node) => {
        let hit = false;
        const visit = (child) => {
            if (hit)
                return;
            if (ts.isCallExpression(child)) {
                if (ts.isPropertyAccessExpression(child.expression) && child.expression.name.text === 'ask')
                    hit = true;
                if (ts.isIdentifier(child.expression) && child.expression.text === 'world') {
                    const member = child.parent;
                    if (ts.isPropertyAccessExpression(member) && member.name.text === 'run')
                        hit = true;
                }
                if (ts.isPropertyAccessExpression(child.expression) && child.expression.name.text === 'run' && ts.isIdentifier(child.expression.expression) && child.expression.expression.text === 'world')
                    hit = true;
            }
            ts.forEachChild(child, visit);
        };
        visit(node);
        return hit;
    };
    const originPhase = (node) => {
        if (node === undefined)
            return undefined;
        if (ts.isIdentifier(node))
            return producers.get(node.text);
        if (ts.isPropertyAccessExpression(node))
            return originPhase(node.expression);
        if (ts.isElementAccessExpression(node))
            return originPhase(node.expression);
        if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
            return originPhase(node.expression);
        return undefined;
    };
    const firstProducer = (node) => {
        if (node === undefined)
            return undefined;
        const direct = originPhase(node);
        if (direct !== undefined)
            return direct;
        let found;
        const visit = (child) => {
            if (found !== undefined)
                return;
            if (ts.isIdentifier(child)) {
                const phase = producers.get(child.text);
                if (phase !== undefined) {
                    found = phase;
                    return;
                }
            }
            ts.forEachChild(child, visit);
        };
        visit(node);
        return found;
    };
    const addFlowEdge = (from, to) => {
        if (from === undefined || to === undefined || from === to)
            return;
        if (flowEdges.some((edge) => edge.from === from && edge.to === to))
            return;
        flowEdges.push({ from, to });
    };
    const isReference = (node) => {
        const parent = node.parent;
        if (parent === undefined)
            return false;
        if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent) || ts.isClassDeclaration(parent)) && parent.name === node)
            return false;
        if (ts.isPropertyAccessExpression(parent) && parent.name === node)
            return false;
        if (ts.isPropertyAssignment(parent) && parent.name === node)
            return false;
        if (ts.isPropertyDeclaration(parent) && parent.name === node)
            return false;
        if (ts.isMethodDeclaration(parent) && parent.name === node)
            return false;
        if (ts.isBindingElement(parent))
            return false;
        return true;
    };
    const isFunctionLike = (node) => node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node));
    const walk = (node, state) => {
        // ---- hard bans -------------------------------------------------------
        if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node)) {
            report(node, '9009', '脚本不得使用 import / export；输出就是最终 return 值');
        }
        if (ts.isExportAssignment(node)) {
            report(node, '9009', '脚本不得使用 import / export；输出就是最终 return 值');
        }
        if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword) === true) {
            report(node, '9010', '脚本不得使用 declare；用普通 interface / type 定义结果类型');
        }
        if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text) && !isPropertyName(node)) {
            report(node, '9002', `脚本内不存在 ${node.text}；对工作区与世界的一切交互走 files / git / world.run`);
        }
        // 9001: a facade callable stored in a variable or property, so a later call
        // through that alias could not be recognised statically.
        if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
            const initializer = node.initializer;
            if (ts.isIdentifier(initializer) && FACADE_CALLABLES.has(initializer.text)) {
                report(node, '9001', `${initializer.text} 必须直接调用；存入变量或别名后调用会使引擎无法静态识别`);
            }
            if (ts.isPropertyAccessExpression(initializer) && (initializer.name.text === 'send' || initializer.name.text === 'close')) {
                report(node, '9001', `Channel.${initializer.name.text} 必须直接调用；存入变量或别名后调用会使引擎无法静态识别`);
            }
        }
        // Non-determinism: Date.now(), new Date(), Math.random(), performance.now().
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            const recv = node.expression.expression;
            const name = node.expression.name.text;
            if (ts.isIdentifier(recv)) {
                if ((recv.text === 'Date' && name === 'now') || (recv.text === 'Math' && name === 'random') || (recv.text === 'performance' && name === 'now')) {
                    report(node, '9003', `${recv.text}.${name}() 是非确定性来源；可重放的 run 不能包含它`);
                }
            }
        }
        if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Date') {
            report(node, '9003', 'new Date() 是非确定性来源；可重放的 run 不能包含它');
        }
        // ---- facade call sites ----------------------------------------------
        if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const calleeName = ts.isIdentifier(callee) ? callee.text : undefined;
            const property = ts.isPropertyAccessExpression(callee) ? { receiver: callee.expression, name: callee.name.text } : undefined;
            // phase("…", "…")
            if (calleeName === 'phase') {
                const name = literalText(node.arguments[0]);
                const description = literalText(node.arguments[1]);
                if (node.arguments[1] !== undefined && description === undefined) {
                    report(node, '9004', 'phase 说明必须是编译期字符串字面量（可省略）');
                }
                else if (description !== undefined && description.trim() === '') {
                    report(node, '9004', 'phase 说明不得为空；不需要说明时省略第二个参数');
                }
                if (name === undefined || name.trim() === '') {
                    report(node, '9004', 'phase 名必须是非空编译期字符串字面量');
                }
                else if (!ts.isExpressionStatement(node.parent)) {
                    report(node, '9004', 'phase 调用必须是独立语句，不得嵌进表达式');
                }
                else if (!state.inFanout) {
                    if (holeNames.has(name))
                        report(node, '9004', `phase 名「${name}」与洞名重复；两者共享唯一命名空间`);
                    const { line } = lineCol(node);
                    phaseOccurrences.push({ name, loop: state.loopDepth > 0, line, ...(description !== undefined ? { description } : {}) });
                }
                if (state.inFanout)
                    report(node, '9004', 'phase 标记不得放进并发扇出回调；每个并发阶段体头部各自标注');
            }
            // Promise.all / future(...) start work concurrently inside the phase.
            if (property !== undefined && ts.isIdentifier(property.receiver) && property.receiver.text === 'Promise' && property.name === 'all') {
                markPhaseParallel(phaseAtLine(lineCol(node).line));
            }
            if (calleeName === 'future') {
                markPhaseParallel(phaseAtLine(lineCol(node).line));
            }
            // hole("…")
            if (calleeName === 'hole') {
                checkHole(node, report, holeNames, () => state.inFanout);
                const name = literalText(node.arguments[0]);
                if (name !== undefined && !manifest.holes.some((h) => h.name === name)) {
                    const { line, column } = lineCol(node);
                    const phase = phaseAtLine(line);
                    manifest.holes.push({
                        name,
                        type: node.typeArguments?.[0] !== undefined ? node.typeArguments[0].getText(sf) : 'unknown',
                        line,
                        column,
                        filled: typeof node.arguments[2] === 'function' || typeof node.arguments[1] === 'function',
                        ...(phase !== undefined ? { phase } : {}),
                    });
                }
            }
            // world.run("…")
            if (property !== undefined && ts.isIdentifier(property.receiver) && property.receiver.text === 'world' && property.name === 'run') {
                const cmd = literalText(node.arguments[0]);
                if (cmd === undefined) {
                    report(node, '9005', 'world.run 的命令名必须是编译期字符串字面量；路径、旗标、轮次等运行时值放进 args 数组');
                }
                else {
                    if (cmd.trim() === '')
                        report(node, '9005', 'world.run 的命令名不得为空');
                    if (!manifest.commands.includes(cmd))
                        manifest.commands.push(cmd);
                    const line = lineCol(node).line;
                    const phase = phaseAtLine(line);
                    const args = literalArgs(node.arguments[1]);
                    const site = {
                        cmd,
                        args: args.args,
                        dynamicArgs: args.dynamic,
                        line,
                        ...(phase !== undefined ? { phase } : {}),
                    };
                    manifest.commandSites.push(site);
                }
            }
            // artifact.<kind>(id, …)
            if (property !== undefined && ts.isIdentifier(property.receiver) && property.receiver.text === 'artifact') {
                const kind = property.name;
                if (PRESET_KINDS.has(kind) || CONTENT_KINDS.has(kind)) {
                    const id = literalText(node.arguments[0]);
                    if (id === undefined || !ARTIFACT_ID_RE.test(id)) {
                        report(node, '9006', `artifact id 必须是编译期字面量：非空、至多 64 字符、仅 [A-Za-z0-9_.-]`);
                    }
                    else {
                        const existing = manifest.artifacts.find((a) => a.id === id);
                        if (existing !== undefined && existing.kind !== kind) {
                            report(node, '9006', `artifact id「${id}」已用作 ${existing.kind}，一个 id 只能配一种 artifact`);
                        }
                        else if (existing === undefined) {
                            // CONTENT artifacts take options third (id, path|content, opts);
                            // preset declarations carry them inside the second argument.
                            const opts = CONTENT_KINDS.has(kind) ? node.arguments[2] : node.arguments[1];
                            const primary = hasPrimaryOption(opts);
                            if (primary) {
                                primaryIds.add(id);
                                if (primaryIds.size > 1)
                                    report(node, '9013', '整个 run 至多一个 artifact 携带 primary: true');
                            }
                            manifest.artifacts.push({ id, kind: kind, primary });
                        }
                        const line = lineCol(node).line;
                        const phase = phaseAtLine(line);
                        manifest.artifactSites.push({
                            id,
                            kind: kind,
                            primary: existing?.primary ?? hasPrimaryOption(CONTENT_KINDS.has(kind) ? node.arguments[2] : node.arguments[1]),
                            line,
                            ...(phase !== undefined ? { phase } : {}),
                        });
                        if (PRESET_KINDS.has(kind) && state.fnDepth > 0) {
                            report(node, '9014', 'preset（chart/table/metrics/board）只能在顶层声明一次，不得放进循环、回调或分支');
                        }
                    }
                }
            }
            // report(item, tag?)
            if (calleeName === 'report') {
                const item = node.arguments[0];
                if (item !== undefined) {
                    if (ts.isArrowFunction(item) || ts.isFunctionExpression(item) || ts.isNewExpression(item) || ts.isClassExpression(item)) {
                        report(node, '9015', 'report 条目必须是 JSON 可序列化值；函数、类实例、Date、promise 都不行');
                    }
                }
                const tag = node.arguments[1];
                if (tag !== undefined) {
                    const id = literalText(tag);
                    if (id === undefined || !ARTIFACT_ID_RE.test(id)) {
                        report(node, '9006', 'report 的 artifactId 必须是编译期字面量 id');
                    }
                    else if (manifest.artifacts.some((a) => a.id === id && CONTENT_KINDS.has(a.kind))) {
                        report(node, '9006', `report tag「${id}」指向 file/markdown 产物；tag 只能指向 preset`);
                    }
                }
            }
            // agent("name", …) + ask<T>
            if (calleeName === 'agent') {
                const name = literalText(node.arguments[0]);
                if (name !== undefined && name.trim() !== '') {
                    if (agentNames.has(name)) {
                        report(node, '9007', `子代理名「${name}」在同一 run 内必须唯一`);
                    }
                    else {
                        agentNames.set(name, node);
                        manifest.agents.push(name);
                    }
                    addPhaseAgent(phaseAtLine(lineCol(node).line), name);
                }
            }
            if (calleeName === 'model') {
                const id = literalText(node.arguments[0]);
                if (id === undefined) {
                    report(node, '9011', 'model() 的实参必须是编译期字符串字面量');
                }
                else if (!manifest.models.includes(id)) {
                    manifest.models.push(id);
                }
            }
            // ask<T>: T must be a type declared in this script.
            if (property !== undefined && property.name === 'ask') {
                // An ask is the runtime unit of responsibility: attribute its receiver
                // agent to the phase the call sits in, which also covers handles
                // created before the first phase marker.
                const line = lineCol(node).line;
                const phase = phaseAtLine(line);
                addPhaseAgent(phase, agentNameOf(property.receiver));
                if (state.inFanout)
                    markPhaseParallel(phase);
                if (node.typeArguments !== undefined && node.typeArguments.length > 0) {
                    const typeArg = node.typeArguments[0];
                    if (!ts.isTypeReferenceNode(typeArg) || !ts.isIdentifier(typeArg.typeName)) {
                        report(node, '9008', 'ask<T> 的 T 必须是本脚本内以普通 interface / type 定义的具名类型');
                    }
                    else if (!declaredTypes.has(typeArg.typeName.text)) {
                        report(node, '9008', `ask<${typeArg.typeName.text}> 的类型不是本脚本内定义的类型；用普通 interface 定义它`);
                    }
                }
            }
        }
        // ---- data-flow attribution -------------------------------------------
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
            const initializer = node.initializer;
            if (ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) && initializer.expression.text === 'agent') {
                const name = literalText(initializer.arguments[0]);
                if (name !== undefined && name.trim() !== '')
                    agentHandles.set(node.name.text, name);
            }
            const line = lineCol(node).line;
            if (containsStep(node.initializer)) {
                const phase = phaseAtLine(line);
                if (phase !== undefined)
                    producers.set(node.name.text, phase);
            }
            else {
                const inherited = firstProducer(node.initializer);
                if (inherited !== undefined)
                    producers.set(node.name.text, inherited);
            }
        }
        if (ts.isIdentifier(node) && isReference(node)) {
            const from = producers.get(node.text);
            if (from !== undefined)
                addFlowEdge(from, phaseAtLine(lineCol(node).line));
        }
        // ---- traversal with context -----------------------------------------
        const nextLoop = state.loopDepth + (isLoopStatement(node) ? 1 : 0);
        const isFn = isFunctionLike(node);
        // `.map(async (x) => …)` and friends: phase markers and holes are forbidden inside.
        let fanoutBody;
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && FANOUT_METHODS.has(node.expression.name.text)) {
            const arg = node.arguments[0];
            if (isFunctionLike(arg))
                fanoutBody = arg;
        }
        ts.forEachChild(node, (child) => {
            const childState = {
                loopDepth: nextLoop,
                fnDepth: state.fnDepth + (isFn ? 1 : 0),
                inFanout: state.inFanout || fanoutBody === child,
            };
            walk(child, childState);
        });
    };
    walk(sf, { loopDepth: 0, fnDepth: 0, inFanout: false });
    manifest.phases = mergePhases(phaseOccurrences);
    for (const phase of manifest.phases) {
        const agents = phaseAgents.get(phase.name);
        if (agents !== undefined && agents.length > 0)
            phase.agents = agents;
        if (phaseParallel.has(phase.name))
            phase.parallel = true;
    }
    manifest.edges = flowEdges.length > 0
        ? flowEdges.map((edge) => ({ from: edge.from, to: edge.to }))
        : inferEdges(manifest.phases);
    const loopPhases = manifest.phases.filter((phase) => phase.loop);
    if (loopPhases.length > 0 && manifest.edges.length > 0) {
        const first = loopPhases[0];
        const last = loopPhases[loopPhases.length - 1];
        if (first.name !== last.name && !manifest.edges.some((edge) => edge.from === last.name && edge.to === first.name)) {
            manifest.edges.push({ from: last.name, to: first.name });
        }
    }
    return { manifest, diagnostics };
}
function isPropertyName(node) {
    const parent = node.parent;
    if (parent === undefined)
        return false;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node)
        return true;
    if (ts.isPropertyAssignment(parent) && parent.name === node)
        return true;
    if (ts.isMethodDeclaration(parent) && parent.name === node)
        return true;
    if (ts.isPropertyDeclaration(parent) && parent.name === node)
        return true;
    if (ts.isVariableDeclaration(parent) && parent.name === node)
        return true;
    if (ts.isFunctionDeclaration(parent) && parent.name === node)
        return true;
    if (ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent) || ts.isClassDeclaration(parent))
        return true;
    if (ts.isParameter(parent) && parent.name === node)
        return true;
    if (ts.isBindingElement(parent) && parent.name === node)
        return true;
    if (ts.isTypeReferenceNode(parent) || ts.isQualifiedName(parent))
        return true;
    if (ts.isEnumMember(parent) && parent.name === node)
        return true;
    return false;
}
function isLoopStatement(node) {
    return ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node);
}
function hasPrimaryOption(node) {
    if (node === undefined || !ts.isObjectLiteralExpression(node))
        return false;
    return node.properties.some((p) => {
        if (!ts.isPropertyAssignment(p))
            return false;
        const key = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : undefined;
        return key === 'primary' && p.initializer.kind === ts.SyntaxKind.TrueKeyword;
    });
}
function mergePhases(occurrences) {
    const out = [];
    for (const occurrence of occurrences) {
        const found = out.find((p) => p.name === occurrence.name);
        if (found === undefined) {
            out.push({
                name: occurrence.name,
                loop: occurrence.loop,
                line: occurrence.line,
                ...(occurrence.description !== undefined ? { description: occurrence.description } : {}),
            });
        }
        else {
            if (occurrence.loop)
                found.loop = true;
            if (found.description === undefined && occurrence.description !== undefined)
                found.description = occurrence.description;
        }
    }
    return out;
}
/**
 * Dependency edges for the confirmation graph. The PRD asks for edges inferred
 * from data flow; the MVP keeps the structural order (a step can only depend on
 * what ran before it) and draws the loop back-edge for markers inside loops.
 */
function inferEdges(phases) {
    const edges = [];
    for (let i = 0; i + 1 < phases.length; i++)
        edges.push({ from: phases[i].name, to: phases[i + 1].name });
    const loopPhases = phases.filter((p) => p.loop);
    if (loopPhases.length > 0) {
        const first = loopPhases[0];
        const last = loopPhases[loopPhases.length - 1];
        if (first !== last)
            edges.push({ from: last.name, to: first.name });
    }
    return edges;
}
function checkHole(node, report, holeNames, inFanout) {
    const typeArg = node.typeArguments?.[0];
    if (typeArg === undefined)
        report(node, '9012', 'hole 必须写显式类型参数 T（hole<T>(…)）');
    const name = node.arguments[0];
    const text = name !== undefined && (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) ? name.text : undefined;
    if (text === undefined || text.trim() === '') {
        report(node, '9012', 'hole 名必须是编译期字符串字面量');
    }
    else {
        if (text.length > 128)
            report(node, '9012', 'hole 名至多 128 字符');
        if (holeNames.has(text))
            report(node, '9012', `洞名「${text}」在脚本内必须唯一`);
        holeNames.add(text);
    }
    if (!ts.isAwaitExpression(node.parent))
        report(node, '9012', 'hole 调用必须被 await 且内联书写（不得存入变量或别名调用）');
    if (inFanout())
        report(node, '9012', 'hole 不得出现在数组方法扇出回调内');
}
