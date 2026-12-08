# 决策记录：DSH 插件形态的 MVP（第一版）

> 本文记录「按 PRD 构建一个可安装运行在 DeepSeek Harness（DSH）上的标准插件」时，由实现方按项目目标自行拍板的规格与工程决策。每条含：决策、理由、影响、替代方案。PRD 中与本文冲突的开放问题，以本文为第一版实现口径；未列出的 PRD MUST 需求仍按编号追踪覆盖状态（见 `docs/mvp-coverage.md`）。

## D1 交付形态：单一 Host bundle（无强制 Client 半）

- **决策**：以 `dsh-dynamic-workflow` 一个 npm 包交付，作为 Host bundle 经 `plugin_manager.install_bundle` 安装；`package.json` 声明 `dsh.bundle.patch`，`cordis.patch.yml` 插入一行插件。
- **理由**：DSH 的 `/` 命令菜单数据来自 Host 命令注册表（Client 拉取 catalog 渲染），工具面也完全在 Host；因此斜杠命令、五个创作工具、运行面板数据面都可以只靠 Host 半实现。Client 半只在「插件详情页自定义设置面板」和富 UI 面板时才需要，属第二版。
- **影响**：安装/启停只需一条 bundle；插件详情页的设置项取决于宿主是否把 `Config` 渲染为可编辑项（见 D12）。
- **替代方案**：Host+Client 双半（更漂亮的面板），但首版收益低、验证成本高，推迟。

## D2 语言与构建：TypeScript + tsc，产物入库

- **决策**：源码 `src/**/*.ts`，`tsc` 编译到 `dist/`；`dist/` 与 `src/` 一并提交 Git，`exports` 指向 `dist/index.js`。运行时依赖 `typescript`（编译用户脚本）与 `schemastery`（Config）。
- **理由**：DSH 直接 `import()` 插件入口，不做 TypeScript 构建；把构建产物入库可保证「clone → 安装 → 可运行」。`typescript` 是 PRD 强制项（strict 编译 + 诊断），必须作为运行时依赖由 pnpm 安装。
- **影响**：改源码后必须 `npm run build` 并提交 `dist/`；`files` 需包含 `dist`、`src`、`assets`、`locale`、`docs`。
- **替代方案**：随包内联一份 TypeScript 编译器（约 10 MB），避免安装期联网；首版采用依赖声明，若安装期无网再降级为内联。

## D3 触发入口：`/workflow` 斜杠命令 + 作者合约加载

- **决策**：Host 注册斜杠命令 `workflow`，描述文案「动态工作流 · Dynamic workflow：用 TypeScript 脚本编排子代理」；`/workflow <需求>` 不直接开跑，而是向当前会话提交一条用户消息，指示主 agent：先 `LoadWorkflowAuthoring` 加载作者合约，再设计拓扑、调用 `CreateWorkflow`。
- **理由**：DSH 命令处理器「直接作用于 agent、不产生模型消息」；工作流创作必须由主 agent 完成，因此命令的正确职责是**进入创作态**并携带用户需求。菜单行由命令名 + 描述组成，满足「在指令列表增加一项：动态工作流 dynamic workflow」。
- **影响**：`LoadWorkflowAuthoring` 返回随包分发的作者合约（`assets/AUTHORING.md`），并为本会话置「已加载」标记；五个创作工具未加载即拒绝（PRD FR-301 / AC-510）。
- **替代方案**：命令直接弹表单收集脚本；与 PRD 的「主 agent 设计拓扑」相悖，放弃。
- **后续（D28）**：Web 端菜单行改由 Client contribution 提供（图标 + 工作流 + workflow + 短说明）；Host 斜杠命令保留给非 Web 宿主与自定义 `commandName`。

## D4 确认窗：两阶段工具门控（对话即确认）

- **决策**：`CreateWorkflow` 编译干净后**不启动运行**，返回 `status: "awaiting_confirmation"` 与确认载荷（phase 图、`world.run` 命令集、脚本全文、run 名称、并发上限、模型）；主 agent 把载荷呈现给用户并取得明确同意后调用 `ConfirmWorkflow(confirmation_id, approve)`。拒绝则草稿保留、不建运行。
- **理由**：DSH 的插件工具没有公开的「宿主原生确认窗」扩展点；用对话门控实现同一语义（批准前零副作用），跨客户端与重启都可靠，且完整载荷可见。`Config.confirmation` 可设 `auto`（仅调试）。
- **影响**：确认载荷必须短到可读（脚本全文按行号分块，超长给草稿路径）；确认有 TTL（默认 30 分钟）与单次消费。
- **替代方案**：`ctx.userQuestions` 弹窗（若宿主提供），可作为第二版的增强；首版不依赖未公开语义。

## D5 编译器：TypeScript strict + facade 单源 + AST 静态规则

- **决策**：facade 声明以 `assets/facade.d.ts` 为**唯一来源**（NFR-201），编译时拼接在用户脚本之前，`strict: true`、`noUncheckedIndexedAccess: false`、`noEmit` 只取诊断；AST 规则覆盖：禁 `import`/`export`/`declare`、禁 `process`/`fetch`/`fs`/`Date.now()`/`Math.random()`、`phase`/`hole`/`artifact.*`/`report`/`world.run` 字面量约束、hole 9012 族、facade 别名调用 9001、模型白名单 9011、子代理字面量名重复、`primary` 至多一个。
- **理由**：PRD 第 2 章把类型检查与静态规则都定义为 MUST；TypeScript 是唯一现实可用的 strict 检查器。诊断格式 `{文件}:{行}:{列} {消息}`（FR-306）由 TS 诊断与我们自己的规则诊断统一渲染。
- **影响**：首版按「语法/类型级 + 核心 AST 规则」交付；phase 覆盖全脚本、数据流追踪的精细诊断（M1）留待后续，缺项在覆盖表中标 `partial`。
- **替代方案**：自研解析器；成本远高于收益，放弃。

## D6 运行时：转译后在 `vm` 沙箱内执行，世界只从门进

- **决策**：`typescript.transpileModule` 转译为 JS，`node:vm` 新建上下文执行；上下文内只注入 facade，`process`/`require`/`fetch`/`Date`/`Math.random` 以抛错桩覆盖；脚本无写世界通道，写只经子代理或 `world.run`。
- **理由**：PRD 要求脚本环境不存在 Node/Web API；同进程 `vm` 能挡住常规逃逸并保持 0 依赖，同时对异步 facade 与并发调度透明。真正的进程级隔离（子进程 + RPC）属加固项。
- **影响**：已知限制——`vm` 不是安全边界（恶意构造可逃逸），首版定位为「模型生成、用户批准」的脚本；文档中如实声明。
- **替代方案**：子进程 worker + 消息协议；会显著增加并发与取消复杂度，推迟到加固里程碑。

## D7 journal：每 run 一份 JSONL，先落盘后交付

- **决策**：`.dsh-workflows/runs/<runId>/journal.jsonl`，每行 `{seq, kind, ...}`；记录 ask 结果、world 读、`world.run`、report 条目、phase 进出、artifact 发布、hole 等待/填充。写入用 append + fsync 前的顺序写；重放按 `kind + key` 取记录值。
- **理由**：PRD FR-347/FR-350 要求持久化与重放；JSONL 无依赖、可人工审计、崩溃后只损失末尾不完整行。
- **影响**：重放（resume）与修订缓存都以它为唯一事实源；同一条 report 在重放时不重复投递（按 seq 去重）。
- **替代方案**：SQLite；首版无必要。

## D8 存储布局：`<workspace>/.dsh-workflows/`

- **决策**：草稿 `drafts/<slug>-<hash>.dwf.ts`、运行 `runs/<runId>/`、产物 `artifacts/<id>/v<n>/`、注册表 `state.json`、自忽略文件 `.gitignore`（内容 `*`）。
- **理由**：PRD FR-530 要求草稿目录机器所有且被版本控制忽略；自忽略目录避免污染用户仓库，且不要求用户改自己的 `.gitignore`。
- **影响**：路径随项目走，多个会话共享；跨项目运行通过项目路径隔离。

## D9 子代理：复用 DSH 子代理服务，persona/模型经参数透传

- **决策**：`agent(name, persona)` → 在宿主内创建子代理会话；`ask(instructions)` → 一轮任务；同一子代理的 ask FIFO 串行；并发上限受 `max_concurrency` 约束。子代理工具集由宿主注入，并显式移除「发起工作流」能力（FR-1.8）。
- **理由**：DSH 已提供子代理生命周期、模型选择与工具治理，重复实现没有收益。
- **影响**：子代理的可见工具随宿主版本变化；persona 文本叠加在宿主子代理契约之上。
- **替代方案**：直接调用 LLM 适配器；会丢掉工具与沙箱治理，放弃。

## D10 通知：运行落定后向 owning 会话注入一条通知消息

- **决策**：run 落定（completed/errored/stopped）时，以 `agent.followup()` 向启动它的会话投递一条结构化通知（run id、终态、stop 原因、return 值摘要、reported items 计数、artifact 清单、下一步），失败则退回为「下次工具调用时的 pending notice」队列（`GetWorkflowRun`/`ListWorkflowRuns` 会带出）。
- **理由**：PRD NFR-401 要求推送而非轮询；DSH 的 `agent.followup()` 会唤醒 agent，是宿主内最直接的推送面。
- **影响**：进程退出时运行中的 run 标 `stopped/interrupted`；重启后通知在下次交互时补投。
- **替代方案**：注册 `ctx.jobs` 后台任务；与本插件的运行面板/快照模型不同构，首版不用。

## D11 模型：默认继承会话模型，不硬编码

- **决策**：`subagent_model` 与 `persona.model` 一律原样透传给宿主子代理服务（`providerId/modelId` 或裸 id）；未指定则继承会话模型。模型不可解析时启动失败并返回可解析列表。
- **理由**：NFR-510 禁止硬编码模型/provider。
- **影响**：跨 provider 的模型选择在确认载荷中显式标注，由用户批准。

## D12 设置项：Volatile Config 字段 + 插件详情页内联设置区

- **决策**：7 个设置项（`commandName`、`menuEntry`、`confirmation`、`maxConcurrency`、`subagentModel`、`notifyOnSettle`、`authoringGate`）全部声明为 schemastery 的 `.volatile()` 字段；Host 侧一律经 `config.<field>.get()` 读取（每次使用时读，改完立即生效，`commandName` 与 `menuEntry` 例外，需重新启用插件）。Client 半不再注册 `plugins.row.config`，改为在 `plugins.bundle.config`（key `dsh-dynamic-workflow`）注册详情页内联设置区，位置在「包含的组件」上方；用 `configForms.whileServed([entryId, packageName], ...)` 跟随宿主实际服务的设置命名空间，取 `configForms.get(namespace)` 的表单快照，保存时用 `mutate([{op:'set', path:[field], value}], revision)` 原子写回。
- **理由**：DSH 的详情页本来就为 bundle 预留了配置插槽，`dsh-context` 等已安装插件即用这个位置；把设置放在一级页面可少一次跳转，并去掉「动态工作流」行的二级入口。`dsh-settings` 只为**含 volatile 字段**的条目建立设置命名空间；`whileServed` 保证只在命名空间真实存在时挂载，避免空设置区。UI 复用 `@deepseek-ai/dsh-client-ui-primitives` 的 `SettingsForm`、`Switch`、`SegmentedControl`、`Tag`，字段行按同一套 token 与间距绘制，与桌面端设置页一致。
- **影响**：设置改完立即生效（`commandName` / `menuEntry` 需重载）；「启用/停用插件」仍由插件管理页的 bundle 开关负责，不再重复做一个 `enabled` 设置项；`包含的组件` 里的「动态工作流」恢复为不可点击的普通行。仅在没有 `configForms` 或命名空间未被服务的旧宿主上没有内联设置区，设置仍可通过 profile 的 `cordis.patch.yml` 修改。
- **替代方案**：继续用 `plugins.row.config`——功能可用，但保留二级页面且行入口与「所有配置项放在一级页面」的目标冲突，放弃；自行绘制表单——视觉与间距会和桌面端设置页漂移，放弃。

## D13b 宿主集成：注入声明与可选服务

- **决策**：`inject` 声明 `tools`、`commands`、`workingDirectory`、`subagents` 四个必需服务；`jobs`、`userQuestions`、`agents` 等可选能力一律经 `ctx.get(name)` 读取（返回 `undefined` 而不抛错）。
- **理由**：Cordis 在插件读取**未注入**服务时直接抛错，连 `ctx.foo !== undefined` 的守卫也会抛——这是实机冒烟第一轮的真实故障（`cannot get property "workingDirectory" without inject`）。可选能力缺失时应降级（对话式确认、follow-up 通知），不应让插件整体不可用。
- **影响**：缺少 `subagents` 或 `workingDirectory` 的 profile 不会激活本插件（能力上本来也无法运行）；缺少 `jobs` 时退化为直接 follow-up 通知，缺少 `userQuestions` 时退化为 `confirm_workflow` 对话确认。

## D15 修订缓存：导入白名单 + 「首次真实写」关闭

- **决策**：`amend_workflow` 把前代 journal 中**可缓存**的四类记录（`ask/result`、`world/result`、`files/result`、`git/result`）带 `from=<前代 run id>` 导入新 run 的 journal；重放按 kind+key 命中。修订 run 里第一次**真实执行** `world.run` 后，带 `from` 的记录一律不再应答（`excludeInherited`），转为现场执行；本次修订自己产生的记录仍可复用。`report`/`log`/`phase`/`artifact` 属前代自己的投影，不导入。
- **理由**：PRD FR-326 要求「首个 live 写动作后缓存关闭」，但「哪些 ask 读过/跑过世界」无法在不改造子代理工具面的前提下观测。以「首次真实 `world.run`」为开关是同一时刻的可观测代理，且**偏保守**：宁可多花一些 token，也不复用描述旧世界的答案。
- **影响**：修订比 PRD 的理论最优略贵（纯答复型 ask 也会在写动作后转为现场）；未导入 hole/fill（生效脚本本身已含补体）与 artifact 版本（版本按 run 计）。
- **替代方案**：给每个 ask 记录其子代理是否触碰世界——需要子代理工具面埋点，留给加固里程碑。

## D27 补洞体的静态检查（9011 / 9012）

- **决策**：`fill_workflow_hole` 在拼接前跑两项检查：① body 中引用的名字若在脚本里声明于洞**之后**（变量、函数、类），报 **9012**；② 拼接后的 manifest 若出现本次 run 未携带的 `model()` id，报 **9011**（提示用 amend 重开 run）。两项失败都返回与编译失败相同的形状：诊断锚定到 fill 文件、**不拼接**、洞保持等待。
- **理由**：AC-504.6 与 FR-220–223 要求补洞体只能使用洞之前绑定的值、模型集合不得在补洞时扩张。函数提升让 TS 不会报「先用后声明」，静态检查必须自己做；模型检查放在编译成功后比对 manifest，零额外解析。
- **影响**：补洞体的行号锚定在 fill 文件（诊断读起来指向作者刚写的文件）；循环内同名 hole 的逐轮执行仍靠运行期，不在本次静态检查范围。

## D26 修订缓存的失效传播（AC-503 操作二）

- **决策**：修订运行时若某个 ask 的「名字+序号」命中旧 journal、但文本哈希不同，就把缓存标记为关闭——**此后所有 ask 一律活跑**（即使文本未变），世界读与文件读的缓存同样关闭。
- **理由**：ask 文本变化意味着修订可能走不同分支，下游即使文本相同也可能读到不同上下文；PRD 的 AC-503 操作二明确要求「全部下游 ask 同样失效」。关闭时机与既有的「首个 live `world.run` 关闭缓存」（D15）一致，实现只需一个布尔位。
- **影响**：改一条 ask 的代价从「一条活跑」变成「该 ask 及其之后全部活跑」，更保守但可预期；未改任何 ask 的修订（如只改变量注释）仍全部命中缓存，有对照测试。
- **未覆盖**：AC-503 操作三（子代理写工作区后旧缓存转活跑）——宿主没有把子代理的工具调用暴露给插件，无法判定「写过工作区」；当前只在脚本自己的 `world.run` 处关闭缓存。

## D16 escalation：全局子代理工具 + child→ask 绑定

- **决策**：在插件里全局注册 `escalate_workflow_question`（子代理调用）与 `resolve_workflow_question`（主 agent 调用）。每次 `ask` 创建一个子代理会话，创建后立刻把 `childId → {runId, agentName, signal, questions}` 写进 `AskRegistry`；工具按 `exec.agent.id` 查绑定，非工作流子代理调用会得到明确拒绝。升级次数计在绑定上：前 3 次挂起等答复，第 4 次直接返回「按最佳判断继续」。答复经 `ResolveWorkflowQuestion` 解析一个 promise，其文本原样成为子代理的工具返回值；停止 run 时拒绝所有未答问题。
- **理由**：DSH 没有「子代理向父会话提一个阻塞问题」的原生原语，唯一能让答复**逐字**进入子代理工具结果的方式就是给它一个会一直挂着的工具。工具注册在插件根上下文（而不是 `agent.ctx`）是为了避开「子代理开始跑但工具尚未注册」的竞态；代价是主 agent 的工具表里也多一个它不该用的工具，用拒绝文案把边界说清。`timeoutMs` 设为 24h，避免宿主的工具超时策略把「不设超时」提前掐断。
- **影响**：`GetWorkflowRun` 的 `pendingQuestions` 为通知丢失时的兜底；待答问题不进 `userQuestions` 卡片（那是给人做选择的），而是 follow-up 通知给主 agent，由它决定回答还是 amend。
- **替代方案**：用问题卡片直接问用户——会把「脚本级决策」和「用户决策」混在一起，且子代理不是活根会话，卡片接口会拒绝；放弃。

## D17 保存工作流：主机中立的分隔符与两处存放位置

- **决策**：保存文件是「`/* dynamic-workflow` … `*/` 的 YAML 元数据块 + 脚本正文」；读取时同时接受参考实现的 `/* zcode-workflow` 标记。项目级写 `<workspace>/workflows/<name>.dwf.ts`（随仓库提交），全局级写 `<home>/.dsh/workflows/<name>.dwf.ts`（`DSH_WORKFLOW_HOME` 可覆盖，便于测试与多环境）。项目级同名遮蔽全局级。`create_workflow {saved}` 把保存的脚本体作为内联提交，落成一份草稿再运行。
- **理由**：PRD 固定的是「定界 YAML 块 + 脚本原文」这一形态，`zcode-` 前缀是参考实现的产品名；本引擎以 DSH 插件交付，写中性标记、读两种标记既守形态又不把另一产品的名字写进用户仓库。保存内容随内联提交落成草稿，避免把运行绑到用户仓库里可能被amend改动的文件上，也让全局（工作区外）的保存可用。
- **影响**：`saved` 运行结束后通知里的 `scriptPath` 是草稿副本而非保存文件；要改保存的脚本，改 `workflows/<name>.dwf.ts` 后重新按名运行（或直接 amend 该 run）。
- **替代方案**：直接以保存文件为 run 的脚本文件——全局保存位于工作区外，路径约束与「脚本随 run」都要放宽，收益不大，放弃。

## D18 试车台的命令确认

- **决策**：`eval_workflow_snippet` 一旦检测到片段含 `world.run`，先看设置里的确认方式：`dialog` 时用宿主问题卡片问用户；不可用或 `chat` 时拒绝执行，要求主 agent 显式带 `confirm_world_run=true` 再调。片段一律不落盘、不建 journal 文件、不注册 job；墙钟上限默认 60s、可调至 600s；返回值超过 256KB 直接失败。
- **理由**：FR-345 要求片段里的命令先经用户同意；试车台没有后台运行，无法用「批准后启动」的两阶段门控，用问题卡片或显式参数是最小可行且不丢确认语义的做法。
- **影响**：`chat` 配置下主 agent 必须自己先问用户，再带参数重调；片段内的 `run.id` 是 `dwfeval-` 一次性占位。

## D25 跨会话运行管理：持久化属主 + 强制确认

- **决策**：run 的 `state.json` 持久化 `ownerSession`（启动它的会话）。`amend_workflow` / `resume_workflow_run` / `fill_workflow_hole` 在操作前检查属主：
  - 另一会话**运行中**的 run → 直接拒绝（FR-330，不弹窗）；
  - 另一会话**已停/已完成**的 run → 先用问题卡片确认（FR-329.2），取消则不做任何事，确认卡不可用时明确拒绝并指引回属主会话；
  - **用户手动停下**的 run → 即使同会话也先确认（FR-329.1）；
  - 本会话自有、非用户停的 run → amend 免窗（FR-328），运行中也一样。
  - `stop_workflow_run` 不设门槛（停止永远是允许的）。
- **理由**：把安全边界放在工具入口，service 层保持可组合；确认复用创建 run 的问题卡片与 chat 兜底，行为一致。属主落盘后，进程重启也不丢归属。
- **影响**：跨会话操作在无法弹卡的宿主（子代理、headless）会被拒绝并提示回属主会话——这是有意的安全降级。`list_workflow_runs` 的快照带 `ownerSession`，便于主 agent 判断哪些 run 属于别的会话。
- **替代方案**：只在 UI 层提示不拦截（不安全），或为跨会话建一次性令牌（MVP 不需要）。

## D24 完成通知的报告协议呈现

- **决策**：`renderNotice` 检测 `return` 是否为 FR-267 的四字段报告形状（`conclusion` 字符串 + `findings`/`verified`/`notCovered` 数组）；是则按「结论 → 发现（`[severity] [status] where — what` + 证据行）→ 核实了什么 → 没覆盖什么」呈现，否则保持原始 JSON。artifacts 块按 `primary` 置顶并标注「primary 置顶」。
- **理由**：UI-506/AC-507 要求宿主按协议顺序呈现；检测形状而非强制脚本返回，保证裸返回仍可用（FR-266「返回值原样进入通知」在快照里保持）。主 agent 拿到的是可直接复述的四段文本，而不是一坨 JSON。
- **影响**：findings 最多渲染 50 条、verified/notCovered 各 30 条（截断，快照仍含全量）；字段缺失按空串/低严重度兜底，不拒绝。
- **替代方案**：在插件设置里开关「报告渲染」——MVP 不需要，形状检测已足够安全。

## D23 artifact 版本上限：拒绝第 17 版

- **决策**：同一 artifact id 最多保留 **16 个版本**；第 17 次发布**拒绝**该次调用（可被脚本 `catch`，不使整 run 失败），旧版本目录保留不动。
- **理由**：PRD 只给了 caps 表里的「16 versions/id」，未规定第 17 次的行为（OQ-3）。拒绝一个可捕获的 effect 与 FR-249 的「发布是 effect、失败可捕获」一致，比整 run 失败温和，也比静默滚动淘汰可预期。
- **影响**：脚本若要超过 16 版，需要换 id 或复用最新版；快照与面板只显示每个 id 的最新版。

## D22 FR-218（每阶段至少一 ask/world.run）不强制

- **决策**：`phase("…")` 的名字、独立语句、扇出内禁用、同名合并仍按 FR-216/217 强制；「每个阶段至少含一个 ask 或 world.run」**不产出编译诊断**，只作为作者合约里的建议。
- **理由（按输出质量与预期管理评估后定稿）**：
  1. `phase()` 是纯呈现标记（FR-215），强制与否**不改变任何输出结果**；它只影响确认窗那张图是否诚实。
  2. 字面强制会逼出「凑数调用」——作者为过编译加一句无意义的 `world.run("echo", [])` 或空 ask，成本和日志都变差，图反而更假。
  3. 它还会拒绝**交付阶段**：`phase("出报告")` 里通常只有 `artifact.*` / `report` / `return`，而这恰恰是用户唯一拿到的东西；PRD §2.3 的示例末阶段也只有 `return`，与规则文本自相矛盾。
  4. 因此强制是**净负收益**：不改善产出，却增加误伤与凑数。
- **影响**：确认窗会为只有脚本逻辑的 phase 也画节点（批准者可自行判断）；覆盖表 FR-218 记为**有意偏差**而非缺口。
- **若将来要强制**：应把判定改为「ask / world.run / artifact / report 任一算工作」，这样纯叙述阶段仍被拦、交付阶段合法，无需凑数；不建议加 `strictPhases` 开关，因为两种口径下的脚本不可互换。

## D21 确认窗的阶段箭头：数据流优先，结构性兜底

- **决策**：分析器在遍历时记录「绑定到 ask / world.run 结果的变量 → 产出它的 phase」，后续 phase 读到这些变量（含经属性访问、括号、`const y = fn(x)` 这类一等传递）时记一条 `from → to` 边。只要有至少一条数据流边，确认窗就只画这些边；一条都没有时退回源码顺序（相邻 phase 相连）并保留循环回边。循环体里的同名 phase 仍合并为一个节点。
- **理由**：PRD 要求「依赖来自脚本内数据流而非显式声明」（FR-1.12、UI-501），而顺序边在并发/独立阶段并存的脚本里会画出并不存在的依赖。数据流推断对直写脚本足够准；无法静态判定时退回顺序，至少不比旧行为差。
- **影响**：分支内定义的变量跨分支使用时，按**行号**归属 phase（词法近似的已知边界）；`if` 两分支各自标记时仍以「最近的前一个标记」归属，复杂词法嵌套下箭头可能偏保守。
- **替代方案**：完整作用域树 + 到达定义分析（更准但工作量大，留作后续）。

## D20 provider 韧性：分层 + 无限重试 + stopped:provider

- **决策**：模型侧错误在 `askSubagent` 内分层，脚本永不感知。瞬态（`RATE_LIMIT`/`SERVER`/`STREAM_CLOSED`/`TIMEOUT`/`TRANSPORT`，以及 message 里的 rate limit/overload/429/5xx/网络类）→ 换一个新子代理**无限重试**，指数退避 1s→30s（`DWF_PROVIDER_RETRY_MS` 可覆盖，供测试）；重试期间 run 仍为运行中，面板显示「等待 provider」，满 20 分钟恰发一次「无需行动」提示（`DWF_PROVIDER_STALL_MS` 可覆盖）。确定性（`QUOTA`/`ACCOUNT_QUOTA`/`INVALID_CREDENTIAL`/`NO_CREDENTIAL`/`MODEL_UNSUPPORTED`/`UNKNOWN_MODEL`/`NO_ADAPTER`/`AUTH` 及 401/403/余额/套餐类文案）→ 抛 `ProviderStopError`，整运行以 `stopped` 落定、`stopReason: provider`，通知带 `provider <code>：… 修法：…` 错误块。上下文超限 → 脚本可捕获的 `ContextLimit`。
- **实现要点**：provider stop 必须**穿透脚本的 `try`/`catch`**——runtime 在 `host.ask` 失败时记录 `providerStop`，落定前优先返回它，所以脚本即使 catch 也仍以 stopped 落定。重试换新子代理时会重新绑定 escalation。
- **影响/偏差**：未实现「随重试自适应降低并发扇出」（FR-351 的次要行为）；20 分钟提示的正文固定写「20 分钟」，测试用 `DWF_PROVIDER_STALL_MS` 缩短计时。
- **替代方案**：依赖 DSH LLM 层自带的 retry（`dsh-llm` 的 retry policy）不再重复实现——但 LLM 层重试次数有限且不改变 run 状态，无法满足「无限重试 + 面板等待标记 + 20 分钟提示」，故在子代理层再包一层。

## D19 运行面板：借用 client jobs 服务 + 带标签的 job 输出行

- **决策**：不做插件私有的 Host→Client 数据通道。运行面板注册在 `conversation.composer.dock`（输入框下方状态行），通过 Client 的 `jobs` 服务（`ctx.jobs.state` / `watchRows` / `observe` / `kill`）读取本会话那条 `kind=workflow` 的系统 job，并解析 Host 写入该 job 输出的**带标签行**：`[manifest] 阶段1|阶段2`、`[agent] 名字 状态`、`[artifact] id kind vN primary 字节 标题 路径`、`[preset] id kind {spec}`、`[report] 标签 {条目}`。面板折叠成一颗药丸（空闲显示「待运行」，运行中显示当前 phase，可停止），展开后是 phase 时间线、子代理卡片、artifact 清单（可复制路径）、仪表盘（metrics 数值块 / table 表格 / board 看板 / chart 折线）与 log 尾部。
- **关键实现约束**：客户端 Cordis 里 `ctx.get('jobs')` **不会**返回未声明的服务（实测 `hasJobs=false`），必须用 `ctx.inject(['jobs'], cb)` 延迟注入；延迟注入让设置面板在没有 jobs 服务的宿主里仍然可用。dock slot 的 `sessionId` 是可用的（`props.sessionId`），但面板仍保留「跨会话兜底」：原生 job 列表维持的 roster 里只要有本插件的工作流 job 就显示。
- **理由**：DSH 的 client 插件没有通用 Host RPC（Remote 需要生成的 typert 贡献），而 Web 路由带进程级凭证、普通 fetch 不可靠；jobs 是唯一的、被原生 UI 使用的实时通道。把结构化行写进 job 输出，既让原生 job 列表可读，又给面板提供数据，不需要新协议。
- **影响**：面板以 jobs 流为准（进程重启后旧的 job 消失，药丸回到「待运行」）；标签行格式是本 bundle 的私有契约（Host 写、Client 读）。
- **artifact 打开**：Host 把产物的**存储副本路径**（`.dsh-workflows/runs/<id>/artifacts/<id>/v<N>/…`，工作区相对）写进 `[artifact]` 行与快照；面板的「打开」用右侧栏资源导航 `ctx.sidebarRight.openResource('dsh-resource://file/session/<sessionId>/<path>')`，复用原生文件预览（Markdown/图片/PDF/Office 等按扩展名）。`sidebarRight` 同样经 `ctx.inject` 延迟注入，缺席时只隐藏「打开」按钮、保留「复制路径」。
- **实机暴露的两个时序缺陷（已修）**：① `[manifest]` 与首个 `[agent] busy` 早于后台 job 注册，被丢弃 → 服务侧增加进度缓冲，`attachProgress()` 在 job 就绪后回放，`announceManifest()` 补发阶段清单；② 脚本未 `await` 的 `artifact.markdown` 在 `run/settle` 之后才发布 → 运行时在落定前等待所有未决的 content 发布，产物与其 `[artifact]` 行不再丢失。
- **替代方案**：typert Remote（需要构建期代码生成）、自建 HTTP 路由（凭证问题）、在会话里写插件事件（会话格式限制）。均放弃。

## D14 启停语义：卸载式清理，数据保留

- **决策**：插件被禁用/移除时，已注册的命令与工具随 Cordis 上下文销毁立即消失；进行中的 run 标记 `stopped/interrupted`（进程退出亦然）；`.dsh-workflows/` 数据保留，重新启用后可经 `ListWorkflowRuns` 看到并按 `ResumeWorkflowRun` 继续。
- **理由**：DT 要求插件管理可开可关；不允许禁用后仍有后台模型开销。

## D27 确认窗：conversation.composer chain 接管 + 结构化 detail 标记

- **决策**：不再只把确认信息拼成长文本交给宿主问题卡片。Host 侧由 `engine/confirmation.ts` 生成结构化 `ConfirmationCard`，并把同一份卡片以 base64 编码追加到问题 `detail` 的可读 Markdown 之后，用 Markdown link-reference 定义（`[dwfconfirmation]: dwf-confirmation:v1:<base64>`）承载；Web Client 在 `conversation.composer` chain 以 `priority: -100` 注册自己的 composer，selector 只接管「单个 question + detail 含本插件标记 + 非只读 review」的请求，其余问题（含原生 plan-review/approval）交给原生 composer。弹窗用五层信息组织：任务概览、执行影响与权限、执行计划、执行详情、操作。
- **理由**：DSH 的 slot chain 是公开的插件扩展点，优先级低于原生提问 composer（0）即可在选举时先命中；`detail` 是 Host↔Client 已有且跨客户端持久化的承载字段，不需要新增 typert Remote 或私有 HTTP 路由。标记最初用 HTML 注释；实机发现 DSH 的 Markdown 渲染会转义原始 HTML，base64 会作为正文显示，因此改成 link-reference 定义（渲染器不显示定义，但原始 `detail` 仍可解析）。base64 避免脚本里的 `-->` 破坏注释，也避免把 JSON 直接暴露在降级 Markdown 里。富 UI 不可用时仍有可读 Markdown，D4 的「对话门控」语义没有被绕开。
- **影响**：确认问题新增第三个选项「请求修改」；`askConfirmation` 从字符串返回改为 `{ outcome, feedback? }`；`create_workflow` 新增 `purpose`；`phase(name, description?)` 新增可选说明；analyzer 增记 `commandSites` / `artifactSites` / phase `parallel` / 洞所属 stage。命令影响按命令名 + **字面量**参数保守推导，运行时参数明确标注不可预知；同一命令跨阶段混合读写时命令页签显示聚合风险，阶段明细仍按站点展示。
- **替代方案**：自建 Host↔Client Remote（需代码生成与协议版本管理，成本高）；把全部信息塞进 `intent: plan-review`（原生卡片只显示标题/两行摘要，且最多两个选项）；只优化 Markdown（无法提供页签、展开与固定操作区）。

## D28 命令菜单：Web 原生行 + Host 命令回退

- **原规则**：D3 让 Host 注册 `/workflow`，菜单行只有命令名与 description；文案是「动态工作流 · Dynamic workflow — 用 TypeScript 脚本编排子代理：…」一长串，和 DSH 原生命令（目标、计划、压缩、权限、导出等）的「图标 + 中文标题 + 英文别名 + 右侧短说明」不一致。
- **新决定**：
  - DSH 0.2.2-rc.5 只给 6 个 first-party 命令（`goal` / `plan` / `feedback` / `compact` / `permission` / `export`）按 `definitionId` 渲染图标、中文标题与别名；第三方 Host 命令的 descriptor 没有 label/icon 字段，`CommandUiRuntime` 又会在同名的 Host 命令与 client contribution 同时存在时抛冲突。因此 Web 入口改由 Client contribution 提供：`icon`（两源一汇的工作流图形）、`label: 工作流`、`name: workflow`（渲染器自动变成英文别名）、`description: 用脚本编排子代理`（8 字，右对齐）。
  - 同一个 Client 输入源接管 `/workflow <需求>`、空格 claim、命令 chip 恢复与附件拒绝；它不产生额外的菜单行（`candidates: []`、`showGroupTitle: false`），只在命令源没有匹配时回答。参数路径直接调用 `session.prompt` 发送与 Host 命令相同的作者指令；`test/client.test.mjs` 对 `dist/directive.js` 做逐字比对，避免两处文案漂移。
  - Host 侧新增 `menuEntry`（`auto` / `client` / `host`）：`auto` 在检测到 `webServer` 时交给 Web 客户端，否则保留 Host 斜杠命令；自定义 `commandName` 继续保留 Host 命令（原生行固定为 `/workflow`），`host` 可强制旧式行。Web 客户端启动时即注册原生行（默认可见）；命令目录探测只负责在确认存在同名 Host 命令（含旧版本没有 `definitionId` 的命令）时移除它，探测失败或挂起不再让整条命令消失；监听 `commands/change` 在热重载时重判。Host 每次启动后通过 `clientModules.rebuilt` 发布当前浏览器 bundle 版本，减少 Host/Client 两半热更新错位。菜单点选和裸 `/workflow` Enter 不直接发送：先把 `/workflow ` 写回输入框并聚焦（不弹提示文案）；带需求回车才提交，空格 claim 的空参数返回「请先输入工作流需求」。
- **理由**：Client contribution 是 DSH 公开 API 中唯一能给第三方命令提供图标、中文标题和别名的路径；Host 命令保留给非 Web 宿主与自定义命令名，保证 `/workflow` 仍能在 TUI/headless 使用。菜单行是纯展示层，参数与创作语义仍复用同一份 directive。
- **影响**：Web 下 `/workflow` 不再写 `command/run` / `command/done` 生命周期节点，启动表现为一条用户消息；非 Web 宿主与 `menuEntry: host` 行为不变。`dsh.client.inject` 增加 `dsh-client-ui-commands` 与 `dsh-client-ui-input-trigger`；设置面板从 6 项变为 7 项；`npm test` 85 项通过，`npm run typecheck` 通过。Web 原生行的实机视觉验收需要重启 App/重载行并刷新页面，尚未在本次会话完成。
- **替代方案**：给 DSH 上游提 `CommandDefinition.presentation`（0.2.2-rc.5 与 0.2.3-alpha.4 均无此字段）；用私有字段隐藏 Host 行（跨版本易碎，放弃）；只缩短 description（无法满足图标/中文标题/英文别名三项，放弃）。

### 2026-12-07 审查后的实现调整

- 以独立的斜杠输入源替代 `commandUi.register`。输入源复用 DSH 的菜单渲染器，避开 Host 命令与 Client contribution 的同名合并。只有当前会话的 Host 目录确认无同名命令及本插件定义时，输入源才提供 Web 菜单项。目录失败或超时期间暂缓显示，后续打开菜单可重试。
- `commands/change`、Agent 预设变更和连接重置会废弃旧目录探测。等待中的菜单查询立即转向新一轮探测，单次最多等待 3 秒。Host 目录接口不支持取消，迟到响应会被丢弃。点选只向编辑器返回带位置校验的文本替换，附件拒绝会保留草稿。
