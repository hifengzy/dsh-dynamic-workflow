# 项目交接

## 当前状态

- 2026-11-30：完成项目初始化（HDD 工作流、主文档复用合稿 PRD、计划与画布），并**完成第一版 DSH 插件 MVP**。
- 交付形态：`dsh-plugin-dynamic-workflow`（Host bundle + Client 设置面板），TypeScript 源码在 `src/`，构建产物 `dist/` 入库，已通过 `plugin_manager` 安装进 desktop profile（entry `include:dynamic-workflow`，`fiberPhase: active`）。
- 第一版能力：`/workflow` 斜杠命令 → 作者合约加载 → `create_workflow` 编译（strict + facade 单源 + 15 类静态诊断）→ 确认（问题卡片或对话确认）→ 后台 job 运行（真实子代理、`world.run`、`files`/`git`、`report`、`artifact.file/markdown`、`phase`、`log`、`channel`/`future`）→ 落定通知；运行中 `fill_workflow_hole` 生长（同 run、journal 重放）；`get/list/resume/stop` 查询与控制；插件详情页设置面板（8 个设置项）。
- 决策落定：`docs/decisions-mvp.md`（D1–D14）记录技术栈、确认窗、沙箱、journal、存储、子代理、通知、设置项与 MVP 边界；决策日志追加 D-003。
- 覆盖表：`docs/mvp-coverage.md` 逐条对照 PRD 的 FR/UI/NFR/AC，明确 ✔ / ◐ / ✗。
- 验证：`npm test` 14 项全通过（编译诊断行号、禁用 API、journal 重放零模型调用、hole 挂起与拼接、artifact 发布、宿主胶合层的完整闭环、命令注入、开关关闭）。实机冒烟结果见下节。

## 实机验证

- 安装：`plugin_manager install_bundle` 成功，无 warnings；`list_plugins` 显示 `include:dynamic-workflow` 为 `active`。
- 首轮安装曾因 `Config` 里的 `.volatile()` 导致 `config.commandName.replace is not a function`（volatile 字段的值是 schema 标记而非配置值），已移除 volatile 并重新安装验证。
- 已知限制：DSH 对已安装包热替换需要重新加载模块代次；本地开发改 `dist/` 后需在插件管理里关/开该行（或 remove + install）才能生效。
- 冒烟：见「下一步」第 1 条（会话内工具调用验证）。

## 下一步

1. 在新会话（或当前会话的下一轮）里实机跑一次 `/workflow` 最小闭环，确认工具可见与 job 通知；把结果补进本文件。<!-- task:m0-acceptance -->
2. 第二版优先项：`AmendWorkflow`（同名子代理 + 按序字节一致 ask 的缓存导入、`script_unchanged`）、`EvalWorkflowSnippet`、`SaveWorkflow`/`ListSavedWorkflows`、escalation（子代理工具 + `ResolveWorkflowQuestion`）、运行面板 Client UI（phase 进度、子代理卡片、条目流、artifact 卡片）。<!-- task:m1-amend-cache -->
3. 加固项：脚本改为子进程执行 + 消息协议（当前 `node:vm` 不是安全边界）；把「词法 phase 归属」与「每 phase 至少一 ask」补进 analyzer；provider 确定性错误分类为 `stopped/provider` 并附 error 块。
4. 文档：`docs/mvp-coverage.md` 随第二版更新；决策 D1–D14 中「已知限制」在实现后同步修订。

## 待确认与人工介入

- 产品层面无需再拍板第一版口径（见 decisions-mvp.md）；第二版的取舍（是否把运行面板做成 Client 页面、是否引入 SQLite journal）仍待确认。
- 平台/权限：本机 desktop profile 可用；其他宿主（CLI/headless）未验证——`ctx.userQuestions` 与 `ctx.jobs` 缺失时会退回对话式确认与直接 follow-up 通知，但未实机验证。
- 任务状态与依赖在 [结构化计划](plan.json) 维护，详细交互见 [画布](plan.html)。
