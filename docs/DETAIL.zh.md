# 动态工作流

用确定性的 TypeScript 程序编排非确定性的模型会话，作为 DeepSeek Harness bundle 交付。

## 做什么

- **`/workflow <目标>`**：让主 agent 进入创作态——先加载随包分发的作者合约，再设计子代理拓扑并提交脚本。Web 客户端的菜单行使用原生外观（工作流图标、工作流、workflow、短说明）；其他宿主保留 Host 命令。
- **`create_workflow`**：按 facade 对脚本做 `strict` 类型检查（禁用 `process`／`fetch`／`Date.now()`／`Math.random()`），并抽取用户要批准的内容（phase 图、`world.run` 命令集、artifact id、hole）；编译干净后停在确认门，批准之前不运行任何东西。
- **后台运行**：批准后以 DSH 后台 job 执行；phase、`log()`、`report()` 实时进入 job 输出，落定以 job 完成通知送达——主 agent 不需要轮询。
- **`fill_workflow_hole`**：运行中生长脚本。补体在洞位拼接，同一 run 以生效脚本重启，已落定的 ask／读／命令按 journal 零成本重放。
- **`eval_workflow_snippet`**：同步试车台，同一沙箱与世界读路径，但没有 `agent`/`report`/`artifact`/`hole`/`phase`，不落盘；`world.run` 需用户同意。
- **`save_workflow` / `list_saved_workflows`**：把脚本连 YAML 元数据（描述、何时用、参数声明）存到项目的 `workflows/` 或全局 `~/.dsh/workflows/`，之后用 `create_workflow({ saved })` 按名校验参数后运行。
- **escalation**：子代理卡住时调用 `escalate_workflow_question`，只挂起那一问且不设超时；主 agent 用 `resolve_workflow_question` 回答，答复原文成为子代理的工具返回值。每 ask 至多 3 次，第 4 次返回「按最佳判断继续」；`get_workflow_run.pendingQuestions` 是通知丢失时的兜底。
- **`amend_workflow`**：一次调用修订任意 run——打停前代、把已落定的 ask 与世界读导入为新 run 的缓存（同名子代理 + 按序字节一致的 ask），以新 run id 重启并记录 `resumedFrom`；前代转 `superseded` 且不发通知。`path` 字节未变会被拒为 `script_unchanged`；只改 `max_concurrency` 时是原地调参。
- **`get_workflow_run` / `list_workflow_runs`**：非阻塞快照，含等待中的洞与 log 尾部。
- **`resume_workflow_run` / `stop_workflow_run`**：覆盖 stopped 生命周期的恢复与停止。

## facade

`agent`/`ask`、`phase`、`hole`、`world.run`、`files.*`、`git.*`、`report`、`artifact.file/markdown`（以及 `chart`/`table`/`metrics`/`board` 声明）、`log`、`channel`、`future`、`run`、`args`。完整声明在 `assets/facade.d.ts`，编译器与文档共用同一份文本，不会漂移。

## 设置项

设置项在**插件管理 → 动态工作流**的行详情页里，存为可实时生效的 volatile Config 字段：命令菜单来源（`auto`／`client`／`host`，重新启用插件后生效）、斜杠命令名（重新启用插件后生效）、确认方式（`dialog`／`chat`／`auto`）、子代理并发上限、默认子代理模型、落定通知、作者合约门控。除菜单来源与命令名外，保存后对下一次调用立即生效。自定义命令名会保留 Host 行（原生行固定为 `/workflow`）。

## 存储与限制

运行数据在 `<工作区>/.dsh-workflows/`（自忽略目录，不污染用户仓库）：`drafts/` 放提交的草稿，`runs/<id>/journal.jsonl` 是重放 journal，`runs/<id>/artifacts/<id>/v<n>/` 存产物字节。快照与恢复都以 journal 为事实源。

第一版已知限制：修订缓存以「首次真实 `world.run`」关闭（比 PRD 更保守）、不含 `EvalWorkflowSnippet`、已保存工作流库、仪表盘渲染（preset 声明会记录但不绘制）；子代理的上下文连续性通过把既往往来重放进 prompt 实现，而不是一个长会话；脚本运行在 `node:vm` 上下文而非独立进程；运行中交互目前走 hole 与 escalation（均无独立面板）。
