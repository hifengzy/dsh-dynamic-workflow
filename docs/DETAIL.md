# Dynamic workflow

Deterministic TypeScript orchestration over real subagent sessions, built as a DeepSeek Harness bundle.

## What it does

- **`/workflow <goal>`** puts the agent into authoring mode: it loads the bundled authoring contract, designs a subagent topology, and submits a script. In the Web client the menu entry is a native-looking row (workflow glyph, 工作流, workflow, short summary); other hosts keep the Host command.
- **`create_workflow`** type-checks the script against the workflow facade (`strict`, no `process`/`fetch`/`Date.now()`/`Math.random()`), extracts what the user is approving (phase graph, `world.run` command set, artifact ids, holes), and stops at a confirmation gate. Nothing runs before approval.
- **Background run**: after approval the run executes in the background as a DSH job; phase lines, `log()` lines and `report()` items stream into the job output, and settlement arrives as the job completion notice — the agent never polls.
- **`fill_workflow_hole`** grows the script mid-run: the body is spliced at the hole site, and the same run restarts against the grown script while settled asks, file reads and commands replay from the journal at zero model cost.
- **`eval_workflow_snippet`** is the synchronous test bench: same sandbox and world-read path, but no `agent`/`report`/`artifact`/`hole`/`phase`, nothing persisted, and `world.run` only after the user consents.
- **`save_workflow` / `list_saved_workflows`** store a script with YAML metadata (description, when-to-use, declared args) under `workflows/` in the project or `~/.dsh/workflows/` globally, and `create_workflow({ saved })` runs one by name after validating its args.
- **Escalation**: a subagent that cannot proceed calls `escalate_workflow_question`. Only that ask suspends (no timeout); the owner answers with `resolve_workflow_question` and that text becomes the subagent's tool result verbatim. Three escalations per ask, the fourth returns an ordinary "proceed on your own judgment" result. `get_workflow_run.pendingQuestions` is the fallback when a notice is missed.
- **`amend_workflow`** revises any run in one call: stop the predecessor, import its settled asks and world reads as a cache (same-named subagent + byte-identical ask, in order), and start a new run id with `resumedFrom` set. The predecessor becomes `superseded` and stays silent. Identical `path` bytes are rejected as `script_unchanged`, and a live run can be retuned in place with only `max_concurrency`.
- **`get_workflow_run` / `list_workflow_runs`** are non-blocking snapshots, including holes still waiting and the log tail.
- **`resume_workflow_run` / `stop_workflow_run`** cover the stopped lifecycle.

## Facade

`agent`/`ask`, `phase`, `hole`, `world.run`, `files.*`, `git.*`, `report`, `artifact.file/markdown` (plus `chart`/`table`/`metrics`/`board` declarations), `log`, `channel`, `future`, `run`, `args`. The full declaration lives in `assets/facade.d.ts` and is the same text the compiler feeds to TypeScript, so documentation and checking cannot drift.

## Settings

The plugin's page on **Plugins** carries the settings above 包含的组件, in a native DSH settings card: the command-menu source (`auto` / `client` / `host`; applies after the row restarts), the slash command name (applies after the row restarts), the confirmation mode (`dialog` / `chat` / `auto`), maximum subagent concurrency, a default subagent model, settlement notifications, and the authoring-contract gate. The `动态工作流` row under 包含的组件 stays a plain component row instead of opening a second configuration page. Everything except the menu source and command name applies to the next call without a restart. A custom command name keeps the Host row because the native row is fixed to `/workflow`.

## Storage and limits

Runs live in `<workspace>/.dsh-workflows/` (self-ignoring, so drafts never pollute the repository): `drafts/` for submissions, `runs/<id>/journal.jsonl` for the replay journal, `runs/<id>/artifacts/<id>/v<n>/` for published bytes. Snapshots and resume derive from the journal.

Known limits of this first version: the revision cache closes after the first live `world.run` rather than per ask, no dashboard rendering (preset declarations are accepted and recorded), subagent context continuity is provided by replaying prior exchanges into the prompt rather than one long-lived child session, and scripts run in a `node:vm` context rather than a separate process. Holes and escalation share the mid-run interaction surface; neither has a dedicated panel yet.
