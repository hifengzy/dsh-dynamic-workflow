# dsh-dynamic-workflow · Dynamic Workflows for DeepSeek Harness

[![npm version](https://img.shields.io/npm/v/dsh-dynamic-workflow.svg)](https://www.npmjs.com/package/dsh-dynamic-workflow)
[![npm downloads](https://img.shields.io/npm/dm/dsh-dynamic-workflow.svg)](https://www.npmjs.com/package/dsh-dynamic-workflow)
[![license](https://img.shields.io/npm/l/dsh-dynamic-workflow.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.2-4c7dff.svg)](https://deepseek.com)
[![engine](https://img.shields.io/badge/engine-node%3Avm%20sandbox-2e9e5b.svg)](docs/decisions-mvp.md)
[![tests](https://img.shields.io/badge/tests-85%20passing-2e9e5b.svg)](docs/acceptance.md)

**English** · [中文](README.zh.md)

A DeepSeek Harness bundle that compiles a deterministic TypeScript orchestration
script and runs it over real subagent sessions: compile diagnostics, a
confirmation gate (phase graph + `world.run` command set + full script),
background execution with a completion notice, a replay journal, and typed holes
you fill while the run keeps going.

```
/workflow 调研这三个 CLI 的取舍，用命令核实版本，最后给我一份对比报告
```

In the Web client the `/` menu shows the same native face as DSH's built-in
commands: a workflow glyph, the Chinese title **工作流**, the English alias
`workflow`, and a short right-aligned summary. On hosts without the Web client
the same `/workflow` command remains registered on the Host.

## What it looks like

|  |  |
|:---:|:---:|
| [![The workflow command in the slash menu](assets/screenshots/slash-command.png)](assets/screenshots/slash-command.png) | [![The workflow confirmation card](assets/screenshots/workflow-confirmation.png)](assets/screenshots/workflow-confirmation.png) |
| **Slash command** — 工作流 · workflow in the / menu | **Confirmation gate** — phases, commands, and artifacts |
| [![The live workflow run panel](assets/screenshots/run-panel.png)](assets/screenshots/run-panel.png) | [![The plugin settings card](assets/screenshots/plugin-settings.png)](assets/screenshots/plugin-settings.png) |
| **Live run** — phase timeline and responsible agents | **Settings** — command entry, confirmation mode, concurrency, model, notifications |

---

## Why a workflow engine

An agent that plans its own steps is flexible but not accountable: the plan lives
in the context window, the order changes between runs, and "the tests passed" is
a sentence, not an exit code. Re-running the same job pays for the same reasoning
again, and a crash halfway loses everything.

A workflow moves the **control flow out of the model into a program**. The script
is deterministic TypeScript; model sessions appear only at the leaves. You approve
a graph before anything runs, and every model call and command is recorded so the
run can be replayed, resumed, or revised.

| | Plain chat / prompt chain | Dynamic workflow |
|---|---|---|
| Step order | decided turn by turn in context | fixed by the script, visible before approval |
| "Did the build pass?" | the model may claim it | `world.run` exit code decides the branch |
| Fan-out over 20 items | sequential turns, context grows | concurrent subagents, one named phase |
| Re-run after a fix | pays for everything again | unchanged asks replay from the journal (zero tokens) |
| Crash / stop halfway | start over | `resume` replays settled work, continues |
| Cost & time | discovered as you go | phase graph + command set shown up front |
| Audit | chat log | journal + artifact versions + report protocol |

What you get in practice: **repeatable multi-step work with deterministic gates,
parallel leaves, human approval, and a receipt**.

## What you gain, concretely

- **A plan you approve, not a plan you discover.** The confirmation card is organized
  as task overview, impact & permissions, execution plan, and execution details. Phase
  descriptions, responsible agents, dependencies, commands, and artifacts are visible at
  a glance; the full script is one click away. Nothing runs before you say yes, and
  **Request changes** returns feedback to the agent without creating a run.
- **Deterministic verification.** Commands are whitelisted by being compile-time
  string literals; exit codes are values the script branches on, so a model can
  no longer talk its way past a failing test.
- **Cheap iteration.** `amend_workflow` stops the predecessor, imports its settled
  asks as a cache, and starts a new run id: edit one prompt, pay for one prompt.
  `eval_workflow_snippet` runs a snippet in the same sandbox without creating a run.
- **Human-in-the-loop without freezing the run.** A stuck subagent escalates a
  question; other branches keep working. A hole in the script pauses one branch
  until you fill it, then the same run continues.
- **A live panel and a real report.** A phase timeline with node states and
  responsible-agent chips, a per-phase detail tab in the right sidebar (reports
  as field grids instead of raw JSON), a log stream, artifacts you can open in the
  preview sidebar, and metrics/table/board/chart dashboards driven by `report()`. The completion notice follows the report
  protocol: conclusion → findings with evidence and severity → what was verified
  → what was not covered, with the primary artifact first.
- **Provider failures handled outside the script.** Transient rate limits retry
  indefinitely; deterministic failures stop the run as `stopped:provider` with a
  fix hint; only a context overflow is catchable by the script.
- **Saved workflows.** Keep a script under `workflows/<name>.dwf.ts` (committed
  with the repo) or `~/.dsh/workflows/` (machine-wide) and run it later by name
  with validated args.

## When it fits

Use it when the **shape of the work is known and repeats**, even if the inputs
change:

- audits and reviews over a list (files, PRs, pages, services) with a shared
  reviewer and a join;
- release / migration gates where commands decide pass or fail;
- multi-source research producing one comparable table;
- long jobs you want to supervise, pause, resume, and hand to a human on demand.

It is a poor fit for one-off creative writing, open-ended exploration where you
cannot name the steps in advance, or tasks whose whole value is a single model
answer — plain chat is cheaper there.

## Three examples

**1. Review a pull request's changed files** — one reviewer per file, shared
verdict, deterministic tests, one report.

```ts
interface Verdict { file: string; issues: string[]; severity: "low" | "high" }

phase("列出改动");
const changed = await files.glob("src/**/*.ts");

phase("逐个评审");
const reviewer = agent("评审员", "只报告真实缺陷，指出证据行号。");
const verdicts = await Promise.all(changed.slice(0, 8).map((file) =>
  reviewer.ask<Verdict>(`评审 ${file}，输出 JSON：{file, issues, severity}`),
));

phase("跑测试");
const tests = await world.run("npm", ["test"], { output: { tail: 40 } });

phase("出报告");
report({ files: verdicts.length, failed: tests.exitCode !== 0 }, "summary");
artifact.table("summary", { columns: [{ field: "file" }, { field: "severity" }] });
return {
  conclusion: tests.exitCode === 0 ? "测试通过，评审发现见下。" : "测试失败，先修再评。",
  findings: verdicts.flatMap((v) => v.issues.map((issue) => ({
    where: v.file, what: issue, evidence: "子代理评审",
    status: "unconfirmed" as const, severity: v.severity,
  }))),
  verified: [`npm test 退出码 ${tests.exitCode}`],
  notCovered: ["未做运行时压测"],
};
```

**2. Release readiness gate** — commands decide, the model explains.

```ts
phase("构建与测试");
const build = await world.run("npm", ["run", "build"], { output: { tail: 40 } });
const tests = await world.run("npm", ["test"], { output: { tail: 40 } });

phase("总结阻塞项");
const analyst = agent("发布分析员");
const summary = await analyst.ask(
  `构建退出码 ${build.exitCode}，测试退出码 ${tests.exitCode}；用两句话总结是否可以发布。`,
);
return { canRelease: build.exitCode === 0 && tests.exitCode === 0, summary };
```

**3. Research three options into one table** — independent researchers, one
adjudicator, a live dashboard.

```ts
interface Finding { option: string; fact: string; source: string }

phase("分别取证");
const researchers = ["A", "B", "C"].map((name) => ({ name, agent: agent(`研究员·${name}`) }));
const facts = await Promise.all(researchers.map(({ name, agent: a }) =>
  a.ask<Finding>(`调研选项 ${name}：给出一个可核实的事实与来源。`),
));

phase("汇总");
const judge = agent("裁决员");
const rows = await judge.ask<Finding[]>(`合并成表格：${JSON.stringify(facts)}`);

phase("发布");
rows.forEach((row) => report(row, "matrix"));
artifact.table("matrix", { key: "option", columns: [{ field: "option" }, { field: "fact" }, { field: "source" }] });
return { conclusion: `已对比 ${rows.length} 个选项。`, findings: [], verified: ["三个独立子代理"], notCovered: ["未做真实基准测试"] };
```

## Install

**From npm** (the package ships `dist/`, `client.js`, `assets/`, `locale/`,
`docs/`):

```sh
# in DeepSeek Harness, via the plugin manager tool:
plugin_manager install_bundle target=dsh-dynamic-workflow
plugin_manager set_plugin      target=include:dynamic-workflow enabled=true
```

Or **from source** (Plugins → Add plugin with this directory, or the same
`install_bundle` with the absolute path). The profile links the directory, so run
`npm install && npm run build` first.

Client-half changes need an app restart; host-half changes reload by toggling the
plugin row. A hot reload clears the session's authoring-contract gate — call
`load_workflow_authoring` again.

## Use

1. `/workflow 调研这三个 CLI 的取舍` (or say "use a workflow").
2. The agent loads the authoring contract, designs the topology, calls
   `create_workflow`.
3. Diagnostics? Edit the draft file it named and resubmit with `path`.
4. Approve the confirmation card. The run starts in the background; completion
   arrives as a job notice — no polling.
5. Snapshot with `get_workflow_run`, grow with `fill_workflow_hole`, manage with
   `resume_workflow_run` / `stop_workflow_run` / `amend_workflow`.
6. Escalations arrive as questions; answer with `resolve_workflow_question`.
7. Keep reusable scripts with `save_workflow` / `list_saved_workflows`.

| Tool | Purpose |
|---|---|
| `load_workflow_authoring` | load the authoring contract (required before authoring) |
| `create_workflow` | compile, confirm, then run in the background |
| `confirm_workflow` | approve or cancel a pending run |
| `amend_workflow` | stop the predecessor, import its cache, restart under a new run id |
| `eval_workflow_snippet` | synchronous test bench; nothing persisted; `world.run` needs consent |
| `save_workflow` / `list_saved_workflows` | reusable scripts and discovery |
| `get_workflow_run` / `list_workflow_runs` | snapshot / enumerate (including other sessions) |
| `fill_workflow_hole` | grow the script at a hole, same run continues |
| `resume_workflow_run` / `stop_workflow_run` | stopped lifecycle |
| `escalate_workflow_question` / `resolve_workflow_question` | mid-run questions from subagents |

Settings live on the plugin's page on **Plugins**, above 包含的组件, in one
native DSH settings card: `menuEntry` (`auto` / `client` / `host`), `commandName`,
`confirmation` (`dialog`/`chat`/`auto`), `maxConcurrency`, `subagentModel`,
`notifyOnSettle`, `authoringGate`. The `动态工作流` row under 包含的组件 is a plain
component row, not a second configuration page. `menuEntry: auto` gives the Web
client the native command row and keeps the Host command for other hosts; a
custom `commandName` keeps the Host command because the native row is fixed to
`/workflow`.

## How it works

- The script is compiled with TypeScript `strict` against a single facade
  (`assets/facade.d.ts`) and checked by static rules (`9001`–`9016`: banned APIs,
  non-determinism, literal constraints, holes, presets, artifacts).
- Execution runs in a `node:vm` sandbox with no `fs`/`fetch`/`process`; freely
  accessible are `files`, `git`, `world.run`, `agent`, `channel`/`future`,
  `artifact`, `report`, `log`, `hole`, `phase`.
- Every ask, command, and world read lands in a JSONL journal. `resume` replays
  it; `amend` imports it as a revision cache; report items and dashboards survive
  replay.
- The run panel reads the same job stream as the native task list, so there is no
  plugin-private wire: a pill under the composer opens the phase timeline,
  responsible-agent chips, artifacts, dashboards, and folded logs; clicking a phase
  opens its own detail tab in the right sidebar.

## Docs

- [Delivery checklist](docs/delivery.md) — install, five-minute acceptance, known limits.
- [Acceptance record](docs/acceptance.md) — AC-501…AC-510 with evidence.
- [PRD](docs/PRD-通用动态工作流引擎.md) — the authoritative spec (`FR-*`, `UI-*`, `NFR-*`).
- [Decisions](docs/decisions-mvp.md) — D1…D27, including the deliberate deviations.
- [Authoring contract](assets/AUTHORING.md) — what a workflow script may rely on.

## Requirements

- DeepSeek Harness 0.2.2+ with the Web app (the panel is a client half).
- Node.js 22+.

## License

MIT © hifengzy
