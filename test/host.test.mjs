import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../dist/index.js'

/** Build a fake Cordis context that records registrations. */
function fakeContext(workspace) {
  const tools = new Map()
  const commands = []
  const activated = []
  const ctx = {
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
    subagents: {
      async startActivation(spec) {
        activated.push(spec)
        return {
          childId: `child-${activated.length}`,
          name: 'child',
          result: Promise.resolve({ output: [{ type: 'text', text: `子代理回答 ${activated.length}` }], stopReason: 'completed' }),
          dispose: async () => undefined,
        }
      },
    },
    workingDirectory: {
      async ensure() {
        return workspace
      },
    },
    get() {
      return undefined
    },
    effect(callback) {
      callback()
    },
  }
  return { ctx, tools, commands, activated }
}

const CONFIG = {
  enabled: true,
  commandName: 'workflow',
  confirmation: 'chat',
  maxConcurrency: 2,
  subagentModel: '',
  notifyOnSettle: false,
  authoringGate: true,
  draftRetentionDays: 14,
}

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

test('settings toggle disables the whole surface', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'dwf-host-off-'))
  const { ctx, tools, commands } = fakeContext(workspace)
  apply(ctx, { ...CONFIG, enabled: false })
  assert.equal(tools.size, 0)
  assert.equal(commands.length, 0)
})
