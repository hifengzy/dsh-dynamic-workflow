# 项目交接

## 当前状态

- 2026-11-30：完成项目初始化（HDD 工作流、主文档复用合稿 PRD、计划与画布），并**完成第一版 DSH 插件 MVP**。
- 交付形态：`dsh-plugin-dynamic-workflow`（Host bundle + Client 设置面板），TypeScript 源码在 `src/`，构建产物 `dist/` 入库，已通过 `plugin_manager` 安装进 desktop profile（entry `include:dynamic-workflow`，`fiberPhase: active`）。
- 第一版能力：`/workflow` 斜杠命令 → 作者合约加载 → `create_workflow` 编译（strict + facade 单源 + 15 类静态诊断）→ 确认（问题卡片或对话确认）→ 后台 job 运行（真实子代理、`world.run`、`files`/`git`、`report`、`artifact.file/markdown`、`phase`、`log`、`channel`/`future`）→ 落定通知；运行中 `fill_workflow_hole` 生长（同 run、journal 重放）；`get/list/resume/stop` 查询与控制；插件详情页设置面板（8 个设置项）。
- 决策落定：`docs/decisions-mvp.md`（D1–D14）记录技术栈、确认窗、沙箱、journal、存储、子代理、通知、设置项与 MVP 边界；决策日志追加 D-003。
- 覆盖表：`docs/mvp-coverage.md` 逐条对照 PRD 的 FR/UI/NFR/AC，明确 ✔ / ◐ / ✗。
- 验证：`npm test` 14 项全通过（编译诊断行号、禁用 API、journal 重放零模型调用、hole 挂起与拼接、artifact 发布、宿主胶合层的完整闭环、命令注入、开关关闭）。实机冒烟结果见下节。

## 实机验证

- 安装：`plugin_manager install_bundle` 成功，无 warnings；`list_plugins` 显示 `include:dynamic-workflow` 为 `active`；插件详情页设置面板的 Client 半已随 bundle 注册。
- 三轮实机冒烟（在运行中的 desktop profile 里，由会话直接调用工具）：
  1. **第一轮失败**：`cannot get property "workingDirectory" without inject` —— Cordis 读取未注入服务时直接抛错，连 `!== undefined` 守卫也会抛。已修：`inject` 声明 `tools/commands/workingDirectory/subagents`，可选服务一律走 `ctx.get()`；测试的假 ctx 改为 Proxy 模拟同一守卫。
  2. **第二轮通过**：合约加载 → `create_workflow` 返回待确认（含 confirmation_id）→ `confirm_workflow` 启动后台 job → `get_workflow_run` 为 `completed`（1 条 report、return 正确）→ `list_workflow_runs` 可见 → job 完成通知自动送达。
  3. **第三轮通过（含真实子代理）**：2 个 phase、`ask<Verdict>` 真实调用模型并返回 `{"verdict":"ok"}`，`agents` 显示评审员、耗时 20–30 秒；再次读取状态稳定。
  4. **第四轮**：确认载荷复核，发现 `artifact.markdown` 的 `primary` 未被识别（content 类 artifact 的 options 在第三个实参），已修并补测试。
  5. **第五轮**：复核通过——`artifact：board1(board), report(markdown, primary)`，preset 不再默认 primary。
- 修复后再补两处：`return` 值写入 journal 的 settle 事件（跨进程快照可读回）；preset 不再默认 `primary`，且仪表盘声明进入快照与通知。
- 已知限制：DSH 对已安装包热替换需要重新加载模块代次；本地开发改 `dist/` 后需在插件管理里关/开该行（或 remove + install）才能生效。
- 尚未验证：插件详情页设置面板的视觉呈现（需人工在 Plugins 页确认「配置」入口与 8 个字段）；CLI/headless 宿主（无 `userQuestions`/`jobs` 时的退回路径）。

## 下一步

1. 人工确认插件详情页设置面板的呈现（Plugins → 动态工作流 → 配置），并在一个**用户会话**里跑一次 `/workflow`（问题卡片式确认）：这两项是当前唯一未实机验证的界面行为。<!-- task:m0-acceptance -->
2. 第二版优先项：`AmendWorkflow`（同名子代理 + 按序字节一致 ask 的缓存导入、`script_unchanged`）、`EvalWorkflowSnippet`、`SaveWorkflow`/`ListSavedWorkflows`、escalation（子代理工具 + `ResolveWorkflowQuestion`）、运行面板 Client UI（phase 进度、子代理卡片、条目流、artifact 卡片）。<!-- task:m1-amend-cache -->
3. 加固项：脚本改为子进程执行 + 消息协议（当前 `node:vm` 不是安全边界）；把「词法 phase 归属」与「每 phase 至少一 ask」补进 analyzer；provider 确定性错误分类为 `stopped/provider` 并附 error 块。
4. 文档：`docs/mvp-coverage.md` 随第二版更新；决策 D1–D14 中「已知限制」在实现后同步修订。

## 待确认与人工介入

- 产品层面无需再拍板第一版口径（见 decisions-mvp.md）；第二版的取舍（是否把运行面板做成 Client 页面、是否引入 SQLite journal）仍待确认。
- 平台/权限：本机 desktop profile 可用；其他宿主（CLI/headless）未验证——`ctx.userQuestions` 与 `ctx.jobs` 缺失时会退回对话式确认与直接 follow-up 通知，但未实机验证。
- 任务状态与依赖在 [结构化计划](plan.json) 维护，详细交互见 [画布](plan.html)。
