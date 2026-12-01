# dsh-plugin-dynamic-workflow · 动态工作流

A DeepSeek Harness bundle that compiles a deterministic TypeScript orchestration
script and runs it over real subagent sessions: compile diagnostics, a
confirmation gate (phase graph + `world.run` command set + full script),
background execution with a completion notice, a replay journal, and typed holes
you fill while the run keeps going.

## Delivery

Status, install steps, the five-minute acceptance walk, known limits and the
verification summary live in [docs/delivery.md](docs/delivery.md).

## Install

```sh
npm install          # dependencies the plugin imports at runtime
npm run build        # src/*.ts -> dist/
```

Then install this directory as a bundle (**Plugins → Add plugin**, or
`plugin_manager` `install_bundle` with this absolute path). The profile links the
directory, so `node_modules/` and `dist/` must exist beforehand.

Development loop: rebuild, then reload the plugin — a profile with
`patchReload: live` may hot-reload on the new `dist/`, otherwise toggle the plugin
row off and on (or remove + install). Replacing files under a running profile does
not reload the JS already imported, and a hot reload clears the session's
authoring-contract gate (call `load_workflow_authoring` again).

## Use

1. `/workflow 调研这三个 CLI 的取舍` (or say "use a workflow") in a session.
2. The agent loads the authoring contract, designs the topology, and calls
   `create_workflow`.
3. Diagnostics? Edit the draft file it named and resubmit with `path`.
4. Approve the confirmation card. The run starts in the background; its
   completion arrives as a job notice — no polling.
5. Use `get_workflow_run` for a snapshot, `fill_workflow_hole` to grow the script
   mid-run, `resume_workflow_run` / `stop_workflow_run` for the stopped lifecycle.
6. A stuck subagent escalates with `escalate_workflow_question`; answer it with
   `resolve_workflow_question` (three per ask, no timeout, answer returned
   verbatim).
7. Try logic first with `eval_workflow_snippet` (snippets persist nothing;
   `world.run` needs consent), and keep a reusable script with `save_workflow` /
   `list_saved_workflows` (`workflows/<name>.dwf.ts` in the project, or
   `~/.dsh/workflows/` globally).
8. Change a script with `amend_workflow`: it stops the predecessor, imports its
   settled asks and world reads (same-named subagent + byte-identical ask, in
   order), and starts a new run id. A revision's cache closes after its first
   live `world.run`; a live run can be retuned in place with only
   `max_concurrency`, and identical path bytes are rejected as
   `script_unchanged`.

## Settings

Settings live as volatile `Config` fields and are edited on the plugin row page:
`commandName`, `confirmation` (`dialog`/`chat`/`auto`), `maxConcurrency`,
`subagentModel`, `notifyOnSettle`, `authoringGate`. All but `commandName` apply to
the next call without restarting the plugin.

## Layout

```
assets/facade.d.ts   the single facade declaration the compiler is fed
assets/AUTHORING.md  the authoring contract (loaded by load_workflow_authoring)
src/engine/          compiler, analyzer, runtime, journal, world, service, store
src/harness.ts       the DSH seam (subagents, jobs, questions, notices)
src/tools.ts         model-facing tools
docs/DETAIL*.md      the plugin detail page
```

Tests: `npm test` (engine-level: compile, diagnostics, journal replay, holes,
artifacts).

Runtime data lives in `<workspace>/.dsh-workflows/` (self-ignoring).
