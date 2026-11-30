/**
 * Compiler: strict type checking against the facade, static rules, and the
 * confirmation manifest.
 *
 * Pipeline for one submission:
 *   1. facade (assets/facade.d.ts, the single source, NFR-201) + an async
 *      wrapper (so top-level await and a final `return` are legal) + the script.
 *   2. `ts.createProgram` with strict: true, noUncheckedIndexedAccess: false.
 *   3. analyzer.ts for the rules a type checker cannot express.
 *   4. Type -> JSON Schema for every `ask<T>`, plus a hidden argument appended
 *      to each ask call so the runtime can validate the answer (FR-209/FR-210).
 *   5. `transpileModule`, which only strips types — the checker already ran.
 *
 * Diagnostics are anchored to the draft file: `{file}:{line}:{column} {message}`
 * (FR-306), with the wrapper offset removed.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { analyze } from './analyzer.js';
const here = dirname(fileURLToPath(import.meta.url));
/** dist/engine/ (built) and src/engine/ (source) both sit two levels below the package root. */
const ASSET_ROOT = join(here, '..', '..', 'assets');
const facadeCache = new Map();
/** The declaration baseline for a submission: the script facade or the snippet subset. */
export function facadeText(kind = 'full') {
    const cached = facadeCache.get(kind);
    if (cached !== undefined)
        return cached;
    const text = readFileSync(join(ASSET_ROOT, kind === 'eval' ? 'facade-eval.d.ts' : 'facade.d.ts'), 'utf8');
    facadeCache.set(kind, text);
    return text;
}
export const FACADE_FILE = '/__dwf__/facade.d.ts';
const EVAL_FACADE_FILE = '/__dwf__/facade-eval.d.ts';
const SCRIPT_FILE = '/__dwf__/script.ts';
export function compileScript(source, options) {
    const kind = options.facade ?? 'full';
    const facadeFile = kind === 'eval' ? EVAL_FACADE_FILE : FACADE_FILE;
    const facade = facadeText(kind);
    const header = 'async function __dwf_main(): Promise<unknown> {\n';
    // facade (N lines, trailing newline) + one blank separator line + the header
    // put script line 1 on wrapped line N+3, so diagnostics subtract N+2.
    const wrapped = facade + '\n' + header + source + '\n}\n';
    const lineOffset = countLines(facade) + 2;
    const analysis = analyze(source, options.file);
    const compilerOptions = {
        strict: true,
        noUncheckedIndexedAccess: false,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        lib: ['lib.es2022.d.ts'],
        types: [],
        noEmit: true,
        skipLibCheck: true,
        allowJs: false,
        esModuleInterop: true,
    };
    const host = ts.createCompilerHost(compilerOptions, true);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
        if (fileName === facadeFile)
            return ts.createSourceFile(fileName, facade, languageVersion, true, ts.ScriptKind.TS);
        if (fileName === SCRIPT_FILE)
            return ts.createSourceFile(fileName, wrapped, languageVersion, true, ts.ScriptKind.TS);
        return getSourceFile(fileName, languageVersion, onError, shouldCreate);
    };
    const fileExists = host.fileExists.bind(host);
    host.fileExists = (fileName) => fileName === facadeFile || fileName === SCRIPT_FILE || fileExists(fileName);
    const readFile = host.readFile.bind(host);
    host.readFile = (fileName) => {
        if (fileName === facadeFile)
            return facade;
        if (fileName === SCRIPT_FILE)
            return wrapped;
        return readFile(fileName);
    };
    const program = ts.createProgram([facadeFile, SCRIPT_FILE], compilerOptions, host);
    const checker = program.getTypeChecker();
    const scriptSource = program.getSourceFile(SCRIPT_FILE);
    if (scriptSource === undefined)
        throw new Error('编译器内部错误：脚本源文件缺失');
    const diagnostics = [...analysis.diagnostics];
    const seen = new Set(diagnostics.map((d) => `${d.line}:${d.column}`));
    const pushTs = (diag) => {
        if (diag.file !== scriptSource || diag.start === undefined)
            return;
        const { line, character } = scriptSource.getLineAndCharacterOfPosition(diag.start);
        const userLine = line + 1 - lineOffset;
        if (userLine < 1)
            return;
        const column = character + 1;
        const key = `${userLine}:${column}`;
        if (seen.has(key))
            return;
        seen.add(key);
        diagnostics.push({
            file: options.file,
            line: userLine,
            column,
            message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
            code: 'TS',
        });
    };
    for (const diag of program.getSyntacticDiagnostics(scriptSource))
        pushTs(diag);
    for (const diag of program.getSemanticDiagnostics(scriptSource))
        pushTs(diag);
    // ---- schemas + hidden ask argument -------------------------------------
    const schemas = {};
    const insertions = [];
    const askTypeProblems = [];
    const visit = (node) => {
        if (ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'ask' &&
            node.typeArguments !== undefined &&
            node.typeArguments.length > 0 &&
            node.arguments.length > 0) {
            const typeArg = node.typeArguments[0];
            const { line, character } = scriptSource.getLineAndCharacterOfPosition(node.getStart(scriptSource));
            const id = `ask:${line + 1 - lineOffset}:${character + 1}`;
            try {
                const type = checker.getTypeFromTypeNode(typeArg);
                schemas[id] = typeToJsonSchema(checker, type, 0);
                insertions.push({ pos: node.arguments[node.arguments.length - 1].end, text: `, ${JSON.stringify(id)}` });
            }
            catch (error) {
                askTypeProblems.push({
                    file: options.file,
                    line: line + 1 - lineOffset,
                    column: character + 1,
                    message: `ask 的类型无法生成 schema：${error.message}`,
                    code: '9016',
                });
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(scriptSource);
    for (const problem of askTypeProblems) {
        if (!seen.has(`${problem.line}:${problem.column}`)) {
            seen.add(`${problem.line}:${problem.column}`);
            diagnostics.push(problem);
        }
    }
    diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
    if (diagnostics.length > 0) {
        return { ok: false, diagnostics, manifest: analysis.manifest };
    }
    // Insert the hidden argument back to front so earlier offsets stay valid.
    let instrumented = wrapped;
    for (const insertion of insertions.sort((a, b) => b.pos - a.pos)) {
        instrumented = instrumented.slice(0, insertion.pos) + insertion.text + instrumented.slice(insertion.pos);
    }
    const transpiled = ts.transpileModule(instrumented, {
        compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            inlineSourceMap: false,
            removeComments: false,
        },
        fileName: 'script.ts',
    });
    return { ok: true, js: transpiled.outputText, manifest: analysis.manifest, schemas, lineOffset };
}
/** Compile one hole body in place of the hole (used by FillWorkflowHole). */
export function spliceHole(script, holeEndOffset, body) {
    const insert = `, async () => {\n${body}\n}`;
    return script.slice(0, holeEndOffset) + insert + script.slice(holeEndOffset);
}
function countLines(text) {
    let lines = 0;
    for (let i = 0; i < text.length; i++)
        if (text.charCodeAt(i) === 10)
            lines++;
    return lines;
}
// ---------------------------------------------------------------------------
// Type -> JSON Schema
// ---------------------------------------------------------------------------
/**
 * The supported subset (PRD §2.13 OQ-10 is left to the implementation):
 * primitives, string/number literal unions, arrays, plain object types with
 * nested plain objects, optional properties, and `unknown`/`any` as open
 * values. Anything else is a compile diagnostic, never a silent permissive
 * schema.
 */
function typeToJsonSchema(checker, type, depth) {
    if (depth > 8)
        throw new Error('嵌套过深（超过 8 层）');
    const flags = type.flags;
    if (flags & ts.TypeFlags.Any || flags & ts.TypeFlags.Unknown)
        return {};
    if (flags & ts.TypeFlags.Never)
        throw new Error('类型为 never');
    if (flags & ts.TypeFlags.Void)
        return { type: 'null' };
    if (flags & ts.TypeFlags.String)
        return { type: 'string' };
    if (flags & ts.TypeFlags.Number)
        return { type: 'number' };
    if (flags & ts.TypeFlags.Boolean)
        return { type: 'boolean' };
    if (flags & ts.TypeFlags.StringLiteral)
        return { type: 'string', enum: [type.value] };
    if (flags & ts.TypeFlags.NumberLiteral)
        return { type: 'number', enum: [type.value] };
    if (flags & ts.TypeFlags.BooleanLiteral) {
        const value = type.intrinsicName === 'true';
        return { type: 'boolean', enum: [value] };
    }
    if (type.isUnion()) {
        const variants = type.types;
        if (variants.every((v) => v.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral | ts.TypeFlags.BooleanLiteral))) {
            const values = variants.map((v) => v.value);
            const kind = variants[0].flags & ts.TypeFlags.StringLiteral ? 'string' : variants[0].flags & ts.TypeFlags.NumberLiteral ? 'number' : 'boolean';
            return { type: kind, enum: values };
        }
        if (variants.some((v) => v.flags & ts.TypeFlags.Undefined)) {
            return typeToJsonSchema(checker, variants.filter((v) => !(v.flags & ts.TypeFlags.Undefined))[0], depth);
        }
        return { oneOf: variants.map((v) => typeToJsonSchema(checker, v, depth + 1)) };
    }
    if (checker.isArrayType(type)) {
        const element = checker.getTypeArguments(type)[0];
        return { type: 'array', items: typeToJsonSchema(checker, element, depth + 1) };
    }
    const properties = type.getProperties();
    if (properties.length > 0) {
        const required = [];
        const props = {};
        for (const symbol of properties) {
            if (symbol.name.startsWith('__'))
                continue;
            const declaration = symbol.declarations?.[0];
            const optional = declaration !== undefined && ts.isPropertySignature(declaration) && declaration.questionToken !== undefined;
            const propType = checker.getTypeOfSymbolAtLocation(symbol, declaration ?? declaration);
            const description = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
            const schema = typeToJsonSchema(checker, propType, depth + 1);
            if (description !== '')
                schema.description = description;
            props[symbol.name] = schema;
            if (!optional)
                required.push(symbol.name);
        }
        return { type: 'object', properties: props, required, additionalProperties: false };
    }
    throw new Error(`不支持的类型 ${checker.typeToString(type)}；用普通 interface、字符串/数字字面量联合、数组与嵌套对象`);
}
