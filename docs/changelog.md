# 需求与决策变更日志

重要决定确认后按时间追加。每条记录统一包含原规则、新决定、原因、影响范围以及主文档或任务链接。

## 记录格式

- 决策 ID 与日期
- 原规则和新决定
- 决定原因及影响
- 相关需求、任务与验证

## D-001 · 2026-11-30 · 接入 HDD 工作流，复用合稿 PRD 作为主文档

- **原规则**：项目只有 `docs/PRD-通用动态工作流引擎.md`（合稿）与 `docs/prd-sections/`（分章草稿），没有根协作约定、Handoff、决策日志、结构化计划与画布。
- **新决定**：合稿 PRD 作为项目主文档（`main` 角色指向该文件，不另建副本）；`docs/prd-sections/` 保留为历史草稿、不再作为实现依据；在 `docs/` 下建立 Handoff、决策日志、结构化计划与开发计划画布；项目根 `AGENTS.md` 写入「项目工作流」并链接[项目工作流](workflow.md)。
- **原因**：PRD §5.6 Q7 已声明五章定稿并拼装为合稿版；分章草稿沿用点分式编号（如 `FR-1.1`），与定稿的 `FR-2xx` 约定不一致，双源会带来实现歧义。初始化不改写既有 PRD 内容。
- **影响**：后续需求变更以合稿 PRD 为准；分章草稿仅用于回溯。主文档路径登记在 [docs/.workflow/paths.json](.workflow/paths.json)。
- **相关**：任务 `spec-prd`；校验 `node docs/.workflow/plan.mjs check`。

## D-002 · 2026-11-30 · 开发计划按 PRD 里程碑与验收标准拆分

- **原规则**：PRD 只给出 M0/M1/M2 里程碑范围、排除项与 AC-501–AC-510 验收标准，没有可跟踪的任务拆分与依赖。
- **新决定**：按 M0/M1/M2 三个里程碑与 §5.4 验收标准建立 27 个计划任务（规格与准备 3、M0 11、M1 5、M2 7、交付 1），每个任务以 PRD 章节为来源，并标注人工介入点（开放问题决策、M2 体验验收、交付确认）。
- **原因**：HDD 工作流需要结构化计划入口；任务全部从已定稿规格派生，不另排期、不新增未确认需求。
- **影响**：任务状态与依赖以 [docs/plan.json](plan.json) 为准，画布由 `node docs/.workflow/plan.mjs build` 生成。里程碑范围变化时按稳定任务 ID 更新并重建画布。
- **相关**：任务 `m0-acceptance`、`m1-acceptance`、`m2-acceptance`、`delivery-acceptance`。

## D-003 · 2026-11-30 · 第一版按「DSH 插件」交付形态改造，并自行拍板开放问题

- **原规则**：PRD 以「引擎 + 宿主最小协议」描述产品，未规定宿主实现语言、包形态、确认窗实现方式；多处开放问题（§1.8、§2.13、§3.11、§4.15、§5.6）标注「需产品拍板」。
- **新决定**：第一版以 DeepSeek Harness 的单一 Host bundle（`dsh-dynamic-workflow`）交付，TypeScript + `tsc` 构建、`dist/` 入库；`/workflow` 斜杠命令进入创作态；确认窗默认走宿主问题卡片（`ctx.userQuestions`），不可用时退回对话式 `confirm_workflow`；脚本在 `node:vm` 内执行；journal 为每 run 一份 JSONL；运行作为 DSH 后台 job，落定以 job 完成通知送达。逐项决策与理由见 [decisions-mvp.md](decisions-mvp.md)（D1–D14）。
- **原因**：宿主已提供子代理、命令、问题卡片、jobs 与设置 schema，重复实现这些机制没有收益；把「第一版可安装、可实机测试」作为硬约束，优先交付完整闭环（编译→确认→真实子代理运行→通知→补洞→重放），把 amend 缓存、Eval、保存库、仪表盘渲染、escalation 明确排到第二版。
- **影响**：PRD 中与 amend/escalation/saved/Eval 相关的 MUST 需求在第一版为 `✗` 或 `◐`，状态见 [mvp-coverage.md](mvp-coverage.md)；后续里程碑按覆盖表逐项补齐并回归。
- **相关**：任务 `spec-decisions`、`spec-toolchain`、`m0-compile-baseline`；验证 `npm test`（14 项）与实机冒烟（见 Handoff）。

## D-004 · 2026-12-02 · 输入框工作流药丸改用 DSH 原生视觉与交互

- **原规则**：输入框下方状态行最左侧的「动态工作流」药丸自带圆角外边框、999px 胶囊底与固定定位浮层（带半透明遮罩），与周围 DSH 原生统计读数不是同一套视觉语言。
- **新决定**：药丸文案改为「工作流」（Host 后台任务标签同步为 `工作流 · <name>`，客户端兼容旧的 `动态工作流 ·` 前缀）；药丸去掉外边框，采用原生 composer 读数的透明底、`--dsw-radius-sm`、12px 三级文本与悬停/展开态；浮层改用 Web UI 的 `MenuSurface` 与主题 token，CSS anchor 锚定在药丸上方，点外部或 Escape 关闭，不再使用遮罩层。药丸插入原生统计读数之后（`order: 2`）。
- **原因**：DSH 原生输入框胶囊由 `StatsPills`、`JobListAction` 等组件定义；复用同一组 primitive 和 token 才能在明暗主题、字号缩放和窄屏下保持一致，并避免自造浮层的层级与关闭行为。
- **影响**：`client.js` 的运行面板渲染层重写；`src/harness.ts` 的后台任务标签改为 `工作流 ·`；浮层内容结构（phase、子代理、artifact、仪表盘、条目、log）不变；`docs/handoff.md`、`docs/delivery.md`、`docs/mvp-coverage.md` 同步更新。
- **相关**：UI-413–419；验证：`npm test`、会话内实机点开/关闭浮层与 Escape 回归。

## D-005 · 2026-12-02 · 运行面板从「条目 JSON」改为阶段时间轴 + 右侧阶段详情页

- **原规则**：输入框下方「工作流」浮层把运行拆成 phase 进度、子代理、artifact、仪表盘、**条目**与 log；阶段与子代理是两组平铺列表，`report` 条目只以最近的 JSON 原文展示，用户看不出某个条目属于哪个阶段，也读不懂结构化对象。
- **新决定**：浮层主体改为「任务执行计划」垂直时间轴：每个阶段一个节点，节点视觉区分已完成／进行中／待开始／已中断，阶段下方跟随责任人子代理 chip，右侧显示 `已完成责任人/责任人总数`；顶部显示 `已完成阶段 / 总阶段` 与进度条。点击阶段在右侧栏新开独立标签页（`sidebarRightTabs` 页类型，`multiple: true`），以字段网格展示该阶段的子代理、条目、产物与日志；浮层关闭以便阅读。Host 新增 `[phase]` 与 `[phase-agents]` 进度行，analyzer 按 phase 归属字面量子代理名（FR-218 的静态最佳努力，运行时事件优先）。
- **原因**：条目本质是阶段产出，用户需要按阶段阅读而不是读 JSON；静态 phase→agent 映射让未开始的阶段也能提前显示责任人，不必等运行事件。浮层沿用原生 token、`MenuSurface` 与 `sidebarRight` 公共路径，不新增私有 wire。
- **影响**：`client.js` 运行面板与详情页渲染层、`src/engine/analyzer.ts`、`src/engine/types.ts`（`PhaseNode.agents?`）、`src/engine/service.ts`（`[phase]`/`[phase-agents]`）；浮层不再渲染原始「条目」段（未归入阶段的条目仍以只读卡片兜底）；`assets/AUTHORING.md` 合约版本修正为与 `package.json` 一致的 `0.1.1`；单测 68 项通过。
- **相关**：UI-413–419、UI-502、任务 `m2-run-panel`；验证见 [handoff.md](handoff.md) 的「阶段时间轴（2026-12-02）」。

## D-006 · 2026-12-02 · 运行面板浮层改为量测定位，宽度收回原生区间

- **原规则**：D-005 把浮层宽度固定为 `min(480px, 100vw-24px)`，位置继续依赖 CSS anchor / `position-try` 回退；实际窄窗口与长内容下回退到窗口右下角，浮层盖住输入框底部的工作流药丸，观感也不再像原生 stat dialog。
- **新决定**：浮层宽度回到原生 stat dialog 的形态：`width: max-content`、最小 300px、最大 400px；打开时用触发药丸的 `getBoundingClientRect()` 量测定位，浮层左边缘对齐药丸左边缘、底部留 8px 间距向上展开，空间不足时才向下；同时限制 `max-height` 并监听 resize / scroll / 药丸与面板尺寸变化重算。CSS anchor 仅保留为量测失败时的兜底。
- **原因**：原生 stat dialog 的 `width:max-content` 让空状态保持约 300px 的紧凑宽度，长内容最多 400px；CSS anchor 回退在部分布局会把“在药丸上方”算成右下角，量测定位能稳定避免遮挡按钮。
- **影响**：仅 `client.js` 的浮层尺寸与定位逻辑；时间轴/详情页内容不变。单测 68 项仍通过；假宿主浏览器截图核对空状态约 302px、有内容约 400px，浮层底边与药丸顶边保持 8px。
- **相关**：D-005、UI-413–419；验证见 [handoff.md](handoff.md) 的「阶段时间轴（2026-12-02）」。

## D-007 · 2026-12-05 · 动态工作流确认窗改为五层结构化弹窗

- **原规则**：确认窗是一张宿主问题卡片，`detail` 里堆着 phase 图、命令集、配置、artifact、洞与脚本全文；D4 认为「插件工具没有公开的宿主原生确认窗扩展点」。用户看到的是长文本，无法快速判断「要执行什么、要确认什么」，也没有「请求修改」的返回通道。
- **新决定**：
  - Host 侧新增 `src/engine/confirmation.ts`，把编译清单整理为五层结构：任务概览（名称/目的/来源/草稿/规模/有效期）、执行影响与权限（等级/摘要/变更/风险/权限，按命令与脚本保守推导）、执行计划（阶段说明、并行/循环、叶子子代理、命令、产物、前置阶段）、执行详情（运行配置、命令白名单、产物、洞、脚本全文）与操作（取消/请求修改/批准运行）。
  - `create_workflow` 新增可选 `purpose`（saved 缺省用其 `description`）；`phase(name, description?)` 新增可选说明；analyzer 增记 `commandSites`/`artifactSites`、phase 并行提示、洞所属阶段。清单仍由同一编译器产出（NFR-201 单一来源）。
  - Web 端在 `conversation.composer` chain 以 `priority: -100` 注册自己的 composer，只接管 `detail` 中带隐藏 link-reference 标记（`[dwfconfirmation]: dwf-confirmation:v1:<base64>`）的单问题；其余问题交还原生 composer。标记最初写成 HTML 注释，但 DSH 的 Markdown 渲染会转义原始 HTML，导致 base64 在降级问题卡片里可见（2026-12-06 修复为隐藏定义）。弹窗复用 DSH 的 layer-2/mask/elevation/radius token，信息不足时如实留空。
  - 结构化卡片同时生成一份可读 Markdown；无富客户端的宿主仍显示 Markdown 与原有问题卡片/对话确认，不跳过门控。
  - 「请求修改」不启动、不创建 run：结构化 UI 把文字意见回传主 agent，`create_workflow` 以「尚未运行任何东西 + 修改意见 + 草稿路径」结束，脚本编辑后重新走确认。
- **原因**：确认窗的核心不是展示全部原文，而是让用户按「理解任务 → 了解影响 → 检查计划 → 按需审查脚本 → 批准执行」的顺序完成决策；影响与权限必须从命令语义保守推导，不能把未知命令断言为会修改。用 chain composer + `detail` 标记避免新增私有 Host↔Client wire，也保留 CLI/headless 的降级路径。
- **影响**：`src/engine/confirmation.ts`（新增）、`types.ts`、`analyzer.ts`、`service.ts`、`tools.ts`、`harness.ts`、`client.js`、`assets/facade.d.ts`、`assets/AUTHORING.md`；确认问题新增第三个选项「请求修改」，`askConfirmation` 返回结构化 decision；PRD 新增 UI-452–459 并更新 AC-502。测试从 68 项增至 73 项（新增结构化卡片、phase 说明/并行/站点、请求修改、composer 解析/渲染）。
- **相关**：UI-409–412、UI-452–459、AC-502；任务 `confirmation-ui-redesign`；实机复验见 [handoff.md](handoff.md) 的「结构化确认窗（2026-12-05）」。

## D-008 · 2026-12-07 · 命令菜单改为 Web 原生行（图标 + 工作流 + workflow + 短说明）

- **原规则**：`/` 菜单里的工作流入口由 Host 注册的斜杠命令生成，行内容是 `workflow` + 一长串「动态工作流 · Dynamic workflow — 用 TypeScript 脚本编排子代理：…」；DSH 只给 6 个 first-party 命令按 `definitionId` 渲染图标、中文标题与英文别名，第三方 Host 命令没有这个面。
- **新决定**：Web carrier 存在时不再注册 Host 斜杠命令，改由 Client contribution 提供菜单行：工作流图形图标、`工作流` 标题、`workflow` 英文别名、8 字说明「用脚本编排子代理」（菜单渲染器右对齐）。同一 Client 输入源接管 `/workflow <需求>`、空格 claim、命令 chip 恢复和附件拒绝，调用 `session.prompt` 发送与 Host 命令相同的作者指令；`test/client.test.mjs` 逐字比对 directive，防止两处文案漂移。Host 命令保留给非 Web 宿主、自定义 `commandName` 与 `menuEntry: host`；新增 `menuEntry` 设置（auto/client/host）。Client 启动时即注册原生行（默认可见）；目录探测只负责在确认同名 Host 命令（包括旧版本没有 `definitionId` 的行）时移除它，探测失败/挂起不再让命令消失；监听 `commands/change` 重判。Host 启动后通过 `clientModules.rebuilt` 发布当前浏览器 bundle 版本。菜单点选/裸 Enter 改为先写回 `/workflow ` 并聚焦输入框，等用户输入需求；带需求回车才提交，空参数 claim 返回提示。
- **原因**：这是 DSH 0.2.2-rc.5 公开 API 中唯一能给第三方命令加图标/中文标题/别名的方式；Client contribution 与同名 Host 命令不能共存，必须由 Host 让位。把启动语义保留为同一份 directive，避免视觉改动改变创作流程。
- **影响**：Web 下 `/workflow` 不再产生 `command/run` / `command/done` 生命周期节点，启动表现为一条用户消息；非 Web 宿主与 `menuEntry: host` 不变。设置面板 6 → 7 项；`dsh.client.inject` 增加 commands/input-trigger；`npm test` 85 项、`npm run typecheck` 通过；原生行的实机视觉验收待重启 App/重载行并刷新页面。
- **相关**：UI-401、D28、D3；验证见 [handoff.md](handoff.md) 的「原生命令行（2026-12-07）」。

## D-009 · 2026-12-08 · 插件设置从行二级页迁移到详情页一级页并用原生设置 UI

- **原规则**：Client 半在 `plugins.row.config`（key `dsh-dynamic-workflow#dynamic-workflow`）注册设置面板，用户必须点开「包含的组件」里的「动态工作流」行、进入第二个页面才能改配置；表单是自绘的开关、下拉框和文本输入。
- **新决定**：移除 `plugins.row.config`，改在 `plugins.bundle.config`（key `dsh-dynamic-workflow`）注册内联设置区，位置在「包含的组件」上方；用 `configForms.whileServed` 跟随宿主实际服务的设置命名空间（`dynamic-workflow`，兼容 `dsh-dynamic-workflow`），只有命名空间被服务时才挂载。设置面板改用 `@deepseek-ai/dsh-client-ui-primitives` 的 `SettingsForm`、`Switch`、`SegmentedControl`、`Tag`：按「命令入口 / 确认与执行 / 通知与门控」三组排列 7 个字段，保留「已覆盖 / 恢复默认」、脏状态、校验、保存与并发 revision fence。「包含的组件」里的「动态工作流」恢复为不可点击的普通行。
- **原因**：产品要求所有配置项放在详情一级页面并参考已安装 `dsh-context` 的位置；DSH 桌面端设置页已有统一的表单壳、字段行距、开关和分段控件，复用它能让第三方插件和原生设置页保持一致，避免自绘 UI 漂移。
- **影响**：设置仍写回同一批 volatile Config 字段，行为不变；`commandName` 与 `menuEntry` 仍需重载插件行后生效。只有没有 `configForms` 或设置命名空间未被服务的旧宿主不显示内联设置区，此时仍可改 profile 的 `cordis.patch.yml`。`npm test` 90 项、`npm run typecheck` 通过；真实 `client.js` + 原生组件 stub 的 Chromium 暗色预览已核对默认/已修改/校验失败三态；真实桌面 App 内的最终视觉验收待重启或重载行。
- **相关**：D12；`plugins.row.config` → `plugins.bundle.config`；验证见 [handoff.md](handoff.md) 的「插件设置内联（2026-12-08）」。
