import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { compileScript } from '../dist/engine/compiler.js'
import { Journal } from '../dist/engine/journal.js'
import { executeScript } from '../dist/engine/runtime.js'
import { snapshotFromDisk } from '../dist/engine/store.js'
import { buildConfirmationCard, confirmationDetail, confirmationMarkdown, parseConfirmationDetail } from '../dist/engine/confirmation.js'

const workspace = mkdtempSync(join(tmpdir(), 'dwf-test-'))
mkdirSync(join(workspace, '.dsh-workflows'), { recursive: true })

function compile(source, file = 'draft.dwf.ts') {
  return compileScript(source, { file })
}

function runtimeInput(compiled, overrides = {}) {
  const journal = overrides.journal ?? new Journal(join(workspace, `.dsh-workflows/journal-${Math.random().toString(16).slice(2)}.jsonl`))
  const events = []
  return {
    events,
    input: {
      runId: 'dwfrun-test',
      workspace,
      scriptPath: 'draft.dwf.ts',
      source: compiled.ok ? compiled.js : '',
      schemas: compiled.ok ? compiled.schemas : {},
      manifest: compiled.manifest,
      journal,
      signal: new AbortController().signal,
      args: {},
      maxConcurrency: 2,
      onHoleWait: () => {},
      host: overrides.host ?? {
        ask: async ({ instructions }) => ({ text: `echo:${instructions}` }),
        publishArtifact: async ({ id }) => ({ id, version: 1, bytes: 3 }),
        emit: (event) => events.push(event),
      },
      ...(overrides.extra ?? {}),
    },
  }
}

test('compiles a facade-valid script and extracts the confirmation manifest', () => {
  const result = compile(`
interface Verdict {
  /** How much it matters. */
  severity: "low" | "high"
  reason: string
}
phase("调研");
const a = agent("调研员·A");
const v = await a.ask<Verdict>("判断 A");
phase("汇总");
const r = await world.run("echo", ["hi"]);
report({ a: v.severity }, "board1");
artifact.board("board1", { key: "a", status: "a", columns: ["low", "high"] });
return { exitCode: r.exitCode };
`)
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics ?? []))
  assert.deepEqual(
    result.manifest.phases.map((p) => p.name),
    ['调研', '汇总'],
  )
  assert.deepEqual(result.manifest.commands, ['echo'])
  assert.deepEqual(result.manifest.agents, ['调研员·A'])
  assert.deepEqual(
    result.manifest.artifacts.map((a) => `${a.id}:${a.kind}:${a.primary}`),
    ['board1:board:false'],
  )
  assert.equal(Object.keys(result.schemas).length, 1)
  assert.match(JSON.stringify(Object.values(result.schemas)[0]), /severity/)
})

test('reports diagnostics with user-facing line numbers and the draft file', () => {
  const result = compile(`const cmd = "npm";
const r = await world.run(cmd, ["test"]);
`)
  assert.equal(result.ok, false)
  assert.ok(result.diagnostics.length > 0)
  assert.equal(result.diagnostics[0].file, 'draft.dwf.ts')
  assert.equal(result.diagnostics[0].line, 2)
  assert.match(result.diagnostics.map((d) => d.message).join('\n'), /命令名必须是编译期字符串字面量/)
})

test('rejects non-deterministic primitives and forbidden globals', () => {
  const result = compile(`const t = Date.now();
const p = process.cwd();
const r = Math.random();
return { t, p, r };
`)
  assert.equal(result.ok, false)
  const codes = new Set(result.diagnostics.map((d) => d.code))
  assert.ok(codes.has('9002'))
  assert.ok(codes.has('9003'))
})

test('runtime runs facade calls, records the journal and returns the value', async () => {
  const compiled = compile(`
phase("跑一条命令");
log("开始");
const res = await world.run("node", ["-e", "console.log('hello')"]);
report({ code: res.exitCode });
const who = agent("回答者");
const answer = await who.ask("说点什么");
return { code: res.exitCode, answer };
`)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics ?? []))
  const { input, events } = runtimeInput(compiled)
  const outcome = await executeScript(input)
  assert.equal(outcome.error, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(outcome.result)), { code: 0, answer: 'echo:说点什么' })
  assert.ok(events.some((e) => e.type === 'phase' && e.name === '跑一条命令'))
  assert.ok(events.some((e) => e.type === 'log' && e.line === '开始'))
  assert.ok(events.some((e) => e.type === 'report'))
})

test('replay answers a second execution from the journal without calling the host again', async () => {
  const compiled = compile(`
phase("问一次");
const a = agent("评审员");
const first = await a.ask("同一个问题");
const r = await world.run("node", ["-e", "console.log('x')"]);
return { first, code: r.exitCode };
`)
  assert.equal(compiled.ok, true)
  const journalPath = join(workspace, '.dsh-workflows', 'replay.jsonl')
  const first = runtimeInput(compiled, { journal: new Journal(journalPath) })
  const firstOutcome = await executeScript(first.input)
  assert.equal(firstOutcome.error, undefined)

  let asks = 0
  const second = runtimeInput(compiled, {
    journal: new Journal(journalPath),
    host: {
      ask: async () => {
        asks++
        return { text: 'should not be called' }
      },
      publishArtifact: async ({ id }) => ({ id, version: 1, bytes: 0 }),
      emit: () => {},
    },
  })
  second.input.journal.resetConsumption()
  const secondOutcome = await executeScript(second.input)
  assert.equal(asks, 0, 'replayed ask must not reach the host')
  assert.deepEqual(JSON.parse(JSON.stringify(secondOutcome.result)), JSON.parse(JSON.stringify(firstOutcome.result)))
})

test('a run stops at an unfilled hole and reports the site', async () => {
  const compiled = compile(`
interface Plan { steps: string[] }
phase("先看看");
const a = agent("侦察员");
const survey = await a.ask("列出目录");
const plan = await hole<Plan>("决定步骤", \`盘点：\${survey}\`);
return plan;
`)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics ?? []))
  assert.equal(compiled.manifest.holes.length, 1)
  assert.equal(compiled.manifest.holes[0].type, 'Plan')

  const controller = new AbortController()
  const waits = []
  const { input } = runtimeInput(compiled, {
    extra: {
      signal: controller.signal,
      onHoleWait: (hole) => {
        waits.push(hole)
        controller.abort()
      },
    },
  })
  const outcome = await executeScript(input)
  assert.equal(waits.length, 1)
  assert.equal(waits[0].name, '决定步骤')
  assert.equal(waits[0].type, 'Plan')
  assert.match(waits[0].prompt, /盘点：echo:列出目录/)
  assert.ok(outcome.holeWait !== undefined || outcome.stopped === true)
})

test('splices a hole body into the effective script', async () => {
  const { spliceHoleSource } = await import('../dist/engine/service.js')
  const source = `interface Plan { steps: string[] }\nconst survey = 1;\nconst plan = await hole<Plan>("决定步骤", \`盘点：\${survey}\`);\nreturn plan;`
  const spliced = spliceHoleSource(source, '决定步骤', 'return { steps: [] };')
  assert.ok(spliced.includes('async () => {'))
  assert.ok(spliced.includes('return { steps: [] };'))
  assert.ok(spliced.includes('`盘点：${survey}`'))
  // The grown script still compiles.
  const grown = compile(spliced)
  assert.equal(grown.ok, true, JSON.stringify(grown.diagnostics ?? []))
})

test('rejects duplicate literal subagent names and alias calls', () => {
  const result = compile(`
const items = ["a", "b"];
items.map((i) => agent("judge").ask("x" + i));
items.map((i) => agent("judge").ask("y" + i));
const f = future;
await f(async () => 1);
return items.length;
`)
  assert.equal(result.ok, false)
  const messages = result.diagnostics.map((d) => `${d.code}:${d.message}`).join('\n')
  assert.match(messages, /9001/)
  assert.match(messages, /9007/)
})

test('artifact content publish copies bytes through the host adapter', async () => {
  const compiled = compile(`
phase("发布");
artifact.markdown("report", "# hi", { title: "报告", primary: true });
return { ok: true };
`)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics ?? []))
  const published = []
  const { input, events } = runtimeInput(compiled)
  input.host.publishArtifact = async ({ id, kind, content }) => {
    published.push({ id, kind, content })
    return { id, version: 1, bytes: Buffer.byteLength(String(content)) }
  }
  const outcome = await executeScript(input)
  assert.equal(outcome.error, undefined)
  assert.equal(published.length, 1)
  assert.equal(published[0].content, '# hi')
  assert.ok(events.some((e) => e.type === 'artifact' && e.summary.primary === true))
})

test('style: banned declare/import/export produce diagnostics', () => {
  const result = compile(`import fs from "node:fs";
declare const x: number;
export const y = 1;
return { x, y };
`)
  assert.equal(result.ok, false)
  const codes = new Set(result.diagnostics.map((d) => d.code))
  assert.ok(codes.has('9009'))
  assert.ok(codes.has('9010'))
})

test('primary is detected on the content-artifact options argument', () => {
  const result = compile(`
phase("声明");
artifact.board("board1", { key: "id", status: "status", columns: ["a"] });
artifact.markdown("report", "# 报告", { title: "报告", primary: true });
return { ok: true };
`)
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics ?? []))
  assert.deepEqual(
    result.manifest.artifacts.map((a) => `${a.id}:${a.primary}`),
    ['board1:false', 'report:true'],
  )
})

test('phase edges come from data flow, not source order', () => {
  const source = `
interface Answer { verdict: string }
phase("取数");
const a = agent("甲");
const ans = await a.ask<Answer>("问一句");
phase("独立");
const b = agent("乙");
await b.ask("另一句");
phase("汇总");
log(ans.verdict);
return { v: ans.verdict };
`
  const compiled = compile(source)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics))
  assert.deepEqual(Array.from(compiled.manifest.phases.map((phase) => phase.name)), ['取数', '独立', '汇总'])
  assert.deepEqual(compiled.manifest.edges, [{ from: '取数', to: '汇总' }])
})

test('the manifest attributes responsible agents to phases', () => {
  const source = `
const shared = agent("共用");
phase("取数");
const a = agent("甲");
const ans = await a.ask("问一句");
await shared.ask("共用先问一句");
phase("独立");
const b = agent("乙");
await b.ask("另一句");
phase("汇总");
await shared.ask("汇总");
return { v: ans };
`
  const compiled = compile(source)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics))
  const agentsOf = Object.fromEntries(compiled.manifest.phases.map((phase) => [phase.name, phase.agents]))
  assert.deepEqual(agentsOf['取数'], ['甲', '共用'])
  assert.deepEqual(agentsOf['独立'], ['乙'])
  assert.deepEqual(agentsOf['汇总'], ['共用'])
})

test('independent phases without data flow fall back to source order', () => {
  const source = `
phase("甲段");
const a = agent("甲");
await a.ask("问一句");
phase("乙段");
const b = agent("乙");
await b.ask("问一句");
return { done: true };
`
  const compiled = compile(source)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics))
  assert.deepEqual(compiled.manifest.edges, [{ from: '甲段', to: '乙段' }])
})

test('an artifact id keeps 16 versions and refuses the 17th catchably', async () => {
  const source = `
phase("发布");
const created: string[] = [];
for (let i = 0; i < 17; i++) {
  try {
    const ref = await artifact.markdown("report", "v" + String(i));
    created.push(String(ref.version));
  } catch (error) {
    created.push(String((error as { message?: string }).message).includes("16") ? "capped" : "other");
  }
}
return { created };
`
  const compiled = compile(source)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics ?? []))
  const events = []
  const journal = new Journal(join(workspace, `.dsh-workflows/versions-${Math.random().toString(16).slice(2)}.jsonl`))
  const outcome = await executeScript({
    runId: 'dwfrun-versions',
    workspace,
    scriptPath: 'draft.dwf.ts',
    source: compiled.js,
    schemas: compiled.schemas,
    manifest: compiled.manifest,
    journal,
    signal: new AbortController().signal,
    args: {},
    fetchCache: {},
    host: {
      ask: async () => ({ text: 'x' }),
      emit: (event) => events.push(event),
      notify: () => undefined,
      readWorld: async () => undefined,
      worldRun: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
      publishArtifact: async ({ id, kind, content, path }) => {
        const previous = journal.all(['artifact/publish']).filter((entry) => entry.data !== null && entry.data.id === id).length
        const version = previous + 1
        if (version > 16) throw new Error(`artifact「${id}」已有 16 个版本；同一 id 最多 16 版，换一个 id 或复用最新版`)
        return { id, version, bytes: String(content ?? path ?? '').length, artifactPath: `.dsh-workflows/runs/dwfrun-versions/artifacts/${id}/v${version}/content.md` }
      },
    },
  })
  assert.equal(outcome.error, undefined, outcome.error)
  const created = outcome.result.created
  assert.equal(created.length, 17)
  assert.equal(created[15], '16')
  assert.equal(created[16], 'capped')
})

test('the artifact store refuses a 17th version and keeps the old ones', async () => {
  const { RunFiles, ARTIFACT_VERSION_CAP } = await import('../dist/engine/store.js')
  const files = new RunFiles(workspace, 'dwfrun-store-cap')
  for (let version = 1; version <= ARTIFACT_VERSION_CAP; version++) {
    const written = await files.publishMarkdown('report', version, `v${version}`)
    assert.equal(written.artifactPath.endsWith(`/v${version}/content.md`), true)
  }
  await assert.rejects(() => files.publishMarkdown('report', ARTIFACT_VERSION_CAP + 1, 'x'), /16 个版本/)
})

test('phase descriptions, parallel hints and command/artifact sites feed the confirmation card', () => {
  const result = compile(`
phase("并行审查", "独立审查代码质量与发布流程");
const code = agent("发布审查·代码");
const flow = agent("发布审查·流程");
await Promise.all([code.ask("审查代码"), flow.ask("审查发布流程")]);
phase("发布门控", "检查工作区、分支、版本、构建及测试");
const gate = await world.run("git", ["status", "--porcelain"]);
phase("合并主干并打标", "合并 main、创建 tag 并推送远程仓库");
await world.run("git", ["merge", "main"]);
await world.run("git", ["push", "origin", "main"]);
artifact.markdown("release-report", "# 报告", { title: "报告", primary: true });
return { gate: gate.exitCode };
`)
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics ?? []))
  const phases = result.manifest.phases
  assert.deepEqual(phases.map((phase) => phase.description), [
    '独立审查代码质量与发布流程',
    '检查工作区、分支、版本、构建及测试',
    '合并 main、创建 tag 并推送远程仓库',
  ])
  assert.equal(phases[0].parallel, true)
  assert.equal(phases[0].agents.length, 2)
  assert.deepEqual(result.manifest.commandSites.map((site) => [site.cmd, site.args[0], site.phase]), [
    ['git', 'status', '发布门控'],
    ['git', 'merge', '合并主干并打标'],
    ['git', 'push', '合并主干并打标'],
  ])
  assert.equal(result.manifest.artifactSites[0].phase, '合并主干并打标')

  const card = buildConfirmationCard({
    confirmationId: 'dwfcfm-test',
    status: 'awaiting_confirmation',
    runName: '发布 v0.2.0',
    purpose: '审查并发布版本',
    source: 'path',
    draftPath: 'workflows/release.dwf.ts',
    script: 'script',
    manifest: result.manifest,
    maxConcurrency: 3,
    expiresAt: '2026-12-05T03:00:00.000Z',
  })
  assert.equal(card.phases[0].parallel, true)
  assert.equal(card.phases[1].commands[0].name, 'git')
  assert.deepEqual(card.phases[1].dependsOn, [])
  assert.deepEqual(card.phases[2].dependsOn, ['发布门控'])
  assert.equal(card.phases[2].artifacts[0].id, 'release-report')
  assert.equal(card.impact.level, 'high')
  assert.ok(card.impact.risks.some((risk) => risk.includes('无法自动回滚')))
  assert.ok(card.impact.changes.some((chip) => chip.tone === 'remote'))

  const detail = confirmationDetail(card)
  assert.match(detail, /\[dwfconfirmation\]: dwf-confirmation:v1:/)
  assert.ok(!detail.includes('<!-- dwf-confirmation'), 'the machine marker must not be a visible HTML comment')
  assert.match(detail, /## 任务概览/)
  assert.match(detail, /## 执行影响与权限/)
  assert.match(detail, /## 执行计划/)
  assert.match(detail, /## 执行详情/)
  assert.match(detail, /## 脚本/)
  assert.match(detail, /本次运行将修改本地与远程状态/)
  const parsed = parseConfirmationDetail(detail)
  assert.ok(parsed !== undefined)
  assert.equal(parsed.task.name, '发布 v0.2.0')
  assert.equal(parsed.phases[1].name, '发布门控')
  assert.equal(parseConfirmationDetail(confirmationMarkdown(card)), undefined)

  // Confirmations persisted before the marker moved are still readable.
  const legacy = `${confirmationMarkdown(card)}\n\n<!-- dwf-confirmation:v1:${Buffer.from(JSON.stringify(card), 'utf8').toString('base64')} -->`
  assert.equal(parseConfirmationDetail(legacy).task.name, '发布 v0.2.0')
})

test('a phase description must be a compile-time string literal', () => {
  const result = compile('const description = "从变量来";\nphase("阶段", description);\nreturn 1;')
  assert.equal(result.ok, false)
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.code === '9004' && /说明/.test(diagnostic.message)))
})
