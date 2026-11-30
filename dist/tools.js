/**
 * Model-facing tools. Behaviour follows PRD chapter 3: every authoring tool is
 * gated by the authoring contract (FR-301), a compile failure reports
 * `{file}:{line}:{col} {message}` plus the draft path and "nothing ran"
 * (FR-305/FR-306), and a clean compile stops at the confirmation gate instead
 * of starting a run (UI-301/FR-309).
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { setting } from './config.js';
import { askConfirmation, authoringText, ensureWorkspace, renderNotice, startWorkflowJob } from './harness.js';
const TEXT_OUTPUT = {
    type: 'object',
    additionalProperties: false,
    properties: {
        ok: { type: 'boolean', required: true },
        text: { type: 'string', required: true },
        data: { type: 'string' },
    },
};
function renderText(_args, value) {
    return [{ type: 'text', text: value.text }];
}
function formatDiagnostics(diagnostics, draftPath, headline = '编译失败，**未运行任何东西**。') {
    const lines = diagnostics.map((d) => `${d.file}:${d.line}:${d.column} ${d.code === 'TS' ? '' : `[${d.code}] `}${d.message}`);
    return [
        headline,
        `草稿：${draftPath}`,
        '诊断：',
        ...lines.map((line, index) => `${index + 1}. ${line}`),
        '',
        '修复方式：编辑上面指出的草稿文件，然后以 `path` 重新提交同一工具；不要重发内联全文。',
    ].join('\n');
}
function phaseGraphText(snapshot) {
    if (snapshot.phases.length === 0)
        return '（脚本里没有 phase 标记；每个阶段至少需要一个 ask 或 world.run 才能形成节点）';
    const nodes = snapshot.phases.map((p) => (p.loop ? `[${p.name} ⟲]` : `[${p.name}]`)).join(' → ');
    const edges = (snapshot.edges ?? []).filter((e) => e.from !== e.to).map((e) => `${e.from} → ${e.to}`);
    return `${snapshot.phases.length} 个节点：${nodes}${edges.length > 0 ? `\n依赖箭头：${edges.join('；')}` : ''}`;
}
function confirmationText(payload, scriptCap) {
    const manifest = payload.manifest;
    const script = payload.script.length > scriptCap ? `${payload.script.slice(0, scriptCap)}\n…（脚本较长，全文见草稿文件 ${payload.draftPath}）` : payload.script;
    return [
        `待确认：${payload.runName}`,
        `phase 图：${phaseGraphText({ phases: manifest.phases, edges: manifest.edges })}`,
        `将执行的命令集：${manifest.commands.length > 0 ? manifest.commands.join(', ') : '（无 world.run）'}`,
        `并发上限：${payload.maxConcurrency ?? 5}　子代理模型：${payload.subagentModel ?? '（继承会话模型）'}`,
        `artifact：${manifest.artifacts.length > 0 ? manifest.artifacts.map((a) => `${a.id}(${a.kind}${a.primary ? ', primary' : ''})`).join(', ') : '（无）'}`,
        `洞（等待补写）：${manifest.holes.length > 0 ? manifest.holes.map((h) => `${h.name}: ${h.type}`).join(', ') : '（无）'}`,
        `草稿：${payload.draftPath}`,
        '脚本全文：',
        script,
    ].join('\n');
}
function requireAgent(exec) {
    const agent = exec.agent;
    if (agent === undefined)
        throw new Error('该工具需要一个调用它的会话（exec.agent 为空）');
    return agent;
}
export function registerWorkflowTools(ctx, config, service, escalations, authoring) {
    const gate = (agent) => {
        if (!setting(config.authoringGate, true))
            return;
        if (authoring.loaded(agent.id))
            return;
        throw new Error('作者合约未加载：先在本次会话调用 load_workflow_authoring，再使用创作工具（PRD FR-301）。');
    };
    // -------------------------------------------------------------------------
    // authoring contract
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'load_workflow_authoring',
        description: 'Load the dynamic-workflow authoring contract into this session. Call it before create_workflow or any other authoring tool: the contract holds the topology guidance, the facade cheat-sheet, the script rules and the report shape. Returns the contract text.',
        parameters: {},
        output: { schema: TEXT_OUTPUT, render: renderText },
        isConcurrencySafe: () => true,
        async execute(_args, exec) {
            const agent = requireAgent(exec);
            authoring.mark(agent.id);
            return { ok: true, text: authoringText() };
        },
        presentCall: () => ({ card: 'generic', title: 'Load workflow authoring contract', kind: 'other' }),
    }));
    // -------------------------------------------------------------------------
    // CreateWorkflow
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'create_workflow',
        description: 'Submit a dynamic-workflow script. Exactly one of script (inline) or path (a file, usually the draft a previous diagnostic named) is required. The script is type-checked against the workflow facade; on failure the result lists {file}:{line}:{col} diagnostics, the draft path, and states that nothing ran. On success nothing runs yet: the result carries the confirmation payload (phase graph, world.run command set, script text) and the run starts only after the user approves.',
        parameters: {
            script: { type: 'string', description: 'Inline script. It is written to the draft directory before compiling and the response names that file.' },
            path: { type: 'string', description: 'Workspace-relative path of a script file, usually a draft named by an earlier diagnostic.' },
            name: { type: 'string', description: 'Short run label in the user’s language; it names the draft file and the run everywhere.' },
            args: { type: 'object', description: 'Values exposed to the script as args (default {}).', additionalProperties: true },
            max_concurrency: { type: 'integer', description: 'Cap on subagents in flight at once. Only set it when the user asks to limit parallelism.' },
            subagent_model: { type: 'string', description: '"provider/model" or a bare model id. Only set it when the user named that model.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute(args, exec) {
            const agent = requireAgent(exec);
            gate(agent);
            const workspace = await ensureWorkspace(ctx, agent, exec.signal);
            const prepared = await service.prepare({
                owner: agent,
                workspace,
                ...(args.name !== undefined ? { name: args.name } : {}),
                ...(args.script !== undefined ? { script: args.script } : {}),
                ...(args.path !== undefined ? { path: args.path } : {}),
                ...(args.args !== undefined ? { args: args.args } : {}),
                maxConcurrency: args.max_concurrency ?? setting(config.maxConcurrency, 5),
                ...(args.subagent_model !== undefined
                    ? { subagentModel: args.subagent_model }
                    : setting(config.subagentModel, '') !== ''
                        ? { subagentModel: setting(config.subagentModel, '') }
                        : {}),
            });
            if (prepared.status === 'compile_failed') {
                return { ok: false, text: formatDiagnostics(prepared.diagnostics, prepared.draftPath) };
            }
            const payload = prepared.payload;
            const card = confirmationText(payload, 8000);
            const confirmation = setting(config.confirmation, 'dialog');
            if (confirmation === 'auto') {
                return await startApproved(payload.confirmationId, exec, true);
            }
            if (confirmation === 'dialog') {
                const decision = await askConfirmation(ctx, agent, exec.signal, {
                    question: `批准运行「${payload.runName}」？${payload.manifest.phases.length} 个 phase、${payload.manifest.commands.length} 条命令。`,
                    detail: card,
                });
                if (decision === 'approve')
                    return await startApproved(payload.confirmationId, exec, true);
                if (decision === 'reject') {
                    const rejected = service.reject(payload.confirmationId);
                    return { ok: false, text: rejected.message };
                }
            }
            return {
                ok: true,
                text: [
                    `${card}`,
                    '',
                    `**尚未运行任何东西。** 把上面的 phase 图、命令集与脚本给用户看，取得明确同意后调用 confirm_workflow(confirmation_id="${payload.confirmationId}", approve=true)；用户不同意就传 approve=false。`,
                ].join('\n'),
                data: JSON.stringify(payload),
            };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Create dynamic workflow', kind: 'other', rawInput: args.name ?? args.path ?? 'inline script' }),
    }));
    async function startApproved(confirmationId, exec, approved) {
        if (!approved) {
            const rejected = service.reject(confirmationId);
            return { ok: false, text: rejected.message };
        }
        const started = await service.approve(confirmationId);
        const job = startWorkflowJob(ctx, {
            label: started.name,
            ownerId: requireAgent(exec).id,
            runId: started.runId,
            waitForSettle: () => service.waitForSettle(started.runId),
            onCancel: () => {
                void service.stop({ runId: started.runId, reason: 'model' });
            },
            render: renderNotice,
        });
        return {
            ok: true,
            text: [
                `已批准，运行已在后台启动${job.jobId !== undefined ? `（job ${job.jobId}）` : ''}。`,
                `run id：${started.runId}`,
                `脚本：${started.scriptPath}`,
                `phase：${started.phaseCount} 个　命令集：${started.commands.length > 0 ? started.commands.join(', ') : '（无）'}`,
                '完成会自动通知，无需轮询。运行中可用 get_workflow_run 看快照、fill_workflow_hole 补洞。',
            ].join('\n'),
        };
    }
    // -------------------------------------------------------------------------
    // AmendWorkflow
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'amend_workflow',
        description: 'Revise an existing run (completed, errored, stopped, or still running) in one call: stop the predecessor, import its settled asks and world reads as a cache, and start the revised script under a new run id. Unchanged named-subagent asks replay for zero model tokens. Passing only run_id + max_concurrency on a live run retunes it in place without stopping or replaying. Identical path bytes with no settings change are rejected as script_unchanged.',
        parameters: {
            run_id: { type: 'string', required: true, description: 'Run to amend.' },
            script: { type: 'string', description: 'Inline revised script; it becomes a new draft named in the result.' },
            path: { type: 'string', description: 'Workspace-relative revised script, usually the run\'s draftPath edited in place. Exactly one of script or path.' },
            name: { type: 'string', description: 'New label; inherited when omitted.' },
            max_concurrency: { type: 'json', description: 'New cap on subagents in flight (integer), or null to remove the cap. Omitted inherits.' },
            subagent_model: { type: 'json', description: 'New default subagent model ("provider/model" or bare id), or null to fall back to the session model. Omitted inherits.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute(args, exec) {
            const agent = requireAgent(exec);
            gate(agent);
            const workspace = await ensureWorkspace(ctx, agent, exec.signal);
            const maxConcurrency = args.max_concurrency === undefined ? undefined : normalizeAmendLimit(args.max_concurrency);
            const subagentModel = args.subagent_model === undefined ? undefined : normalizeAmendModel(args.subagent_model);
            const result = await service.amend({
                runId: args.run_id,
                owner: agent,
                workspace,
                ...(args.script !== undefined ? { script: args.script } : {}),
                ...(args.path !== undefined ? { path: args.path } : {}),
                ...(args.name !== undefined ? { name: args.name } : {}),
                ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
                ...(subagentModel !== undefined ? { subagentModel } : {}),
            });
            if (result.status === 'compile_failed') {
                return { ok: false, text: formatDiagnostics(result.diagnostics, result.draftPath, '编译失败：**未停止任何运行、未创建任何运行**。') };
            }
            if (result.status === 'script_unchanged')
                return { ok: false, text: result.message };
            if (result.status === 'retuned')
                return { ok: true, text: result.message };
            const job = startWorkflowJob(ctx, {
                label: result.name,
                ownerId: agent.id,
                runId: result.runId,
                waitForSettle: () => service.waitForSettle(result.runId),
                onCancel: () => {
                    void service.stop({ runId: result.runId, reason: 'model' });
                },
                render: renderNotice,
            });
            return {
                ok: true,
                text: [
                    result.message,
                    `新 run id：${result.runId}${job.jobId !== undefined ? `（job ${job.jobId}）` : ''}`,
                    `脚本：${result.scriptPath}`,
                    `被取代：${result.superseded}（superseded，不发通知）`,
                    '完成会自动通知，无需轮询。',
                ].join('\n'),
            };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Amend dynamic workflow', kind: 'other', rawInput: args.run_id }),
    }));
    // -------------------------------------------------------------------------
    // ConfirmWorkflow (chat gate)
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'confirm_workflow',
        description: 'Approve or reject a pending workflow confirmation returned by create_workflow when no question card was available. Approving starts the run in the background; rejecting creates nothing and keeps the draft.',
        parameters: {
            confirmation_id: { type: 'string', required: true, description: 'The confirmationId returned by create_workflow.' },
            approve: { type: 'boolean', required: true, description: 'true to start the run, false to cancel it.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute({ confirmation_id, approve }, exec) {
            const result = await startApproved(confirmation_id, exec, approve);
            return result;
        },
        presentCall: () => ({ card: 'generic', title: 'Confirm dynamic workflow', kind: 'other' }),
    }));
    // -------------------------------------------------------------------------
    // reads
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'get_workflow_run',
        description: 'Immediate snapshot of one run: status, stop reason, script path, current phase, phase list, commands, subagent states, log tail, reported items, artifacts and holes still waiting for a body. Use it when a notification was missed or to inspect another session\'s run; it never blocks.',
        parameters: {
            run_id: { type: 'string', required: true, description: 'Run id shown by create_workflow, a notification or list_workflow_runs.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        isConcurrencySafe: () => true,
        async execute({ run_id }, exec) {
            const agent = requireAgent(exec);
            const workspace = await ensureWorkspace(ctx, agent, exec.signal);
            const snapshot = await service.snapshot(workspace, run_id);
            if (snapshot === undefined)
                return { ok: false, text: `找不到 run ${run_id}（工作区 ${workspace}）。` };
            return { ok: true, text: renderSnapshot(snapshot), data: JSON.stringify(snapshot) };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Workflow run', kind: 'read', rawInput: args.run_id }),
    }));
    ctx.tools.register(defineTool({
        name: 'list_workflow_runs',
        description: 'List workflow runs of this workspace, newest first, with status, script path and pending holes. Includes runs started by other sessions.',
        parameters: {},
        output: { schema: TEXT_OUTPUT, render: renderText },
        isConcurrencySafe: () => true,
        async execute(_args, exec) {
            const agent = requireAgent(exec);
            const workspace = await ensureWorkspace(ctx, agent, exec.signal);
            const runs = await service.list(workspace);
            if (runs.length === 0)
                return { ok: true, text: '本项目还没有运行记录。' };
            const lines = runs.map((run) => `${run.runId} · ${run.status}${run.stopReason !== undefined ? `(${run.stopReason})` : ''} · ${run.name} · ${run.phases.length} phases · ${run.artifacts.length} artifacts${run.presets.length > 0 ? ` + ${run.presets.length} presets` : ''}${run.pendingHoles.length > 0 ? ` · 等补洞 ${run.pendingHoles.length}` : ''} · ${run.scriptPath}`);
            return { ok: true, text: lines.join('\n'), data: JSON.stringify(runs.map((r) => ({ runId: r.runId, status: r.status, name: r.name, scriptPath: r.scriptPath }))) };
        },
        presentCall: () => ({ card: 'generic', title: 'List workflow runs', kind: 'read' }),
    }));
    // -------------------------------------------------------------------------
    // FillWorkflowHole
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'fill_workflow_hole',
        description: 'Fill a hole the running script is waiting on. The body is statements only (no hole(...) wrapper, no arrow function): it runs at the hole site, sees the bindings declared before it, and must return the hole\'s T or end with a new tail hole. The same run continues: run id and journal stay, and the draft is rewritten to the effective script.',
        parameters: {
            run_id: { type: 'string', required: true, description: 'Run waiting on the hole.' },
            hole_id: { type: 'string', required: true, description: 'Site id from the notification or snapshot, like hole#21b40fca (not the hole name).' },
            script: { type: 'string', description: 'Inline body. Exactly one of script or path.' },
            path: { type: 'string', description: 'File holding the body, usually a fill file named by an earlier diagnostic.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute(args, exec) {
            const agent = requireAgent(exec);
            gate(agent);
            const result = await service.fillHole({
                runId: args.run_id,
                holeId: args.hole_id,
                owner: agent,
                ...(args.script !== undefined ? { script: args.script } : {}),
                ...(args.path !== undefined ? { path: args.path } : {}),
            });
            if (result.status === 'compile_failed') {
                return { ok: false, text: formatDiagnostics(result.diagnostics, result.fillPath, '补洞体编译失败，**未拼接任何内容**；洞仍在等待。') };
            }
            return {
                ok: true,
                text: [
                    `已补洞，同一 run 继续执行：${result.runId}`,
                    `新增 phase：${result.addedPhases.length > 0 ? result.addedPhases.join(', ') : '（无）'}`,
                    `草稿（已改写为生效脚本）：${result.draftPath}`,
                    '已完成步骤按 journal 重放，不会重复调用模型；完成会自动通知。',
                ].join('\n'),
            };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Fill workflow hole', kind: 'other', rawInput: args.hole_id }),
    }));
    // -------------------------------------------------------------------------
    // escalation (FR-362–365, UI-420–425)
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'escalate_workflow_question',
        description: 'Workflow subagents only. Ask the run owner one blocking question when the task cannot proceed without a decision only the owner can make (a missing fact, a trade-off, a gate that cannot pass as written). The call waits without a timeout until answered; the answer text is your tool result verbatim. At most three escalations per ask: a fourth returns an ordinary result telling you to proceed on your own judgment.',
        parameters: {
            question: { type: 'string', required: true, description: 'The blocking question, in the user\'s language.' },
            evidence: { type: 'string', description: 'What showed the problem: command output, the lines read, the numbers.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        // No timeout: an escalation waits for a human decision (PRD NFR-402).
        timeoutMs: 24 * 60 * 60 * 1000,
        async execute(args, exec) {
            const agent = exec.agent;
            const binding = escalations.get(agent?.id);
            if (binding === undefined) {
                throw new Error('escalate_workflow_question 只能由动态工作流的子代理在其 ask 中调用；主 agent 请用 resolve_workflow_question 回答待答问题。');
            }
            if (binding.questions >= 3) {
                return { ok: true, text: '本 ask 的升级次数已达上限（3 次）。请按你自己的最佳判断继续，并在结果中如实说明这部分的不确定性。' };
            }
            binding.questions++;
            const answer = await service.askQuestion({
                runId: binding.runId,
                ...(binding.agentName !== undefined ? { agentName: binding.agentName } : {}),
                question: String(args.question),
                ...(args.evidence !== undefined ? { evidence: args.evidence } : {}),
                signal: binding.signal,
            });
            return { ok: true, text: answer };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Escalate to the run owner', kind: 'other', rawInput: args.question }),
    }));
    ctx.tools.register(defineTool({
        name: 'resolve_workflow_question',
        description: 'Answer a workflow subagent\'s blocking question. The text you pass becomes that subagent\'s tool result verbatim and it continues from there. Use the question_id from the escalation notice or from get_workflow_run.pendingQuestions. If the script itself is wrong rather than the question being answerable, amend the script instead of answering.',
        parameters: {
            question_id: { type: 'string', required: true, description: 'Question id from the notice, shaped dwfq-…' },
            text: { type: 'string', required: true, description: 'The answer, verbatim. Be decisive: the subagent cannot ask again beyond the third time.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute({ question_id, text }) {
            const result = service.resolveQuestion({ questionId: question_id, text });
            return { ok: result.status === 'resolved', text: result.message };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Resolve workflow question', kind: 'other', rawInput: args.question_id }),
    }));
    // -------------------------------------------------------------------------
    // lifecycle
    // -------------------------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'resume_workflow_run',
        description: 'Resume a stopped run exactly as it is: settled asks, world reads and commands replay from the journal instead of running again. Completed and errored runs are refused.',
        parameters: {
            run_id: { type: 'string', required: true, description: 'A run whose status is stopped.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute({ run_id }, exec) {
            const agent = requireAgent(exec);
            const workspace = await ensureWorkspace(ctx, agent, exec.signal);
            const result = await service.resume({ runId: run_id, owner: agent, workspace });
            return { ok: true, text: result.message };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Resume workflow run', kind: 'other', rawInput: args.run_id }),
    }));
    ctx.tools.register(defineTool({
        name: 'stop_workflow_run',
        description: 'Stop a running workflow. The run settles as stopped with the given reason and can be resumed later.',
        parameters: {
            run_id: { type: 'string', required: true, description: 'Run to stop.' },
            reason: { type: 'string', enum: ['user', 'model'], description: 'Who stops it: the user (default when the user asked) or the agent.' },
        },
        output: { schema: TEXT_OUTPUT, render: renderText },
        async execute({ run_id, reason }, exec) {
            requireAgent(exec);
            const result = await service.stop({ runId: run_id, ...(reason !== undefined ? { reason } : {}) });
            return { ok: true, text: result.message };
        },
        presentCall: (args) => ({ card: 'generic', title: 'Stop workflow run', kind: 'other', rawInput: args.run_id }),
    }));
}
/** Amend takes `null` to clear a setting, so the wire value is validated here. */
function normalizeAmendLimit(value) {
    if (value === null)
        return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
        throw new Error('max_concurrency 必须是正整数，或 null 表示取消上限');
    return value;
}
function normalizeAmendModel(value) {
    if (value === null)
        return null;
    if (typeof value !== 'string')
        throw new Error('subagent_model 必须是字符串，或 null 表示回落到会话模型');
    return value;
}
/** Progress sinks re-exported for the Host adapter. */
export { progressSinks } from './harness.js';
export function renderSnapshot(snapshot) {
    const lines = [];
    lines.push(`run ${snapshot.runId} · ${snapshot.name} · ${snapshot.status}${snapshot.stopReason !== undefined ? `(${snapshot.stopReason})` : ''}`);
    lines.push(`脚本：${snapshot.scriptPath}`);
    if (snapshot.resumedFrom !== undefined)
        lines.push(`修订自：${snapshot.resumedFrom}`);
    if (snapshot.currentPhase !== undefined)
        lines.push(`当前 phase：${snapshot.currentPhase}`);
    lines.push(`phase：${phaseGraphText(snapshot)}`);
    lines.push(`命令集：${snapshot.commands.length > 0 ? snapshot.commands.join(', ') : '（无）'}`);
    if (snapshot.agents.length > 0)
        lines.push(`子代理：${snapshot.agents.map((a) => `${a.name}(${a.state})`).join(', ')}`);
    if (snapshot.pendingHoles.length > 0) {
        lines.push('等待补洞：');
        for (const hole of snapshot.pendingHoles) {
            lines.push(`- ${hole.holeId} · ${hole.name} · T=${hole.type} · 草稿 ${hole.draftPath}:${hole.line}`);
            if (hole.prompt !== '')
                lines.push(`  prompt：${hole.prompt}`);
        }
    }
    if (snapshot.presets.length > 0)
        lines.push(`仪表盘：${snapshot.presets.map((p) => `${p.id}(${p.kind})`).join(', ')}`);
    if (snapshot.pendingQuestions.length > 0) {
        lines.push('等待回答的问题：');
        for (const question of snapshot.pendingQuestions) {
            lines.push(`- ${question.questionId} · ${question.agentName ?? '匿名'}：${question.question}`);
            if (question.evidence !== undefined)
                lines.push(`  证据：${question.evidence}`);
        }
    }
    if (snapshot.artifacts.length > 0) {
        lines.push(`artifacts：${snapshot.artifacts.map((a) => `${a.id}(${a.kind} v${a.version}${a.primary ? ', primary' : ''})`).join(', ')}`);
    }
    if (snapshot.logs.length > 0)
        lines.push(`log（最近 ${Math.min(snapshot.logs.length, 12)} 行）：\n${snapshot.logs.slice(-12).join('\n')}`);
    lines.push(`reported items：${snapshot.reports.length} 条`);
    for (const item of snapshot.reports.slice(-5))
        lines.push(`- ${JSON.stringify(item)?.slice(0, 400) ?? ''}`);
    if (typeof snapshot.result !== 'undefined')
        lines.push(`return：\n${JSON.stringify(snapshot.result, null, 1)?.slice(0, 4000) ?? ''}`);
    if (snapshot.error !== undefined)
        lines.push(`error：${snapshot.error}`);
    return lines.join('\n');
}
