import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../dist/index.js'
import { decideCommandEntry } from '../dist/directive.js'
import { WorkflowService } from '../dist/engine/service.js'
import { parseConfirmationDetail } from '../dist/engine/confirmation.js'

/**
 * Build a fake Cordis context that records registrations and mimics Cordis's
 * injection guard: reading a service the plugin did not inject throws, so a
 * bare `ctx.someService` risks nothing only if it goes through `get()`.
 */
function fakeContext(workspace, options = {}) {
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
        return () => {
          const index = commands.indexOf(definition)
          if (index !== -1) commands.splice(index, 1)
        }
      },
    },
    effect(callback) {
      callback()
    },
  }
  services.set('workingDirectory', { async ensure() { return workspace } })
  const asked = []
  if (options.answers !== undefined) {
    services.set('userQuestions', {
      async ask(request) {
        asked.push(request)
        const answer = options.answers.shift() ?? '取消'
        const feedback = options.feedback !== undefined ? options.feedback.shift() : undefined
        const selected = Array.isArray(answer) ? answer : [answer]
        return { answers: [{ id: 'confirm-workflow', selected, ...(feedback !== undefined ? { custom: feedback } : {}) }] }
      },
    })
  }
  const jobLines = []
  const jobProgress = []
  if (options.withJobs === true) {
    services.set('jobs', {
      start(spec) {
        const handle = {
          append: (text) => jobLines.push(text),
          updateProgress: (line) => jobProgress.push(line),
        }
        const hooks = spec.run(handle)
        // The panel test never needs the settlement payload itself.
        if (hooks && hooks.done && typeof hooks.done.catch === 'function') hooks.done.catch(() => undefined)
        return 'workflow-test-1'
      },
    })
  }
  if (options.withInject === true) {
    base.inject = (deps, callback) => {
      if (deps.includes('webServer') && services.get('webServer') === undefined) {
        services.set('webServer', {})
        callback({})
      }
      return { dispose: () => undefined }
    }
  }
  const releases = []
  services.set('subagents', {
    async startActivation(spec) {
      activated.push(spec)
      const providerCode = options.providerErrors !== undefined ? options.providerErrors.shift() : undefined
      if (providerCode !== undefined) {
        const failure = new Error(`provider failure ${providerCode}`)
        failure.code = providerCode
        return {
          childId: `child-fail-${activated.length}`,
          name: 'child',
          result: Promise.reject(failure),
          dispose: async () => undefined,
        }
      }
      if (options.askDelayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.askDelayMs))
      const index = activated.length
      let release
      const gate = options.holdAsk === true ? new Promise((resolve) => { release = resolve }) : Promise.resolve()
      if (release !== undefined) releases.push(release)
      // A real child is cancelled by the run's abort signal; mirror that so a
      // stop does not leave the fake ask pending forever.
      const aborted = new Promise((_, reject) => {
        const signal = spec.signal
        if (signal === undefined) return
        if (signal.aborted) reject(new Error('cancelled'))
        else signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      })
      const result = Promise.race([gate, aborted]).then(() => ({
        output: [{ type: 'text', text: `子代理回答 ${index}` }],
        stopReason: 'completed',
      }))
      return { childId: `child-${index}`, name: 'child', result, dispose: async () => undefined }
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
  return {
    ctx,
    tools,
    commands,
    activated,
    services,
    asked,
    jobLines,
    jobProgress,
    releaseAll: () => { for (const release of releases.splice(0)) release() },
  }
}

/**
 * A Config whose fields behave like DSH's volatile settings: each one is a live
 * wrapper over a mutable value, so a test can change a setting after apply().
 */
function makeConfig(initial = {}) {
  const values = {
    commandName: 'workflow',
    menuEntry: 'auto',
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
  assert.equal(commands[0].description, '用脚本编排子代理')
  assert.equal(commands[0].definitionId, 'dsh-dynamic-workflow')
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

test('a Web carrier hands the slash entry to the native client row', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-web-'))
  const { ctx, services, commands, tools } = fakeContext(workspace)
  services.set('webServer', {})
  apply(ctx, makeConfig().config)
  // No Host command means the client contribution can own the name without a
  // catalog collision; the tools stay available either way.
  assert.deepEqual(commands, [])
  assert.ok(tools.has('create_workflow'))
})

test('a late Web carrier disposes the Host command', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-late-web-'))
  const { ctx, commands } = fakeContext(workspace, { withInject: true })
  apply(ctx, makeConfig().config)
  assert.deepEqual(commands, [])
})

test('menuEntry host and custom command names keep the Host command', () => {
  const hostWorkspace = mkdtempSync(join(tmpdir(), 'dwf-host-forced-'))
  const hostCase = fakeContext(hostWorkspace)
  hostCase.services.set('webServer', {})
  apply(hostCase.ctx, makeConfig({ menuEntry: 'host' }).config)
  assert.deepEqual(hostCase.commands.map((command) => command.name), ['workflow'])

  const customWorkspace = mkdtempSync(join(tmpdir(), 'dwf-host-custom-'))
  const customCase = fakeContext(customWorkspace)
  customCase.services.set('webServer', {})
  apply(customCase.ctx, makeConfig({ commandName: 'wf' }).config)
  assert.deepEqual(customCase.commands.map((command) => command.name), ['wf'])
})

test('command entry decision matrix', () => {
  assert.deepEqual(decideCommandEntry({ menuEntry: 'auto', commandName: 'workflow', webHost: true }), {
    registerHostCommand: false,
    clientEntry: true,
    reason: 'web-client',
  })
  assert.deepEqual(decideCommandEntry({ menuEntry: 'auto', commandName: 'workflow', webHost: false }), {
    registerHostCommand: true,
    clientEntry: false,
    reason: 'no-web-client',
  })
  assert.deepEqual(decideCommandEntry({ menuEntry: 'client', commandName: 'workflow', webHost: true }), {
    registerHostCommand: false,
    clientEntry: true,
    reason: 'forced-client',
  })
  assert.deepEqual(decideCommandEntry({ menuEntry: 'host', commandName: 'workflow', webHost: true }), {
    registerHostCommand: true,
    clientEntry: false,
    reason: 'forced-host',
  })
  assert.deepEqual(decideCommandEntry({ menuEntry: 'auto', commandName: 'wf', webHost: true }), {
    registerHostCommand: true,
    clientEntry: false,
    reason: 'custom-name',
  })
  assert.deepEqual(decideCommandEntry({ menuEntry: 'client', commandName: 'workflow', webHost: false }), {
    registerHostCommand: true,
    clientEntry: false,
    reason: 'no-web-client',
  })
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
  const prepared = await tools.get('create_workflow').execute({ script: SCRIPT, name: '冒烟', purpose: '验证确认窗与后台运行闭环' }, EXEC)
  assert.equal(prepared.ok, true, prepared.text)
  assert.match(prepared.text, /## 任务概览/)
  assert.match(prepared.text, /验证确认窗与后台运行闭环/)
  assert.match(prepared.text, /## 执行影响与权限/)
  assert.match(prepared.text, /## 执行计划/)
  assert.match(prepared.text, /## 执行详情/)
  assert.match(prepared.text, /## 脚本/)
  assert.match(prepared.text, /命令白名单：node/)
  assert.match(prepared.text, /report（markdown，primary，验证）/)
  const payload = JSON.parse(prepared.data)
  assert.equal(payload.status, 'awaiting_confirmation')
  assert.equal(payload.purpose, '验证确认窗与后台运行闭环')
  assert.equal(payload.source, 'inline')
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

test('the dialog carries the structured card and turns change requests into feedback', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-confirm-'))
  const { ctx, tools, activated, asked } = fakeContext(workspace, {
    answers: [[], ['请求修改']],
    feedback: ['第 3 阶段不要合并 main；先给我看发布门控结果', undefined],
  })
  const { config } = makeConfig({ confirmation: 'dialog' })
  apply(ctx, config)
  await tools.get('load_workflow_authoring').execute({}, EXEC)
  const prepared = await tools.get('create_workflow').execute(
    { script: SCRIPT, name: '发布演练', purpose: '演练确认窗的影响与修改意见回流' },
    EXEC,
  )
  assert.equal(prepared.ok, false, prepared.text)
  assert.match(prepared.text, /尚未运行任何东西/)
  assert.match(prepared.text, /请求修改|修改意见/)
  assert.match(prepared.text, /不要合并 main/)
  assert.equal(activated.length, 0, 'a change request must not start a run')

  // A label-only change request (the generic question card path) is a revise
  // too, and asks for specific feedback rather than starting anything.
  const second = await tools.get('create_workflow').execute(
    { script: SCRIPT, name: '发布演练 2', purpose: '覆盖只选请求修改、不填意见的路径' },
    EXEC,
  )
  assert.equal(second.ok, false, second.text)
  assert.match(second.text, /用户没有填写具体意见/)
  assert.equal(activated.length, 0)

  assert.equal(asked.length, 2)
  const question = asked[0].questions[0]
  assert.equal(question.header, '动态工作流确认')
  assert.deepEqual(question.options.map((option) => option.label), ['批准运行', '请求修改', '取消'])
  const card = parseConfirmationDetail(question.detail)
  assert.ok(card !== undefined, 'question detail carries the structured card')
  assert.equal(card.task.name, '发布演练')
  assert.equal(card.task.purpose, '演练确认窗的影响与修改意见回流')
  assert.equal(card.phases.length, 2)
  assert.equal(card.phases[1].commands[0].name, 'node')
  assert.equal(card.phases[1].artifacts.find((artifact) => artifact.id === 'report').phase, '验证')
  assert.ok(card.impact.changes.some((chip) => chip.label.includes('子代理')))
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
  assert.match(prepared.text, /## 任务概览/)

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

/** An agent that records what the plugin queues for the model. */
function makeAgent() {
  const messages = []
  const agent = {
    id: 'agent-amend',
    session: { id: 'session-amend' },
    status: 'idle',
    followup: (message) => messages.push(message),
    inject: (message) => messages.push(message),
  }
  return { agent, messages }
}

async function waitForHole(tools, runId, exec) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const snapshot = await tools.get('get_workflow_run').execute({ run_id: runId }, exec)
    const data = JSON.parse(snapshot.data)
    if (Array.isArray(data.pendingHoles) && data.pendingHoles.length > 0) return data.pendingHoles[0]
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('the run never waited on a hole')
}

async function loadContract(tools, exec) {
  await tools.get('load_workflow_authoring').execute({}, exec)
}

async function waitFor(tools, runId, exec, wanted = (snapshot) => snapshot.status !== 'running', attempts = 200) {
  let snapshot
  for (let i = 0; i < attempts; i++) {
    snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
    if (wanted(snapshot)) return snapshot
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return snapshot
}

test('amend imports unchanged asks from the predecessor and runs the changed one live', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-'))
  const { ctx, tools, activated } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const seed = `
phase("问两位");
const reviewer = agent("评审员");
const first = await reviewer.ask("问题一");
const second = await reviewer.ask("问题二");
return { first, second };
`
  const prepared = await tools.get('create_workflow').execute({ script: seed, name: '修订基线' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const oldRunId = /run id：(\S+)/.exec(approved.text)?.[1]
  const before = await waitFor(tools, oldRunId, exec)
  assert.equal(before.status, 'completed')
  assert.equal(activated.length, 2)

  const revised = seed.replace('问题二', '问题二改')
  const amended = await tools.get('amend_workflow').execute({ run_id: oldRunId, script: revised }, exec)
  assert.equal(amended.ok, true, amended.text)
  assert.match(amended.text, /已修订并重启/)
  assert.match(amended.text, new RegExp(`取代 ${oldRunId}`))
  const newRunId = /新 run id：(\S+?)(（|\n)/.exec(amended.text)?.[1]
  assert.ok(newRunId !== undefined, amended.text)

  const successor = await waitFor(tools, newRunId, exec)
  assert.equal(successor.status, 'completed', successor.error)
  assert.equal(successor.resumedFrom, oldRunId)
  const successorText = (await tools.get('get_workflow_run').execute({ run_id: newRunId }, exec)).text
  assert.match(successorText, new RegExp(`修订自：${oldRunId}`))
  // Only the changed ask paid for a model call: three activations total.
  assert.equal(activated.length, 3, 'the unchanged ask must replay from the imported cache')
  assert.equal(successor.result.first, before.result.first)
  assert.notEqual(successor.result.second, before.result.second)

  const predecessor = await waitFor(tools, oldRunId, exec, () => true)
  assert.equal(predecessor.status, 'superseded')
})

test('amending with identical path bytes is rejected as script_unchanged', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-same-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("一次");\nreturn { ok: true };', name: '字节未变' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  await waitFor(tools, runId, exec)

  const before = JSON.parse((await tools.get('list_workflow_runs').execute({}, exec)).data).length
  const rejected = await tools.get('amend_workflow').execute({ run_id: runId, path: payload.draftPath }, exec)
  assert.equal(rejected.ok, false)
  assert.match(rejected.text, /script_unchanged/)
  const after = JSON.parse((await tools.get('list_workflow_runs').execute({}, exec)).data).length
  assert.equal(after, before, 'script_unchanged must not create a run')

  // Editing the file makes the same call amend normally.
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(workspace, payload.draftPath), 'phase("一次");\nreturn { ok: false };', 'utf8')
  const amended = await tools.get('amend_workflow').execute({ run_id: runId, path: payload.draftPath }, exec)
  assert.equal(amended.ok, true, amended.text)
})

test('a settings-only amend retunes a live run in place', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-retune-'))
  const { ctx, tools, activated } = fakeContext(workspace, { askDelayMs: 400 })
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("慢问");\nconst slow = agent("慢");\nconst answer = await slow.ask("慢问题");\nreturn { answer };', name: '调参' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 60))

  const runsBefore = JSON.parse((await tools.get('list_workflow_runs').execute({}, exec)).data).length
  const retuned = await tools.get('amend_workflow').execute({ run_id: runId, max_concurrency: 3 }, exec)
  assert.equal(retuned.ok, true, retuned.text)
  assert.match(retuned.text, /原地调整并发上限/)
  const runsAfter = JSON.parse((await tools.get('list_workflow_runs').execute({}, exec)).data).length
  assert.equal(runsAfter, runsBefore, 'retune must not create a run')

  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed')
  assert.equal(activated.length, 1)
  const state = JSON.parse((await import('node:fs')).readFileSync(join(workspace, '.dsh-workflows', 'runs', runId, 'state.json'), 'utf8'))
  assert.equal(state.maxConcurrency, 3)
})

test('amend diagnostics leave the predecessor untouched', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-bad-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("一次");\nreturn { ok: true };', name: '诊断修订' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  await waitFor(tools, runId, exec)

  const runsBefore = JSON.parse((await tools.get('list_workflow_runs').execute({}, exec)).data).length
  const bad = await tools.get('amend_workflow').execute(
    { run_id: runId, script: 'const cmd = "npm";\nawait world.run(cmd, ["test"]);\nreturn 1;' },
    exec,
  )
  assert.equal(bad.ok, false)
  assert.match(bad.text, /未停止任何运行、未创建任何运行/)
  const runsAfter = JSON.parse((await tools.get('list_workflow_runs').execute({}, exec)).data).length
  assert.equal(runsAfter, runsBefore)
  const stillCompleted = await waitFor(tools, runId, exec, () => true)
  assert.equal(stillCompleted.status, 'completed')
})

test('the imported cache closes after a live world.run in the revision', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-cache-'))
  const { ctx, tools, activated } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const seed = `
phase("跑");
const gate = await world.run("node", ["-e", "console.log(1)"]);
const reviewer = agent("评审员");
const answer = await reviewer.ask("同一个问题");
return { answer, code: gate.exitCode };
`
  const prepared = await tools.get('create_workflow').execute({ script: seed, name: '缓存失效' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const oldRunId = /run id：(\S+)/.exec(approved.text)?.[1]
  await waitFor(tools, oldRunId, exec)
  assert.equal(activated.length, 1)

  // Same ask text, but a different command runs first: the world has moved, so
  // the imported answer may not describe it any more.
  const revised = seed.replace('console.log(1)', 'console.log(2)')
  const amended = await tools.get('amend_workflow').execute({ run_id: oldRunId, script: revised }, exec)
  assert.equal(amended.ok, true, amended.text)
  const newRunId = /新 run id：(\S+?)(（|\n)/.exec(amended.text)?.[1]
  const successor = await waitFor(tools, newRunId, exec)
  assert.equal(successor.status, 'completed', successor.error)
  assert.equal(activated.length, 2, 'the ask must run live once the revision touched the world')
})

const CHILD = (id) => ({ id, session: { id: 'child-session' }, followup() {}, inject() {} })

async function waitForQuestion(tools, runId, exec) {
  for (let i = 0; i < 200; i++) {
    const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
    if (snapshot.pendingQuestions.length > 0) return snapshot.pendingQuestions[0]
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('no pending question appeared')
}

test('a subagent question suspends only its ask and the answer is returned verbatim', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-escalate-'))
  const fake = fakeContext(workspace, { holdAsk: true })
  const { ctx, tools } = fake
  const { agent, messages } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("问");\nconst reviewer = agent("评审员");\nconst answer = await reviewer.ask("做一个不可能通过的判断");\nreturn { answer };', name: '升级' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  for (let i = 0; i < 200; i++) {
    const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
    if (snapshot.agents.some((entry) => entry.state === 'busy')) break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }

  const childExec = { agent: CHILD('child-1'), signal: new AbortController().signal }
  const escalating = tools.get('escalate_workflow_question').execute(
    { question: '覆盖率只能到 94%，按哪个标准判定？', evidence: 'npm test -- --coverage 输出 94%' },
    childExec,
  )
  const question = await waitForQuestion(tools, runId, exec)
  assert.match(question.questionId, /^dwfq-/)
  assert.equal(question.agentName, '评审员')
  assert.match(question.question, /覆盖率/)
  assert.match(question.evidence, /94%/)
  // The owner session was told about it.
  assert.ok(messages.some((message) => JSON.stringify(message).includes(question.questionId)), 'escalation notice must reach the owner')

  // Only this ask is suspended: the run is still running, not terminal.
  const during = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
  assert.equal(during.status, 'running')

  const resolved = await tools.get('resolve_workflow_question').execute(
    { question_id: question.questionId, text: '94 可接受，按 94 判定。' },
    exec,
  )
  assert.equal(resolved.ok, true, resolved.text)
  const answer = await escalating
  assert.equal(answer.text, '94 可接受，按 94 判定。')

  const after = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
  assert.equal(after.pendingQuestions.length, 0)

  fake.releaseAll()
  const finished = await waitFor(tools, runId, exec)
  assert.equal(finished.status, 'completed')
  assert.equal(finished.result.answer, '子代理回答 1')
})

test('the fourth escalation returns an ordinary result instead of waiting', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-escalate-cap-'))
  const fake = fakeContext(workspace, { holdAsk: true })
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("问");\nconst a = agent("问答者");\nreturn { answer: await a.ask("提问三次以上") };', name: '上限' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  for (let i = 0; i < 200; i++) {
    const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
    if (snapshot.agents.some((entry) => entry.state === 'busy')) break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const childExec = { agent: CHILD('child-1'), signal: new AbortController().signal }
  for (let turn = 1; turn <= 3; turn++) {
    const escalating = tools.get('escalate_workflow_question').execute({ question: `第 ${turn} 次提问` }, childExec)
    const question = await waitForQuestion(tools, runId, exec)
    await tools.get('resolve_workflow_question').execute({ question_id: question.questionId, text: `答复 ${turn}` }, exec)
    assert.equal((await escalating).text, `答复 ${turn}`)
  }
  const fourth = await tools.get('escalate_workflow_question').execute({ question: '第 4 次提问' }, childExec)
  assert.equal(fourth.ok, true)
  assert.match(fourth.text, /上限/)
  const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
  assert.equal(snapshot.pendingQuestions.length, 0, 'the capped call must not queue a question')

  fake.releaseAll()
  await waitFor(tools, runId, exec)
})

test('stopping the run voids its open question', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-escalate-stop-'))
  const fake = fakeContext(workspace, { holdAsk: true })
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { script: 'phase("问");\nconst a = agent("问答者");\nreturn { answer: await a.ask("等一个决定") };', name: '停止作废' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  for (let i = 0; i < 200; i++) {
    const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
    if (snapshot.agents.some((entry) => entry.state === 'busy')) break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const childExec = { agent: CHILD('child-1'), signal: new AbortController().signal }
  const escalating = tools.get('escalate_workflow_question').execute({ question: '会一直等下去吗' }, childExec)
  // The stop rejects this promise while the test is still awaiting the stop;
  // keep that rejection observed until assert.rejects attaches.
  const observed = escalating.catch((error) => error)
  await waitForQuestion(tools, runId, exec)
  await tools.get('stop_workflow_run').execute({ run_id: runId, reason: 'model' }, exec)
  assert.match(String(await observed), /作废/)
  const stopped = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.pendingQuestions.length, 0)
})

test('a non-subagent caller cannot escalate', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-escalate-other-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  apply(ctx, CONFIG)
  await assert.rejects(
    () => tools.get('escalate_workflow_question').execute({ question: 'x' }, { agent, signal: new AbortController().signal }),
    /子代理/,
  )
})

test('the snippet bench runs world reads in the same sandbox and persists nothing', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-eval-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const result = await tools.get('eval_workflow_snippet').execute(
    {
      code: 'log("开始试车");\nconst r = await world.run("node", ["-e", "console.log(\'bench\')"]);\nlog(`退出码 ${r.exitCode}`);\nreturn { out: r.stdout.trim(), runId: run.id };',
      confirm_world_run: true,
    },
    exec,
  )
  assert.equal(result.ok, true, result.text)
  assert.match(result.text, /- 开始试车/)
  assert.match(result.text, /- 退出码 0/)
  assert.match(result.text, /"out": "bench"/)
  assert.match(result.text, /dwfeval-/)
  const { existsSync } = await import('node:fs')
  assert.equal(existsSync(join(workspace, '.dsh-workflows')), false, 'the bench must not create a run directory')
})

test('the snippet bench has no agent() and refuses to run unconfirmed commands', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-eval-gate-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const withAgent = await tools.get('eval_workflow_snippet').execute({ code: 'const scout = agent("x");\nreturn 1;' }, exec)
  assert.equal(withAgent.ok, false)
  assert.match(withAgent.text, /Cannot find name 'agent'/)
  assert.match(withAgent.text, /未执行任何代码/)

  const unconfirmed = await tools.get('eval_workflow_snippet').execute(
    { code: 'const r = await world.run("node", ["-e", "console.log(1)"]);\nreturn r.stdout;' },
    exec,
  )
  assert.equal(unconfirmed.ok, false)
  assert.match(unconfirmed.text, /confirm_world_run=true/)
  assert.match(unconfirmed.text, /未执行任何命令/)

  const confirmed = await tools.get('eval_workflow_snippet').execute(
    { code: 'const r = await world.run("node", ["-e", "console.log(1)"]);\nreturn r.stdout.trim();', confirm_world_run: true },
    exec,
  )
  assert.equal(confirmed.ok, true, confirmed.text)
  assert.match(confirmed.text, /"1"/)
})

test('the snippet bench caps its return value and its wall clock', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-eval-caps-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const huge = await tools.get('eval_workflow_snippet').execute({ code: 'return "x".repeat(300000);' }, exec)
  assert.equal(huge.ok, false)
  assert.match(huge.text, /262144|上限/)

  const slow = await tools.get('eval_workflow_snippet').execute(
    { code: 'await world.run("node", ["-e", "setTimeout(() => {}, 2000)"]);\nreturn "done";', confirm_world_run: true, timeout_ms: 300 },
    exec,
  )
  assert.equal(slow.ok, false)
  assert.match(slow.text, /上限|超时|300/)
})

test('save, list and run a saved workflow with declared args', async () => {
  process.env.DSH_WORKFLOW_HOME = mkdtempSync(join(tmpdir(), 'dwf-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-saved-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const saved = await tools.get('save_workflow').execute(
    {
      name: 'greet',
      description: '按名字打招呼，演示参数声明与按名运行。',
      when_to_use: '需要重复向某人打招呼时。',
      scope: 'project',
      args: [{ name: 'who', type: 'string', required: true, description: '要打招呼的人。' }],
      script: 'log(`准备向 ${String(args.who)} 打招呼`);\nreturn { who: String(args.who) };',
    },
    exec,
  )
  assert.equal(saved.ok, true, saved.text)
  assert.match(saved.text, /已新建/)
  const { existsSync, readFileSync } = await import('node:fs')
  const file = join(workspace, 'workflows', 'greet.dwf.ts')
  assert.ok(existsSync(file), 'project workflow file must exist')
  const text = readFileSync(file, 'utf8')
  assert.match(text, /^\/\* dynamic-workflow/)
  assert.match(text, /args:/)

  const listed = await tools.get('list_saved_workflows').execute({}, exec)
  assert.equal(listed.ok, true, listed.text)
  assert.match(listed.text, /greet｜project｜按名字打招呼/)
  assert.match(listed.text, /who:string（必填）/)

  // A required arg missing is refused before anything is compiled or confirmed.
  await assert.rejects(
    () => tools.get('create_workflow').execute({ saved: { name: 'greet' }, name: '按名运行' }, exec),
    /参数校验失败/,
  )

  const prepared = await tools.get('create_workflow').execute({ saved: { name: 'greet', args: { who: '小明' } } }, exec)
  assert.equal(prepared.ok, true, prepared.text)
  const payload = JSON.parse(prepared.data)
  assert.equal(payload.runName, 'greet')
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed', snapshot.error)
  assert.deepEqual(snapshot.result, { who: '小明' })

  // Saving the same name replaces it and says so.
  const again = await tools.get('save_workflow').execute(
    { name: 'greet', description: '更新后的描述。', scope: 'project', args: [{ name: 'who', type: 'string', required: true }], script: 'return { who: String(args.who) };' },
    exec,
  )
  assert.equal(again.ok, true, again.text)
  assert.match(again.text, /已覆盖/)
})

test('save_workflow compiles first and writes nothing on diagnostics', async () => {
  process.env.DSH_WORKFLOW_HOME = mkdtempSync(join(tmpdir(), 'dwf-home-bad-'))
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-saved-bad-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const bad = await tools.get('save_workflow').execute(
    { name: 'broken', description: '坏脚本', scope: 'project', script: 'const cmd = "npm";\nawait world.run(cmd, ["test"]);\nreturn 1;' },
    exec,
  )
  assert.equal(bad.ok, false)
  assert.match(bad.text, /未写入任何文件/)
  assert.match(bad.text, /命令名必须是编译期字符串字面量/)
  const { existsSync } = await import('node:fs')
  assert.equal(existsSync(join(workspace, 'workflows', 'broken.dwf.ts')), false)
})

test('json parameters may arrive already JSON-encoded', async () => {
  process.env.DSH_WORKFLOW_HOME = mkdtempSync(join(tmpdir(), 'dwf-home-json-'))
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-saved-json-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const saved = await tools.get('save_workflow').execute(
    {
      name: 'encoded',
      description: '参数以 JSON 字符串传入。',
      scope: 'project',
      args: JSON.stringify([{ name: 'who', type: 'string', required: true }]),
      script: 'return { who: String(args.who) };',
    },
    exec,
  )
  assert.equal(saved.ok, true, saved.text)
  const { readFileSync } = await import('node:fs')
  const text = readFileSync(join(workspace, 'workflows', 'encoded.dwf.ts'), 'utf8')
  assert.match(text, /args:/)
  assert.match(text, /name: who/)

  const prepared = await tools.get('create_workflow').execute(
    { saved: JSON.stringify({ name: 'encoded', args: { who: '编码' } }) },
    exec,
  )
  assert.equal(prepared.ok, true, prepared.text)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed', snapshot.error)
  assert.deepEqual(snapshot.result, { who: '编码' })
})

test('the panel job receives the manifest, agent, artifact, preset and report lines', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-panel-lines-'))
  const fake = fakeContext(workspace, { withJobs: true })
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const script = `
phase("一问");
const a = agent("面板测试员");
const v = await a.ask("只回答 JSON");
report({ v }, "board1");
artifact.board("board1", { key: "v", status: "v", columns: ["ok"] });
artifact.markdown("panel", "# 面板", { primary: true });
phase("二记");
log("准备结束");
return { v };
`
  const prepared = await tools.get('create_workflow').execute({ script, name: '面板数据' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed', snapshot.error)

  const text = fake.jobLines.join('')
  assert.match(text, /\[manifest\] 一问\|二记/, 'manifest must reach the job even though it is created after approve')
  assert.match(text, /\[phase\] 一问/, 'the entered phase must reach the job so the timeline can segment agents')
  assert.match(text, /\[phase\] 二记/)
  assert.match(text, /\[phase-agents\] .*"phase":"一问".*"面板测试员"/, 'the panel receives the static phase → agent map')
  assert.match(text, /\[agent\] 面板测试员 busy/, 'the first busy state must be buffered, not lost')
  assert.match(text, /\[artifact\] panel markdown v1 1 /, 'an un-awaited artifact publish must be recorded and streamed')
  assert.match(text, /\[preset\] board1 board/)
  assert.match(text, /\[report\] board1/)
  assert.ok(fake.jobProgress.includes('一问') || fake.jobProgress.includes('二记'), 'phase progress line must be set')
  const panelArtifact = snapshot.artifacts.find((artifact) => artifact.id === 'panel')
  assert.ok(panelArtifact !== undefined, 'the un-awaited artifact must land in the snapshot')
  assert.match(panelArtifact.artifactPath, /^\.dsh-workflows\/runs\/[^/]+\/artifacts\/panel\/v1\/content\.md$/)
  assert.ok(text.includes(panelArtifact.artifactPath.replace(/\//g, '%2F')), 'the panel line carries the encoded stored path')
})

test('transient provider failures retry outside the script and the run completes', async () => {
  process.env.DWF_PROVIDER_RETRY_MS = '1'
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-provider-ok-'))
  const fake = fakeContext(workspace, { withJobs: true, providerErrors: ['RATE_LIMIT', 'TRANSPORT'] })
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { name: '韧性', script: 'phase("问");\nconst a = agent("调研员");\nconst v = await a.ask("问一句");\nreturn { v };' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed', snapshot.error)
  assert.deepEqual(snapshot.result, { v: '子代理回答 3' })
  const text = fake.jobLines.join('')
  assert.match(text, /\[provider\] waiting/)
  assert.match(text, /\[provider\] resumed/)
})

test('a deterministic provider failure stops the run with a fix block', async () => {
  process.env.DWF_PROVIDER_RETRY_MS = '1'
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-provider-stop-'))
  const { ctx, tools } = fakeContext(workspace, { providerErrors: ['QUOTA'] })
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    {
      name: '配额停止',
      script: 'phase("问");\nconst a = agent("调研员");\ntry {\n  await a.ask("问一句");\n  return "caught";\n} catch {\n  return "caught";\n}',
    },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'stopped')
  assert.equal(snapshot.stopReason, 'provider')
  assert.equal(snapshot.result, undefined, 'the script must not catch a provider stop')
  assert.match(String(snapshot.error), /QUOTA/)
  assert.match(String(snapshot.error), /修法：/)
})

test('ContextLimit is the one provider failure a script can catch', async () => {
  process.env.DWF_PROVIDER_RETRY_MS = '1'
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-provider-context-'))
  const { ctx, tools } = fakeContext(workspace, { providerErrors: ['CONTEXT_WINDOW_EXCEEDED'] })
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    {
      name: '上下文',
      script: 'phase("问");\nconst a = agent("调研员");\ntry {\n  await a.ask("问一句");\n  return "missed";\n} catch (error) {\n  return String((error as { name?: string }).name);\n}',
    },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed', snapshot.error)
  assert.equal(snapshot.result, 'ContextLimit')
})

test('a long provider retry raises exactly one stall notice', async () => {
  process.env.DWF_PROVIDER_RETRY_MS = '80'
  process.env.DWF_PROVIDER_STALL_MS = '10'
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-provider-stall-'))
  const { ctx, tools } = fakeContext(workspace, { providerErrors: ['RATE_LIMIT', 'RATE_LIMIT', 'RATE_LIMIT'] })
  const { agent, messages } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { name: '等待', script: 'phase("问");\nconst a = agent("调研员");\nreturn { v: await a.ask("问一句") };' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const snapshot = await waitFor(tools, runId, exec)
  assert.equal(snapshot.status, 'completed', snapshot.error)
  const texts = messages.map((message) => (message && message.content ? message.content.map((block) => block.text).join('\n') : String(message)))
  const stalls = texts.filter((text) => text.indexOf('20 分钟') !== -1)
  assert.equal(stalls.length, 1, `expected one stall notice, saw ${stalls.length}: ${JSON.stringify(texts)}`)
  assert.match(stalls[0], /无需你采取任何行动/)
  delete process.env.DWF_PROVIDER_STALL_MS
  delete process.env.DWF_PROVIDER_RETRY_MS
})

test('a report-shaped return renders in protocol order with primary artifacts first', async () => {
  const { renderNotice } = await import('../dist/harness.js')
  const notice = {
    runId: 'dwfrun-report',
    name: '报告',
    status: 'completed',
    result: {
      conclusion: '有两处一致性问题。',
      findings: [
        { where: 'src/a.ts:42', what: '重复定义', evidence: '读过 src/a.ts:42', status: 'verified', severity: 'high' },
        { where: 'src/b.ts', what: '未复现', evidence: '只跑了静态检查', status: 'unconfirmed', severity: 'low' },
      ],
      verified: ['全量类型检查'],
      notCovered: ['运行时行为'],
    },
    reportedItems: [{ id: 'x' }],
    presets: [],
    artifacts: [
      { id: 'notes', kind: 'markdown', version: 1, primary: false, bytes: 10 },
      { id: 'report', kind: 'markdown', version: 2, primary: true, bytes: 20 },
    ],
    scriptPath: '.dsh-workflows/drafts/x.dwf.ts',
    finishedAt: '2026-01-01T00:00:00.000Z',
  }
  const text = renderNotice(notice)
  const order = ['结论：', '发现（2 条）：', '核实了什么：', '没覆盖什么：']
  let cursor = -1
  for (const title of order) {
    const at = text.indexOf(title)
    assert.ok(at > cursor, `section ${title} out of order`)
    cursor = at
  }
  assert.match(text, /1\. \[high\] \[verified\] src\/a\.ts:42 — 重复定义/)
  assert.match(text, /证据：读过 src\/a\.ts:42/)
  assert.match(text, /2\. \[low\] \[unconfirmed\] src\/b\.ts/)
  const primaryAt = text.indexOf('- report')
  const notesAt = text.indexOf('- notes')
  assert.ok(primaryAt >= 0 && notesAt > primaryAt, 'the primary artifact must lead the block')
  assert.match(text, /artifacts（primary 置顶）：/)
})

test('a non-report return keeps the raw JSON fallback', async () => {
  const { renderNotice } = await import('../dist/harness.js')
  const text = renderNotice({
    runId: 'dwfrun-raw',
    name: '裸返回',
    status: 'completed',
    result: { answer: 42 },
    reportedItems: [],
    presets: [],
    artifacts: [],
    scriptPath: 'x.dwf.ts',
    finishedAt: '2026-01-01T00:00:00.000Z',
  })
  assert.match(text, /return：/)
  assert.match(text, /"answer": 42/)
  assert.ok(text.indexOf('结论：') === -1)
})

test('another session cannot amend or fill a running run', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-cross-running-'))
  const fake = fakeContext(workspace, { holdAsk: true })
  const { ctx, tools } = fake
  const owner = makeAgent()
  const exec = { agent: owner.agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { name: '长跑', script: 'phase("问");\nconst a = agent("甲");\nreturn { v: await a.ask("问一句") };' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]

  const other = makeAgent()
  other.agent.id = 'agent-other'
  other.agent.session = { id: 'session-other' }
  const otherExec = { agent: other.agent, signal: new AbortController().signal }
  await loadContract(tools, otherExec)

  await assert.rejects(
    () => tools.get('amend_workflow').execute({ run_id: runId, script: 'phase("改");\nreturn 1;' }, otherExec),
    /FR-330/,
  )
  await assert.rejects(
    () => tools.get('fill_workflow_hole').execute({ run_id: runId, hole_id: 'hole#x', script: 'return 1;' }, otherExec),
    /FR-330/,
  )
  fake.releaseAll()
  await waitFor(tools, runId, exec)
})

test('a stopped run from another session needs confirmation before amend or resume', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-cross-stopped-'))
  const fake = fakeContext(workspace, { holdAsk: true, answers: ['取消', '批准运行'] })
  const { ctx, tools } = fake
  const owner = makeAgent()
  owner.agent.id = 'agent-owner'
  owner.agent.session = { id: 'session-owner' }
  const exec = { agent: owner.agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { name: '停下', script: 'phase("问");\nconst a = agent("甲");\nreturn { v: await a.ask("问一句") };' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  await tools.get('stop_workflow_run').execute({ run_id: runId, reason: 'user' }, exec)
  const stopped = await waitFor(tools, runId, exec)
  assert.equal(stopped.status, 'stopped')

  const other = makeAgent()
  other.agent.id = 'agent-other'
  other.agent.session = { id: 'session-other' }
  const otherExec = { agent: other.agent, signal: new AbortController().signal }
  await loadContract(tools, otherExec)

  // First answer is 取消: nothing is amended.
  const cancelled = await tools.get('amend_workflow').execute({ run_id: runId, script: 'phase("改");\nreturn 1;' }, otherExec)
  assert.equal(cancelled.ok, false)
  assert.match(cancelled.text, /已取消/)

  // Second answer is 批准运行: the resume goes through.
  const resumed = await tools.get('resume_workflow_run').execute({ run_id: runId }, otherExec)
  assert.equal(resumed.ok, true, resumed.text)
  fake.releaseAll()
  const snapshot = await waitFor(tools, runId, otherExec)
  assert.ok(['completed', 'stopped', 'running'].includes(snapshot.status))
})

test('a run the user stopped needs confirmation even from its own session', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-user-stopped-'))
  const fake = fakeContext(workspace, { holdAsk: true, answers: ['取消'] })
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    { name: '手动停', script: 'phase("问");\nconst a = agent("甲");\nreturn { v: await a.ask("问一句") };' },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  await tools.get('stop_workflow_run').execute({ run_id: runId, reason: 'user' }, exec)
  await waitFor(tools, runId, exec)

  const cancelled = await tools.get('amend_workflow').execute({ run_id: runId, script: 'phase("改");\nreturn 1;' }, exec)
  assert.equal(cancelled.ok, false)
  assert.match(cancelled.text, /已取消/)
  fake.releaseAll()
})

test('running a saved workflow does not need the authoring contract', async () => {
  process.env.DSH_WORKFLOW_HOME = mkdtempSync(join(tmpdir(), 'dwf-home-gate-'))
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-gate-saved-'))
  const { ctx, tools } = fakeContext(workspace)
  const author = makeAgent()
  const authorExec = { agent: author.agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, authorExec)
  const saved = await tools.get('save_workflow').execute(
    {
      name: 'plain',
      description: '不需要合约也能跑。',
      scope: 'project',
      script: 'phase("问");\nreturn { ok: true };',
    },
    authorExec,
  )
  assert.equal(saved.ok, true, saved.text)

  // A fresh agent that never loaded the contract may still run it by name.
  const runner = makeAgent()
  runner.agent.id = 'agent-fresh'
  runner.agent.session = { id: 'session-fresh' }
  const runExec = { agent: runner.agent, signal: new AbortController().signal }
  const prepared = await tools.get('create_workflow').execute({ saved: { name: 'plain' } }, runExec)
  assert.equal(prepared.ok, true, prepared.text)
  const payload = JSON.parse(prepared.data)
  assert.equal(payload.runName, 'plain')

  // Inline authoring still needs the contract for the same fresh agent.
  await assert.rejects(
    () => tools.get('create_workflow').execute({ script: 'phase("问");\nreturn 1;' }, runExec),
    /作者合约未加载/,
  )
})

test('resubmitting the same hole body is refused as fill_unchanged', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-fill-unchanged-'))
  const fake = fakeContext(workspace)
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const prepared = await tools.get('create_workflow').execute(
    {
      name: '补洞不变',
      script: 'interface Plan { steps: string[] }\nphase("盘点");\nconst survey = 1;\nconst plan = await hole<Plan>("决定步骤", `盘点：${survey}`);\nreturn plan;',
    },
    exec,
  )
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  let pending
  for (let attempt = 0; attempt < 60; attempt++) {
    const snapshot = await tools.get('get_workflow_run').execute({ run_id: runId }, exec)
    const data = JSON.parse(snapshot.data)
    if (Array.isArray(data.pendingHoles) && data.pendingHoles.length > 0) {
      pending = data.pendingHoles[0]
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(pending !== undefined, 'the run must wait on a hole')
  const holeId = pending.holeId

  // A body that fails to compile stays waiting; the same bytes again is refused.
  const bad = await tools.get('fill_workflow_hole').execute({ run_id: runId, hole_id: holeId, script: 'const broken: number = "x";' }, exec)
  assert.equal(bad.ok, false)
  assert.match(bad.text, /补洞体编译失败/)
  const again = await tools.get('fill_workflow_hole').execute({ run_id: runId, hole_id: holeId, script: 'const broken: number = "x";' }, exec)
  assert.equal(again.ok, false)
  assert.match(again.text, /fill_unchanged/)
  await tools.get('stop_workflow_run').execute({ run_id: runId, reason: 'user' }, exec)
  await waitFor(tools, runId, exec)
})

test('a changed ask invalidates every ask after it, even with identical text', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-downstream-'))
  const { ctx, tools, activated } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const seed = `
const PASS = 96;
phase("检查");
const reviewer = agent("评审员");
const first = await reviewer.ask(\`阈值 \${PASS}：检查 A\`);
const second = await reviewer.ask("汇报结论");
return { first, second };
`
  const prepared = await tools.get('create_workflow').execute({ script: seed, name: '下游失效' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const oldRunId = /run id：(\S+)/.exec(approved.text)?.[1]
  const before = await waitFor(tools, oldRunId, exec)
  assert.equal(before.status, 'completed')
  assert.equal(activated.length, 2)

  const revised = seed.replace('const PASS = 96;', 'const PASS = 94;')
  const amended = await tools.get('amend_workflow').execute({ run_id: oldRunId, script: revised }, exec)
  assert.equal(amended.ok, true, amended.text)
  const newRunId = /新 run id：(\S+?)(（|\n)/.exec(amended.text)?.[1]
  const successor = await waitFor(tools, newRunId, exec)
  assert.equal(successor.status, 'completed', successor.error)
  // The first ask changed, so the second must run live too: four activations.
  assert.equal(activated.length, 4, 'the downstream ask must not replay after a changed ask')
  assert.notEqual(successor.result.first, before.result.first)
  assert.notEqual(successor.result.second, before.result.second)
})

test('an amend that leaves every ask unchanged replays them all from cache', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-cache-hit-'))
  const { ctx, tools, activated } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const seed = `
const UNUSED = 1;
phase("检查");
const reviewer = agent("评审员");
const first = await reviewer.ask("问题一");
const second = await reviewer.ask("问题二");
return { first, second };
`
  const prepared = await tools.get('create_workflow').execute({ script: seed, name: '全命中' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const oldRunId = /run id：(\S+)/.exec(approved.text)?.[1]
  const before = await waitFor(tools, oldRunId, exec)
  assert.equal(before.status, 'completed')
  assert.equal(activated.length, 2)

  const amended = await tools.get('amend_workflow').execute({ run_id: oldRunId, script: seed.replace('UNUSED = 1', 'UNUSED = 2') }, exec)
  assert.equal(amended.ok, true, amended.text)
  const newRunId = /新 run id：(\S+?)(（|\n)/.exec(amended.text)?.[1]
  const successor = await waitFor(tools, newRunId, exec)
  assert.equal(successor.status, 'completed', successor.error)
  assert.equal(activated.length, 2, 'both asks must replay from the imported cache')
  assert.deepEqual(successor.result, before.result)
})

test('a fill body that reads a binding declared after the hole is refused (9012)', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-hole-9012-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const script = `
interface Plan { steps: string[] }
phase("盘点");
const survey = 1;
const plan = await hole<Plan>("决定步骤", \`盘点：\${survey}\`);
function laterFn() { return "late"; }
return plan;
`
  const prepared = await tools.get('create_workflow').execute({ script, name: '读后声明' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const holeId = await waitForHole(tools, runId, exec)

  const bad = await tools.get('fill_workflow_hole').execute(
    { run_id: runId, hole_id: holeId.holeId, script: 'return { steps: [laterFn()] };' },
    exec,
  )
  assert.equal(bad.ok, false)
  assert.match(bad.text, /9012/)
  assert.match(bad.text, /未拼接任何内容/)
  const snapshot = JSON.parse((await tools.get('get_workflow_run').execute({ run_id: runId }, exec)).data)
  assert.equal(snapshot.pendingHoles.length, 1, 'the hole must still be waiting')
  await tools.get('stop_workflow_run').execute({ run_id: runId, reason: 'user' }, exec)
  await waitFor(tools, runId, exec)
})

test('a fill body that introduces a new model is refused (9011)', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-hole-9011-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const script = `
interface Plan { steps: string[] }
phase("盘点");
const survey = 1;
const plan = await hole<Plan>("决定步骤", \`盘点：\${survey}\`);
return plan;
`
  const prepared = await tools.get('create_workflow').execute({ script, name: '新模型' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const runId = /run id：(\S+)/.exec(approved.text)?.[1]
  const holeId = await waitForHole(tools, runId, exec)

  const bad = await tools.get('fill_workflow_hole').execute(
    { run_id: runId, hole_id: holeId.holeId, script: 'model("other/model");\nreturn { steps: [] };' },
    exec,
  )
  assert.equal(bad.ok, false)
  assert.match(bad.text, /9011/)
  assert.match(bad.text, /amend_workflow/)
  await tools.get('stop_workflow_run').execute({ run_id: runId, reason: 'user' }, exec)
  await waitFor(tools, runId, exec)
})

test('amending an errored run fixes it under a new run id and supersedes the failure', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-errored-'))
  const { ctx, tools } = fakeContext(workspace)
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const broken = `
phase("坏掉");
const items: number[] = [];
const x = items[5].toFixed(2);
return { x };
`
  const prepared = await tools.get('create_workflow').execute({ script: broken, name: '坏 run' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const oldRunId = /run id：(\S+)/.exec(approved.text)?.[1]
  const failed = await waitFor(tools, oldRunId, exec)
  assert.equal(failed.status, 'errored')

  // Editing the draft file and amending with the same path is the documented repair.
  const draftPath = failed.scriptPath
  const fixed = `
phase("修好");
const x = "1.00";
return { x };
`
  const { writeFile } = await import('node:fs/promises')
  await writeFile(join(workspace, draftPath), fixed, 'utf8')
  const amended = await tools.get('amend_workflow').execute({ run_id: oldRunId, path: draftPath }, exec)
  assert.equal(amended.ok, true, amended.text)
  assert.match(amended.text, /已修订并重启/)
  const newRunId = /新 run id：(\S+?)(（|\n)/.exec(amended.text)?.[1]
  const successor = await waitFor(tools, newRunId, exec)
  assert.equal(successor.status, 'completed', successor.error)
  assert.deepEqual(successor.result, { x: '1.00' })
  const predecessor = await waitFor(tools, oldRunId, exec, () => true)
  assert.equal(predecessor.status, 'superseded')
})

test('amending a running run stops and supersedes it in one call', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-amend-running-'))
  const fake = fakeContext(workspace, { holdAsk: true })
  const { ctx, tools } = fake
  const { agent } = makeAgent()
  const exec = { agent, signal: new AbortController().signal }
  apply(ctx, CONFIG)
  await loadContract(tools, exec)

  const seed = `
phase("问");
const a = agent("甲");
return { v: await a.ask("问题") };
`
  const prepared = await tools.get('create_workflow').execute({ script: seed, name: '运行中修订' }, exec)
  const payload = JSON.parse(prepared.data)
  const approved = await tools.get('confirm_workflow').execute({ confirmation_id: payload.confirmationId, approve: true }, exec)
  const oldRunId = /run id：(\S+)/.exec(approved.text)?.[1]
  const running = await waitFor(tools, oldRunId, exec, (snapshot) => snapshot.status === 'running')
  assert.equal(running.status, 'running')

  const amended = await tools.get('amend_workflow').execute({ run_id: oldRunId, script: 'phase("直接");\nreturn { v: "fast" };' }, exec)
  assert.equal(amended.ok, true, amended.text)
  const newRunId = /新 run id：(\S+?)(（|\n)/.exec(amended.text)?.[1]
  const successor = await waitFor(tools, newRunId, exec)
  assert.equal(successor.status, 'completed', successor.error)
  assert.deepEqual(successor.result, { v: 'fast' })
  const predecessor = await waitFor(tools, oldRunId, exec, () => true)
  assert.equal(predecessor.status, 'superseded')
  fake.releaseAll()
})
