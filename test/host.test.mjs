import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../dist/index.js'
import { WorkflowService } from '../dist/engine/service.js'

/**
 * Build a fake Cordis context that records registrations and mimics Cordis's
 * injection guard: reading a service the plugin did not inject throws, so a
 * bare `ctx.someService` risks nothing only if it goes through `get()`.
 */
function fakeContext(workspace) {
  const tools = new Map()
  const commands = []
  const activated = []
  const services = new Map()
  const base = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
      get(name) {
        return tools.get(name)
      },
    },
    commands: {
      register(definition) {
        commands.push(definition)
        return () => undefined
      },
    },
    effect(callback) {
      callback()
    },
  }
  services.set('workingDirectory', { async ensure() { return workspace } })
  services.set('subagents', {
    async startActivation(spec) {
      activated.push(spec)
      return {
        childId: `child-${activated.length}`,
        name: 'child',
        result: Promise.resolve({ output: [{ type: 'text', text: `子代理回答 ${activated.length}` }], stopReason: 'completed' }),
        dispose: async () => undefined,
      }
    },
  })
  const ctx = new Proxy(base, {
    get(target, property) {
      if (property in target) return target[property]
      if (property === 'get') return (name) => services.get(name)
      if (typeof property === 'string') {
        throw new Error(`cannot get property "${property}" without inject`)
      }
      return undefined
    },
  })
  return { ctx, tools, commands, activated, services }
}

/**
 * A Config whose fields behave like DSH's volatile settings: each one is a live
 * wrapper over a mutable value, so a test can change a setting after apply().
 */
function makeConfig(initial = {}) {
  const values = {
    commandName: 'workflow',
    confirmation: 'chat',
    maxConcurrency: 2,
    subagentModel: '',
    notifyOnSettle: false,
    authoringGate: true,
    ...initial,
  }
  const config = Object.fromEntries(Object.keys(values).map((key) => [key, { get: () => values[key] }]))
  return { config, values }
}

const { config: CONFIG } = makeConfig()

const AGENT = {
  id: 'agent-1',
  session: { id: 'session-1' },
  status: 'idle',
  followup() {},
  inject() {},
}

const EXEC = { agent: AGENT, signal: new AbortController().signal }

const SCRIPT = `
interface Verdict {
  /** One sentence. */
  verdict: string
}
phase("盘点");
log("派出一个侦察员");
const scout = agent("侦察员");
const raw = await scout.ask("列出当前目录");
phase("验证");
const run = await world.run("node", ["-e", "console.log('gate ok')"]);
report({ exit: run.exitCode }, "progress");
artifact.metrics("progress", { metrics: [{ field: "exit" }] });
artifact.markdown("report", "# 报告\\n" + raw, { title: "报告", primary: true });
return { exit: run.exitCode, raw };
`

test('apply registers the command and the workflow tools', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-'))
  const { ctx, tools, commands } = fakeContext(workspace)
  apply(ctx, CONFIG)
  assert.deepEqual(commands.map((c) => c.name), ['workflow'])
  assert.match(commands[0].description, /动态工作流/)
  for (const name of [
    'load_workflow_authoring',
    'create_workflow',
    'confirm_workflow',
    'get_workflow_run',
    'list_workflow_runs',
    'fill_workflow_hole',
    'resume_workflow_run',
    'stop_workflow_run',
  ]) {
    assert.ok(tools.has(name), `missing tool ${name}`)
  }
})

test('authoring gate, compile diagnostics, confirmation and background run', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-run-'))
  const { ctx, tools, activated } = fakeContext(workspace)
  apply(ctx, CONFIG)

  // The gate refuses authoring tools before the contract is loaded.
  await assert.rejects(
    () => tools.get('create_workflow').execute({ script: 'return 1;' }, EXEC),
    /作者合约未加载/,
  )

  const authoring = await tools.get('load_workflow_authoring').execute({}, EXEC)
  assert.ok(authoring.text.includes('作者合约'))

  // A broken script returns diagnostics and states that nothing ran.
  const broken = await tools.get('create_workflow').execute(
    { script: 'const cmd = "npm";\nawait world.run(cmd, ["test"]);\nreturn 1;', name: '坏脚本' },
    EXEC,
  )
  assert.equal(broken.ok, false)
  assert.match(broken.text, /未运行任何东西/)
  assert.match(broken.text, /命令名必须是编译期字符串字面量/)

  // A clean script stops at the confirmation gate.
  const prepared = await tools.get('create_workflow').execute({ script: SCRIPT, name: '冒烟' }, EXEC)
  assert.equal(prepared.ok, true, prepared.text)
  assert.match(prepared.text, /待确认/)
  assert.match(prepared.text, /phase 图/)
  assert.match(prepared.text, /将执行的命令集：node/)
  assert.match(prepared.text, /report\(markdown, primary\)/)
  const payload = JSON.parse(prepared.data)
  assert.equal(payload.status, 'awaiting_confirmation')
  assert.deepEqual(payload.manifest.phases.map((p) => p.name), ['盘点', '验证'])

  // Approving starts the run; the completion notice is not sent (notifyOnSettle false).
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, EXEC)
  assert.equal(approved.ok, true, approved.text)
  assert.match(approved.text, /完成会自动通知/)

  // Wait for settlement through the snapshot tool.
  let snapshot
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  assert.ok(runId !== undefined, 'approved text names the run id')
  for (let i = 0; i < 100; i++) {
    const result = await tools.get('get_workflow_run').execute({ run_id: runId }, EXEC)
    snapshot = JSON.parse(result.data)
    if (snapshot.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(snapshot.status, 'completed', snapshot.error)
  assert.equal(snapshot.result.exit, 0)
  assert.match(snapshot.result.raw, /子代理回答/)
  assert.equal(activated.length, 1)
  assert.ok(snapshot.reports.some((item) => item.exit === 0))
  assert.ok(snapshot.artifacts.some((artifact) => artifact.id === 'report' && artifact.primary === true))
  assert.ok(snapshot.presets.some((preset) => preset.id === 'progress' && preset.kind === 'metrics' && preset.primary === false))
  assert.ok(existsSync(join(workspace, '.dsh-workflows', 'runs', runId, 'journal.jsonl')))
})

test('the slash command queues an authoring directive for the agent', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-cmd-'))
  const { ctx, commands } = fakeContext(workspace)
  const queued = []
  const agent = { ...AGENT, followup: (message) => queued.push(message) }
  apply(ctx, CONFIG)
  const result = await commands[0].handler({ agent, rawInput: '调研三个 CLI', signal: new AbortController().signal })
  assert.equal(result.kind, 'success')
  assert.equal(queued.length, 1)
  const text = queued[0].content.map((block) => block.text).join('\n')
  assert.match(text, /load_workflow_authoring/)
  assert.match(text, /调研三个 CLI/)
  assert.match(text, /create_workflow/)
})

test('a settings change applies without restarting the plugin', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-live-'))
  const { ctx, tools, commands } = fakeContext(workspace)
  const { config, values } = makeConfig()
  apply(ctx, config)
  assert.equal(commands.length, 1)

  // The authoring gate is on: create_workflow refuses before the contract loads.
  await assert.rejects(() => tools.get('create_workflow').execute({ script: 'return 1;' }, EXEC), /作者合约未加载/)

  // Turning the gate off through the live setting opens the tool immediately.
  values.authoringGate = false
  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("一次");\nreturn { ok: true };', name: '关闭门控' },
    EXEC,
  )
  assert.equal(prepared.ok, true, prepared.text)
  assert.match(prepared.text, /待确认/)

  // The confirmation mode is read per call as well.
  values.confirmation = 'auto'
  const prepared2 = await tools.get('create_workflow').execute(
    { script: 'phase("一次");\nreturn { ok: true };', name: '自动确认' },
    EXEC,
  )
  assert.equal(prepared2.ok, true, prepared2.text)
  assert.match(prepared2.text, /已在后台启动/)
})

test('fill_workflow_hole grows the script, keeps the run id and replays settled asks', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-hole-'))
  const { ctx, tools, activated } = fakeContext(workspace)
  apply(ctx, CONFIG)

  await tools.get('load_workflow_authoring').execute({}, EXEC)
  const script = `
interface Plan {
  /** Steps to take. */
  steps: string[]
}
phase("盘点");
const scout = agent("侦察员");
const survey = await scout.ask("列出目录");
const plan = await hole<Plan>("决定步骤", \`盘点结果：\${survey}\`);
return plan;
`
  const prepared = await tools.get('create_workflow').execute({ script, name: '补洞' }, EXEC)
  assert.equal(prepared.ok, true, prepared.text)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, EXEC)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  assert.ok(runId !== undefined)

  // Wait until the run is parked on the hole.
  let snapshot
  for (let i = 0; i < 100; i++) {
    const result = await tools.get('get_workflow_run').execute({ run_id: runId }, EXEC)
    snapshot = JSON.parse(result.data)
    if (snapshot.pendingHoles.length > 0) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(snapshot.pendingHoles.length, 1, JSON.stringify(snapshot))
  const hole = snapshot.pendingHoles[0]
  assert.equal(hole.name, '决定步骤')
  assert.equal(hole.type, 'Plan')
  assert.match(hole.prompt, /盘点结果：子代理回答/)
  assert.equal(snapshot.status, 'running')

  const filled = await tools.get('fill_workflow_hole').execute(
    { run_id: runId, hole_id: hole.holeId, script: 'return { steps: ["写文档", "跑测试"] };' },
    EXEC,
  )
  assert.equal(filled.ok, true, filled.text)
  assert.match(filled.text, new RegExp(runId))

  for (let i = 0; i < 100; i++) {
    const result = await tools.get('get_workflow_run').execute({ run_id: runId }, EXEC)
    snapshot = JSON.parse(result.data)
    if (snapshot.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(snapshot.status, 'completed', snapshot.error)
  assert.deepEqual(snapshot.result, { steps: ['写文档', '跑测试'] })
  // The settled ask replayed from the journal instead of paying again.
  assert.equal(activated.length, 1, 'the ask must not run twice after the hole fill')
})

test('a compiled body failure keeps the hole waiting', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-hole-bad-'))
  const { ctx, tools } = fakeContext(workspace)
  apply(ctx, CONFIG)
  await tools.get('load_workflow_authoring').execute({}, EXEC)
  const script = `
interface Plan { steps: string[] }
phase("盘点");
const plan = await hole<Plan>("决定步骤", "等一段代码");
return plan;
`
  const prepared = await tools.get('create_workflow').execute({ script, name: '补洞诊断' }, EXEC)
  assert.equal(prepared.ok, true, prepared.text)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, EXEC)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  let snapshot
  for (let i = 0; i < 100; i++) {
    const result = await tools.get('get_workflow_run').execute({ run_id: runId }, EXEC)
    snapshot = JSON.parse(result.data)
    if (snapshot.pendingHoles.length > 0) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const hole = snapshot.pendingHoles[0]
  const bad = await tools.get('fill_workflow_hole').execute(
    { run_id: runId, hole_id: hole.holeId, script: 'const broken: number = "oops"; return { steps: [] };' },
    EXEC,
  )
  assert.equal(bad.ok, false)
  assert.match(bad.text, /未拼接任何内容/)
  const after = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, EXEC)).data)
  assert.equal(after.status, 'running')
  assert.equal(after.pendingHoles.length, 1)
})

test('a completed run is readable from disk by a later process', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-disk-'))
  const { ctx, tools } = fakeContext(workspace)
  apply(ctx, CONFIG)
  await tools.get('load_workflow_authoring').execute({}, EXEC)
  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("完成");\nreport({ done: true });\nreturn { ok: true, n: 7 };', name: '落盘' },
    EXEC,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, EXEC)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  for (let i = 0; i < 100; i++) {
    const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, EXEC)).data)
    if (snapshot.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  // A new service instance sees only what the journal and state file hold.
  const revived = new WorkflowService({ ask: async () => ({ text: '' }), notify: () => undefined })
  const runs = await revived.list(workspace)
  const run = runs.find((entry) => entry.runId === runId)
  assert.ok(run !== undefined)
  assert.equal(run.status, 'completed')
  assert.deepEqual(run.result, { ok: true, n: 7 })
  assert.equal(run.reports.length, 1)
})
