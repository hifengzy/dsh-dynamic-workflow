# 项目交接

## 当前状态

- 2026-11-30：完成项目初始化（HDD 工作流、主文档复用合稿 PRD、计划与画布），并**完成第一版 DSH 插件 MVP**。
- 交付形态：`dsh-dynamic-workflow`（Host bundle + Client 内联设置区），TypeScript 源码在 `src/`，构建产物 `dist/` 入库，已通过 `plugin_manager` 安装进 desktop profile（entry `include:dynamic-workflow`，`fiberPhase: active`）。
- 2026-12-08：插件设置从「动态工作流」行的二级页迁移到插件详情一级页（`包含的组件` 上方），表单改用 DSH 原生设置组件；「动态工作流」行恢复为不可点击的普通组件行。详见「插件设置内联（2026-12-08）」。
- 第一版能力：`/workflow` 斜杠命令 → 作者合约加载 → `create_workflow` 编译（strict + facade 单源 + 15 类静态诊断）→ 确认（问题卡片或对话确认）→ 后台 job 运行（真实子代理、`world.run`、`files`/`git`、`report`、`artifact.file/markdown`、`phase`、`log`、`channel`/`future`）→ 落定通知；运行中 `fill_workflow_hole` 生长（同 run、journal 重放）；运行面板（输入框药丸：阶段时间轴/责任人 chip/阶段详情右侧标签页/artifact 清单/折叠 log，数据来自 client jobs 服务与带标签进度行）、`eval_workflow_snippet` 试车台、`save_workflow`/`list_saved_workflows` 保存库（含 `create_workflow {saved}`）、`amend_workflow` 修订（前代 superseded、导入缓存、新 run id + `resumedFrom`、`script_unchanged`、原地调参）；escalation（`escalate_workflow_question` / `resolve_workflow_question`、三次上限、无超时、快照兜底）；`get/list/resume/stop` 查询与控制；插件详情页内联设置区（7 个实时设置项，位于「包含的组件」上方）。
- 决策落定：`docs/decisions-mvp.md`（D1–D14）记录技术栈、确认窗、沙箱、journal、存储、子代理、通知、设置项与 MVP 边界；决策日志追加 D-003。
- 覆盖表：`docs/mvp-coverage.md` 逐条对照 PRD 的 FR/UI/NFR/AC，明确 ✔ / ◐ / ✗。
- 验证：`npm test` 现为 92 项全通过（含编译诊断、journal 重放、hole、artifact、宿主闭环、amend/escalation、阶段时间轴与阶段详情、原生命令行与入口回退、内联设置注册与原子保存）；`npm run typecheck` 通过；实机冒烟结果见下节。

## 插件设置内联（2026-12-08）<!-- task:inline-plugin-settings -->

- 需求：在插件详情页，配置项原本藏在「包含的组件」→「动态工作流」的二级页；现在取消该行的可点击形态，所有配置项放在「包含的组件」上方，并参考已安装 `dsh-context` 的位置与 DSH 桌面端原生设置 UI。
- 实现：`package.json` 的 `dsh.client.inject` 增加 `@deepseek-ai/dsh-client-ui-settings`（`configForms` 服务来源）；`client.js` 移除 `plugins.row.config`，改注册 `plugins.bundle.config`（key `dsh-dynamic-workflow`）。通过 `ctx.inject(['configForms'])` + `configForms.whileServed(['dynamic-workflow', 'dsh-dynamic-workflow'])` 只在宿主真实服务设置命名空间时挂载，表单来自 `configForms.get(namespace)`。设置面板使用 `@deepseek-ai/dsh-client-ui-primitives` 的 `SettingsForm`、`Switch`、`SegmentedControl`、`Tag`；自绘字段行沿用原生 token、13px 标签、12px 提示、34px 输入框与 `.5px` 分隔线。字段按「命令入口 / 确认与执行 / 通知与门控」分组，共 7 项（`commandName`、`menuEntry`、`confirmation`、`maxConcurrency`、`subagentModel`、`notifyOnSettle`、`authoringGate`）。
- 表单模型：在 `configForms` 的共享表单上暂存编辑，首次编辑记录 revision；保存时一次 `mutate` 提交所有变更并带该 revision，并发修改会被宿主拒绝而不是覆盖。文本/数字字段做本地校验（并发 1–8 整数），选择与开关使用原生控件；覆盖字段显示「已覆盖 / 恢复默认」。
- 降级：客户端没有 `configForms`、没有 `whileServed`，或宿主未服务命名空间时不注册空设置区；配置仍可改 profile 的 `cordis.patch.yml`。原生组件缺失时保留同布局的 fallback 表单（保存/还原可用）。
- 验证：`npm test` 90/90（新增 bundle 注册、命名空间等待、控制器原子保存/revision fence、原生组件与 fallback 渲染用例）；`npm run typecheck` 通过；用真实 `client.js` + 原生组件 stub 在 Chromium 暗色下渲染默认、已修改、校验失败三态（预览图未入库，`.tmp/preview/`）。**待实机复验**：重启 App 或重载 dynamic-workflow 行后打开插件详情页，核对设置区在「包含的组件」上方、该行无 chevron/不可点击、7 项齐全，保存后落进 profile 的 `cordis.patch.yml`。

### PR #7 审查修复（2026-12-08）

- 清空子代理模型会保存空字符串，让工作流继承会话模型。「恢复默认」会移除用户覆盖，让基础层配置重新生效。
- 将字段改回当前值时移除该字段草稿。没有其他待保存或待纠正的编辑时，释放旧 revision。仍有编辑时保留原 revision，避免并发写入覆盖宿主配置。
- `npm test` 92/92、构建、类型检查和计划画布校验通过。回归测试覆盖基础层有模型时清空、已有覆盖时清空、恢复默认，以及撤销编辑后的保存和保留编辑时的并发拒绝。待在 DSH 实机复验 profile 写入。

## 实机验证

- 安装：`plugin_manager install_bundle` 成功，无 warnings；`list_plugins` 显示 `include:dynamic-workflow` 为 `active`；插件详情页设置面板的 Client 半已随 bundle 注册。
- 三轮实机冒烟（在运行中的 desktop profile 里，由会话直接调用工具）：
  1. **第一轮失败**：`cannot get property "workingDirectory" without inject` —— Cordis 读取未注入服务时直接抛错，连 `!== undefined` 守卫也会抛。已修：`inject` 声明 `tools/commands/workingDirectory/subagents`，可选服务一律走 `ctx.get()`；测试的假 ctx 改为 Proxy 模拟同一守卫。
  2. **第二轮通过**：合约加载 → `create_workflow` 返回待确认（含 confirmation_id）→ `confirm_workflow` 启动后台 job → `get_workflow_run` 为 `completed`（1 条 report、return 正确）→ `list_workflow_runs` 可见 → job 完成通知自动送达。
  3. **第三轮通过（含真实子代理）**：2 个 phase、`ask<Verdict>` 真实调用模型并返回 `{"verdict":"ok"}`，`agents` 显示评审员、耗时 20–30 秒；再次读取状态稳定。
  4. **第四轮**：确认载荷复核，发现 `artifact.markdown` 的 `primary` 未被识别（content 类 artifact 的 options 在第三个实参），已修并补测试。
  5. **第五轮**：复核通过——`artifact：board1(board), report(markdown, primary)`，preset 不再默认 primary。
  6. **用户会话验收（人工）**：`/workflow` 出现在斜杠菜单、问题卡片式确认窗正常弹出；用户提交的「项目进度与下一步调研」真实运行 `completed`（6 phase、8 次子代理 ask、`progress-report` markdown v1 primary 7,640 字节、四字段报告 return，无 error）。
  7. **设置面板验收（人工，旧版行配置面板）**：插件详情页插件行出现配置箭头，点开后 6 个设置项齐全、可保存；保存结果落进 profile 的 `cordis.patch.yml`（`- id: dynamic-workflow` 行下出现 `config:`）。该入口已在 2026-12-08 被详情页内联设置区取代，见上节。
  8. **escalation 实机验证（第三轮）**：子代理调用问答工具 → 宿主收到 `[escalation] … question_id：dwfq-ba53cc1d` → 快照 `pendingQuestions` 命中（run 保持 running、子代理 busy）→ `resolve_workflow_question` 答复「用 A 标准」→ run `completed`，`return.answer` 逐字等于该答复、pendingQuestions 清空，无报错。
  9. **试车台与保存库实机验证（第四轮）**：`eval_workflow_snippet` 返回 2 行 log 与 `run.id = dwfeval-…`（前缀正确）、不落盘；带 `confirm_world_run=true` 的片段执行 `world.run` 返回 `bench-ok`。`save_workflow`（global）写入 `~/.dsh/workflows/<name>.dwf.ts` 且元数据块含 `args: who:string（必填）`；`list_saved_workflows` 列出该行；`create_workflow({ saved: { name, args: { who: "实机" } } })` 继承 run 名称、确认后 `completed`，`return.who = "实机"`。冒烟产生的全局工作流已删除。
     - **实机发现的缺陷**：`type: 'json'` 的工具参数在模型接口上以 **JSON 字符串**下发（会话日志可见 `{"saved":"{\"name\":…}"}`），旧实现按对象取值，导致 `saved` 报错、`save_workflow.args` 被静默丢弃。已修为同时接受对象与 JSON 字符串（提交 `d755045`，单测 `json parameters may arrive already JSON-encoded`）。
  10. **amend 实机验证（第二轮）**：run A `completed` 后以改动一条 ask 的脚本 amend → 新 run B `completed`，`state.resumedFrom = A`，return 为 `first:"first"`、`second:"second-revised"`；A 转 `superseded`。journal 显示 B 导入 2 条带 `from: A` 的记录，只有被改写的 `评审员#1` 现场重跑（`评审员#0` 直接命中）。边界时序：amend 与前代自然完成几乎同时发生时，前代的 completed 通知已先发出，随后才被置 superseded（无法撤回，见 D15）。
- 修复后再补两处：`return` 值写入 journal 的 settle 事件（跨进程快照可读回）；preset 不再默认 `primary`，且仪表盘声明进入快照与通知。
- 已知限制：DSH 对已安装包热替换需要重新加载模块代次；本 profile 设了 `patchReload: live`，重建 `dist/` 后可能自动热重载（实机观察到过一次），否则需在插件管理里关/开该行（或 remove + install）。热重载会清空会话内的作者合约门控标记，需要重新 `load_workflow_authoring`。
- 尚未验证：CLI/headless 宿主（无 `userQuestions`/`jobs` 时的退回路径）；`type: 'json'` 参数在模型侧以字符串形式传参的跨版本行为（客户端已同时接受对象与 JSON 字符串并有单测）；设置项写入后对**后续新会话**的实时生效（面板保存已落盘，但「保存即改变行为」只做了单测级验证）；escalation 第 4 次上限只做单测（实机只触发了 1 次提问）。

## 运行面板（已实机验收）

- 位置：输入框下方状态行（原生统计读数之后），空闲显示 `● 工作流 · 待运行`，运行中显示 `● 工作流 · <phase>`；可点开浮层，浮层含阶段时间轴、责任人 chip、artifact（打开/复制路径）、仪表盘（metrics/table/board/chart）与折叠 log，运行中有「停止」。
- 阶段详情：点击时间轴节点在右侧栏新开「阶段 · <name>」标签页，展示该阶段的子代理、条目（字段网格，不再显示 JSON 原文）、产物与本阶段日志；关闭阶段详情不影响运行。
- 浮层尺寸/定位（2026-12-02 修复）：宽度回到原生 stat dialog 的 `width:max-content`（空状态约 300px，有内容最大 400px）；打开时按药丸的实测量测左对齐、底边距药丸顶边 8px 向上展开，空间不足才向下，并监听 resize/scroll/尺寸变化重算。CSS anchor 仅作兜底，避免回退到右下角遮挡药丸。
- 视觉与交互：药丸无外边框、透明底、`radius-sm`、12px 三级文本，悬停/展开使用 `interactive-bg-hover`；浮层复用 Web UI 的 `MenuSurface` 与主题 token，CSS anchor 锚定在药丸上方，点外部或 Escape 关闭，Escape 后焦点回到药丸（2026-12-02 会话实机核对）。只接管 `kind=workflow` 且标签带 `动态工作流 ·`／`工作流 ·` 前缀的 job，避免把原生 workflow 任务当作本插件的 run；窄栏（右侧栏展开）下药丸按原生统计读数的行为裁剪/省略，不覆盖右侧上下文读数。
- 关键坑：客户端 `ctx.get('jobs')` 返回 undefined（未声明服务不注入），必须 `ctx.inject(['jobs'], cb)`；`sidebarRight` 同理；客户端 bundle 改动后需重启 App（HMR 的 9230 通道在非 dev 模式不可用）。
- artifact 行带**存储副本**路径（`.dsh-workflows/runs/<id>/artifacts/<id>/v<N>/…`），「打开」经 `ctx.sidebarRight.openResource('dsh-resource://file/session/<sessionId>/<path>')` 复用原生预览；另有「复制路径」。

## M1 收口（2026-12-02）

- analyzer：9001–9015、数据流箭头、补洞体 9011/9012 全部实现；FR-218 不强制（D22，经输出质量评估：不改变产出、会逼出凑数调用、误伤交付阶段）。
- 缓存：AC-503 操作一/二有测试（改一条 ask 后下游全失效）；操作三依赖宿主暴露子代理工具事件，未实现（D26）。
- amend：errored 与运行中 run 的停止取代均有测试；`script_unchanged` 反例在案。
- 测试：62 项全通过。

## 报告协议实机复验（2026-12-01）

- `dwfrun-9ea26a7cc395`（`dwfcfm-c866a38595f8`）：完成通知依次出现「结论：／发现（1 条）：／核实了什么：／没覆盖什么：」，findings 渲染为 `[low] [verified] README.md:1 — 示例发现` + 证据行；artifacts 段 `report`（primary）在 `notes` 之前。失败尝试（旧构建）为 `dwfrun-26d30f9f13d8`，重启后复验通过。
- 观察：含真实子代理调用的 run 可能超过 25 秒，验收脚本应用等待式收集而非固定 sleep。

## 跨会话运行管理（单测验证）

- run 的 `state.json` 持久化 `ownerSession`；`amend_workflow` / `resume_workflow_run` / `fill_workflow_hole` 按 D25 判定：他会话运行中 → 拒绝（FR-330）；他会话已停/已完成 → 问题卡片确认；用户手动停的 run → 同会话也确认；本会话自有 → 免窗（FR-328）。`stop_workflow_run` 不设门槛。
- 确认卡不可用（子代理/headless）时拒绝并指引回属主会话；`get_workflow_run` / `list_workflow_runs` 的快照带 `ownerSession`。
- 证据：`test/host.test.mjs` 三条用例（运行中拒绝、停止后确认、用户停的确认）。

## 阶段箭头（单测验证）

- 确认窗的箭头改为**数据流推断**：绑定 ask/world.run 结果的变量记住产出 phase，后续 phase 读到它就连边；无任何数据流边时退回源码顺序。样例：三阶段脚本（取数/独立/汇总）只得到 `取数 → 汇总` 一条边，独立阶段不连线。
- 已知边界：分支内变量的归属按行号近似（D21）。

## provider 韧性（单测验证）

- 瞬态错误：`askSubagent` 内换新子代理无限重试，指数退避；重试期间 `providerWaiting` 进快照、面板显示「等待 provider」；满 20 分钟恰一次「无需行动」提示（`DWF_PROVIDER_STALL_MS` 供测试覆盖）。
- 确定性错误：`stopped` + `stopReason: provider` + `provider <code>：… 修法：…` 错误块（快照 `error` 与完成通知都带）；脚本的 `try`/`catch` **挡不住** provider stop（runtime 记录后优先于脚本返回值落定）。
- `ContextLimit`：唯一可被脚本捕获的模型侧错误。
- 证据：`test/host.test.mjs` 四条用例；未用真实 provider 桩跑 AC-509(1)，也未验证「自适应降低扇出」。

## 交付状态（2026-12-01）

- v0.1.0 交付范围已由用户确认：功能清单见 [delivery.md](delivery.md) 第 3 节；部分/待外部条件项接受为已知限制（同文件第 5 节）。
- 机械检查：`tsc --noEmit` 通过、55/55 测试、`npm pack` 61 文件、工作树干净、profile 已启用。
- 后续版本建议：AC-503 操作二/三的缓存断言（成本最低）、真实 provider 桩跑 AC-509、跨 provider 的 amend 确认（FR-329.3）、子进程沙箱加固。

## 下一步

1. M0 剩余项收口：escalation（子代理提问/应答）、provider 确定性错误分类为 `stopped/provider`、`superseded` 路径；面板与 `/workflow` 的用户侧验收已完成。<!-- task:m0-acceptance -->
2. 下一项：artifact 卡片可打开（产物 URL + 预览）与 preset 实时投影（chart/table/metrics/board 绘制），补齐 `UI-417` 与 `m2-artifact-cards`/`m2-run-panel` 的剩余项；随后是加固项（子进程沙箱、provider 确定性错误分类、词法 phase 分析）。<!-- task:m2-artifact-cards -->
3. 加固项：脚本改为子进程执行 + 消息协议（当前 `node:vm` 不是安全边界）；把「词法 phase 归属」与「每 phase 至少一 ask」补进 analyzer；provider 确定性错误分类为 `stopped/provider` 并附 error 块。
4. 文档：`docs/mvp-coverage.md` 随第二版更新；决策 D1–D14 中「已知限制」在实现后同步修订。

## 待确认与人工介入

- 产品层面无需再拍板第一版口径（见 decisions-mvp.md）；第二版的取舍（是否把运行面板做成 Client 页面、是否引入 SQLite journal）仍待确认。
- 平台/权限：本机 desktop profile 可用；其他宿主（CLI/headless）未验证——`ctx.userQuestions` 与 `ctx.jobs` 缺失时会退回对话式确认与直接 follow-up 通知，但未实机验证。
- 任务状态与依赖在 [结构化计划](plan.json) 维护，详细交互见 [画布](plan.html)。

## 阶段时间轴（2026-12-02）

- 浮层主体改为「任务执行计划」垂直时间轴：节点四态（已完成／进行中／待开始／已中断），阶段下跟随责任人子代理 chip，右侧 `已完成责任人/责任人总数`，顶部 `已完成阶段/总阶段` 与进度条；原始「条目」段从浮层移除，未归入阶段的条目以只读卡片兜底。
- Host 侧新增两条带标签进度行：`[phase] <name>`（每个 phase 进入时）与 `[phase-agents] <JSON>`（批准后从 manifest 静态归属发出）。analyzer 按 phase 标记与 `ask` 调用归属字面量子代理名，写入 `PhaseNode.agents?`；运行时事件仍覆盖静态归属。旧 run 没有这两条行时，时间轴退回 manifest + `[agent]` 事件。job 结算会清空 progress，因此最后一个 `[phase]` 作为兜底；`stopped` 被 registry 映射为 `completed` 时按 job 的 `detail` 修正为「已停止/已中断」。
- 右侧栏：客户端注册 `sidebarRightTabs` 页类型 `dynamic-workflow-phase`（`id: dsh-dynamic-workflow/phase-detail`，`multiple: true`）与 `sidebar.right.pane.tab` / `.title` 两个 keyed slot；打开参数 `{ jobId, phase, sessionId }`，详情页独立订阅 jobs 快照并按阶段过滤。页面刷新后导航参数不保留，详情页会提示重新打开，而不会猜一个阶段。
- 验证：`npm test` 68 项全通过（新增 analyzer phase→agents、Host `[phase]`/`[phase-agents]`、client 时间轴/详情页）；`npm run typecheck` 通过；用假宿主 + 真实 `client.js` 在 Chromium 中渲染时间轴与阶段详情并截图核对（`/tmp/dwf-preview`，未入库）。**待实机复验**：客户端 bundle 改动需重启 DSH App 或重载插件后，在真实会话点开浮层/阶段标签页；当前会话的 Web GUI 不带插件热重载，本轮未在桌面 App 内完成该点击验收。

## 结构化确认窗（2026-12-05）

- 需求：确认弹窗从「纯文本堆砌」改为五层结构化信息：任务概览、执行影响与权限、执行计划、执行详情、操作；用户按「理解任务 → 了解影响 → 检查计划 → 按需审查脚本 → 批准执行」决策。新增 PRD UI-452–459，更新 AC-502。
- Host：新增 `src/engine/confirmation.ts`；`create_workflow` 支持 `purpose`，`phase(name, description?)` 支持一句话说明；analyzer 记录阶段说明、并行提示、命令/产物站点与洞所属阶段；确认问题带三个选项（批准运行/请求修改/取消），`askConfirmation` 返回 `{ outcome, feedback? }`；「请求修改」不创建 run，返回修改意见与草稿路径。
- Client：在 `conversation.composer` chain 以 `priority: -100` 注册确认 composer，只接管 `detail` 带隐藏 link-reference 标记（`[dwfconfirmation]: dwf-confirmation:v1:<base64>`）的问题；显示层不渲染该定义，旧 HTML 注释形式仍兼容解析；弹窗含三页签（执行计划/命令与权限/脚本）、阶段时间轴（展开/全部展开）、影响横幅、固定底部操作与「请求修改」输入框；其余问题仍由原生 composer 处理。
- 降级：Question detail 同时包含可读 Markdown 与结构化标记；无富客户端的宿主显示 Markdown，仍可走原问题卡片/对话确认。
- 验证：`npm run typecheck`、`npm test` 73/73 通过（新增结构化卡片推导、phase 说明/并行/命令与产物站点、请求修改不创建 run、composer 解析与渲染）。视觉：用真实 `client.js`（React SSR + 交互 bundle）+ 假 question carrier 在 Chromium 900×1000 暗色 token 下渲染，核对首屏、展开阶段、命令与权限页签、脚本页签与请求修改态（预览在 `/tmp/dwf-preview`，未入库）。
- **待实机复验**：真实 DSH 会话中的 composer chain 抢占需要重启 App 或重载客户端 bundle；本轮未在桌面 App 内完成「问题卡片被替换为富弹窗」的点击验收。最小步骤：重启 App → `/workflow` 提交一个小脚本 → 确认弹窗应显示三页签、任务概览与影响横幅 → 点「请求修改」填写意见 → 主 agent 收到反馈且未创建 run。
- 已知边界：命令风险按命令名 + 字面量参数保守推导；运行时参数无法在批准时完全预知，弹窗与 Markdown 都明确说明。同一命令在多个阶段混合读写时，命令页签的风险徽标是聚合值（阶段明细仍按站点展示）。

## 确认窗机器标记泄漏修复（2026-12-06）

- 现象：测试会话 `session-f12beab7-71db-419e-bbd2-c3487da00822` 的确认卡片在脚本下方显示一段 `<!-- dwf-confirmation:v1:... -->` base64。
- 根因：确认卡片的机器可读数据最初以 HTML 注释追加到问题 `detail`；DSH 的 `MarkdownText` 对 `html` 节点按文本渲染（`case "html": return e.value`），降级问题卡片因此把注释显示成正文。若富 composer 已接管，detail 不会进入渲染，所以该现象暴露的是「富 composer 未生效时的降级路径」。
- 修复：机器标记改为 **Markdown link reference definition**：`[dwfconfirmation]: dwf-confirmation:v1:<base64>`。DSH 渲染器对 `definition` 节点明确返回 `null`（与 `footnoteDefinition` 同），定义不会出现在正文；富 composer 仍从原始 `detail` 解析。旧 HTML 注释形式保留只读兼容解析，客户端也可接管旧 pending 卡片。
- 验证：新增/更新测试断言新 detail 不含 `<!-- dwf-confirmation`、含隐藏 link 定义，旧格式仍可解析；`npm test` 73/73、typecheck 通过。富 composer 逻辑无变化。
- 仍待实机：重启 App/重载客户端后，用新的小脚本确认降级卡片正文不再出现 base64；旧 pending 卡片由新 client 接管后也应显示富弹窗。

## 原生命令行（2026-12-07）

- 需求：`/` 菜单的工作流入口要和 DSH 原生命令一致——左侧图标、中文标题「工作流」、英文别名 `workflow`、右侧 ≤20 字说明。
- 根因：DSH 0.2.2-rc.5 的客户端只给 6 个 first-party `definitionId` 渲染 label/alias/icon（`presentation.ts` 的 `HOST_FACES`）；第三方 Host 命令的 descriptor 没有这些字段，且 client contribution 与同名 Host 命令在 `candidates` 合成时直接抛冲突。
- 实现：Web carrier 存在时 Host 不再注册斜杠命令；`client.js` 用 `commandUi.register` 提供图标 + `工作流` + `workflow` + `用脚本编排子代理`（8 字），并注册一个不产生菜单行的 `/` 输入源接管 `/workflow <需求>`、空格 claim、chip 恢复与附件拒绝，参数路径调用 `session.prompt` 发送同一份 directive。Host 命令保留给非 Web、自定义 `commandName` 与 `menuEntry: host`；新增 `menuEntry` 设置（auto/client/host）。
- 防漂移：directive 抽到 `src/directive.ts`；`client.js` 保留逐字副本，`test/client.test.mjs` 直接比较两者（含空需求）。客户端启动时即注册原生行（默认可见）；探测命令目录只用于在确认同名 Host 命令（含旧版本无 `definitionId` 的行）时移除行，探测失败/挂起不再让命令消失；监听 `commands/change` 重判。Host 启动后通过 `clientModules.rebuilt` 发布当前浏览器 bundle 版本。
- 验证：`npm run typecheck` 通过；`npm test` 85/85 通过（新增入口决策矩阵、Web 无 Host 命令、原生行 face、参数解析/claim/directive 对拍、旧 Host 命令回退）。**实机诊断（2026-12-07 14:04–14:12）**：Host 热更新先移除了旧斜杠命令，而浏览器仍运行旧 `client.js`（没有原生行），菜单里因此完全没有入口。重载插件行后新客户端已加载并完成 commandUi 注册（调试期标记已清理）；原生行默认可见的修复已生效。**待确认**：重新打开 `/` 菜单核对图标、标题、别名与右对齐说明。
- 输入模式修复（2026-12-07）：菜单点选或裸 `/workflow` Enter 原先会立即发送空需求指令；现改为先把 `/workflow ` 写回输入框并聚焦，带需求回车才提交；空格 claim 的空参数返回「请先输入工作流需求」。点选与裸 Enter 只预填输入框，不弹提示文案。`test/client.test.mjs` 覆盖点选不发送、裸 Enter 进入输入模式、空 claim 拒绝与带需求提交；`npm test` 85/85、typecheck 通过。
- 取舍：Web 下 `/workflow` 不再写 `command/run` / `command/done` 生命周期节点，启动表现为一条用户消息；非 Web 与 `menuEntry: host` 保持旧行为。自定义 `commandName` 仍走 Host 行（原生行固定 `/workflow`）。

### PR #6 审查修复（2026-12-07）

- Web 菜单项改由独立的斜杠输入源提供，通过 DSH 同一个菜单渲染器展示。每个会话的目录确认无同名或同定义 Host 命令后才显示。目录不可用时暂缓显示 Web 行，避免与 Host 命令冲突。
- 每次目录探测最多等待 3 秒。`commands/change` 会结束对旧探测的等待，菜单查询转向新目录，迟到结果不会覆盖新状态。探测超时后，下次打开菜单可重试。
- 点选通过输入源的文本替换接口预填 `/workflow `。附件存在时保留原草稿并提示，编辑器缺失或输入位置失效时不会提交消息。
- `npm test` 87/87 通过，`npm run typecheck` 通过。已覆盖目录延迟、失败、挂起后恢复、迟到响应、缺失编辑器与附件。待在真实 DSH 打开 `/` 菜单，复验 `auto` 和 `host` 模式下各自的入口、外观与点选。<!-- task:native-command-row -->

## v0.4.0 交付检查（2026-12-07）

- 本版包含 Web 原生工作流菜单、Host 入口回退和新版插件图标。包版本、锁文件中的项目版本与作者合约统一为 `0.4.0`。
- `npm run build`、`npm run typecheck`、`npm test`（87/87）与计划画布校验通过。DSH 桌面菜单的 `auto` 和 `host` 模式待实机复验。

## v0.4.1 交付检查（2026-12-08）

- 本版为文档发布：`README.md` 改为中文默认，新增 `README.en.md` 英文版，移除重复的 `README.zh.md`；npm 包同时包含两版 README。包版本、锁文件中的项目版本与作者合约统一为 `0.4.1`。
- `npm run build` 无源码差异；`npm run typecheck`、`npm test`（92/92）、`npm pack --dry-run`（74 文件）与计划画布校验通过。
- 待验收：npm 包页面以中文 README 为默认展示；GitHub 语言切换与截图渲染已随 PR #9 合入 `main`。
