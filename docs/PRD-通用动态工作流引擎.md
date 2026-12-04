# PRD：通用动态工作流引擎

## 摘要

本产品是一套可嵌入任意 agent 产品的通用动态工作流引擎：用确定性的 TypeScript 程序编排非确定性的模型会话。控制流、扇出、门控与汇总全由脚本代码表达；模型会话只在叶子节点上，其输出只能作为值流入编排、永不改写结构。脚本经严格编译检查（禁用不确定源），用户在确认窗批准 phase 图、命令集与脚本全文后，run 后台执行、自动通知，无需轮询。

终端用户得到可审计的运行面板、子代理提问应答、代码洞补写（hole）与结构化完成报告（结论→发现→核实→未覆盖）；宿主主 agent 得到创建、修订、补洞、保存、试车五个创作工具与随引擎分发的方法论文档（质量判断层）。

引擎由四层功能块组成：编排 API 与编译器（facade 全集与静态规则）；工具契约与运行时（journal 重放、修订缓存、状态机）；交互层（确认窗、面板与通知的最小协议）；方法论资产与三类适配层（LLM provider、shell 世界、宿主 UI）。run 可中途补洞生长、修订重启，已完成工作按缓存复用。

交付形态：引擎以「编排运行时＋工具层」交付，不绑定特定模型、provider 或界面；宿主实现最小 UI 协议即可承载，方法论文档随引擎同源同发。

> **术语约定（全文统一，权威定义见第 1 章 §1.5 术语表）**：引擎＝编排运行时与工具层（含编译器、journal 与缓存）；宿主＝承载引擎的 agent 产品；脚本＝作者提交的 TypeScript 编排程序；run＝一次执行实例。

## 目录

- 摘要
- 第 1 章 产品概览与概念模型
  - 1.1 产品一句话定位 · 1.2 设计公理：模型会话的四个性质 · 1.3 用户角色 · 1.4 使用旅程概览 · 1.5 术语表 · 1.6 核心概念模型（1.6.1–1.6.13） · 1.7 总体架构分层概览 · 1.8 开放问题 · 1.9 与后续章节的边界
- 第 2 章 编排 API（facade）规格
  - 2.0 本章范围与互引约定 · 2.1 facade 总览与设计不变式 · 2.2 子代理：`agent()` 与 `ask` · 2.3 `phase()`：阶段标注 · 2.4 `hole()`：类型化缺口与补洞契约 · 2.5 `world.run`：确定性门控 · 2.6 `files` 与 `git`：只读世界视图 · 2.7 `channel` 与 `future`：流式并发原语 · 2.8 `artifact` 与 `report`：交付与打捞 · 2.9 `log`、`run`、`args` · 2.10 最终 `return` 与报告协议 · 2.11 编译器与静态检查规则 · 2.12 需求与素材对照索引 · 2.13 开放问题 · 附录 A facade TypeScript 声明
- 第 3 章 五大工具契约与运行时行为
  - 3.0 本章范围与互引约定 · 3.1 工具层总则 · 3.2 `CreateWorkflow` · 3.3 `AmendWorkflow` · 3.4 `FillWorkflowHole` · 3.5 `SaveWorkflow` · 3.6 `EvalWorkflowSnippet` · 3.7 运行时层 · 3.8 样例走查 · 3.9 非功能需求 · 3.10 需求与素材对照索引 · 3.11 开放问题
- 第 4 章 端到端交互与 UI 规格
  - 4.0 范围、读者与约定 · 4.1 旅程总览 · 4.2 触发 · 4.3 提交与编译诊断循环 · 4.4 确认窗 · 4.5 后台运行与运行面板 · 4.6 escalation · 4.7 hole · 4.8 amend 与 resume · 4.9 完成通知与报告协议 · 4.10 终态处理 · 4.11 非功能需求 · 4.12 宿主 UI 最小协议 · 4.13 可选增强 · 4.14 亲历事实追溯表 · 4.15 开放问题
- 第 5 章 方法论文档资产、适配层与验收标准
  - 5.1 方法论文档资产 · 5.2 通用化适配层详表（5.2.1–5.2.4） · 5.3 非功能需求 · 5.4 验收标准 · 5.5 里程碑（M0/M1/M2） · 5.6 开放问题

# 第 1 章 产品概览与概念模型

> **素材依据**：本章以《dynamic-workflows SKILL.md》（下称「权威规格」，引用形如「SKILL.md §n」）为唯一权威规格；patterns.md、examples.md 为补充素材；另以一份真实示例脚本（`.zcode/workflow-drafts/AI-编码-CLI-选型调研.dwf.ts`，参考实现）与一次真实运行完整提炼的交互事实（§1.4 各【事实 n】条目）为交互基线。凡权威规格未定义而实现必需者，一律列入 §1.8 开放问题，不在正文中编造。
>
> **阅读对象与需求编号约定**（全书沿用）：读者是负责实现本产品的 AI agent。编号首段数字即章号，按章分两种记法：第 1 章（概览章）内部用点分式 `FR-1.<序号>`／`UI-1.<序号>`；第 2–5 章用无点分式 `FR-<章号><两位序号>`（即 `FR-2xx`/`FR-3xx`/`FR-4xx`/`FR-5xx`，交互/非功能/可选/验收需求同理冠以 `UI-`/`NFR-`/`OPT-`/`AC-`）。措辞语义：MUST＝必须实现并验收；SHOULD＝应当实现，偏离须给出理由；MAY＝可选。
>
> **参考实现说明**：正文一律以「引擎」（编排运行时与工具层的合称，含编译器、journal 与缓存）与「宿主」（承载引擎的 agent 产品）自称。以下观测值来自参考实现（zcode），仅作对照，不构成对任何宿主的约束：内联脚本落盘于机器所有、git-ignore 的草稿目录 `.zcode/workflow-drafts/`；run 产物位于 `.zcode/workflow-runs/`；run id 形如 `dwfrun-…`（形态规格未规定，见 OQ-1.4）；已保存工作流存于 `.zcode/workflows/<name>.dwf.ts`（项目级）与 `~/.zcode/workflows/`（全局级）。
>
> **id 形态声明（对原文的有意通用化）**：escalation 问题 id 前缀 `dwfq-`（SKILL.md §14）、hole 站点 id 形如 `hole#<十六进制>`（SKILL.md §16.7）、片段占位 id 前缀 `dwfeval-`（SKILL.md §16.6）均为权威原文以规范语气写明的形态。本 PRD 有意将其通用化为宿主可适配格式并默认保留原文形态；下文各处「参考实现前缀／参考实现观测」字样均应读作这一声明的标记，而非把原文形态降级为实现观测值。

## 1.1 产品一句话定位

**为任意 agent 宿主提供「用确定性程序编排非确定性模型会话」的动态工作流能力：脚本作者用 TypeScript 写编排，模型只长在叶子节点。**

三个支撑论断，每条落成需求：

- **编排是程序**：脚本是一段在引擎内确定性执行的 TypeScript——控制流、扇出、门控、汇总全部由代码表达，提交前经编译器静态检查。凡时间、随机、网络等不确定性原语（`Date.now()`、`Math.random()`、`fetch`、`fs`、`process`）一律编译失败，因为一个必须可重放的 run 不能含有它们（SKILL.md §16.3）。
- **模型是叶子**：模型会话仅由 `agent()`/`ask` 产生，位于编排图的叶子节点。模型输出只能作为「值」流入后续编排（插值进下一个 prompt、参与控制流分支），永远不能改写编排结构；运行期结构的唯一扩展点是 hole——由脚本作者补写代码，而不是由模型续写（FR-1.11）。
- **宿主无关**：引擎经三类适配层（LLM provider 适配器、shell/世界适配器、宿主 UI 适配器）接入任意 agent 宿主，不绑定特定模型、provider 或界面（可移植性 NFR 见第 5 章；宿主 UI 只有最小协议，见第 4 章）。

**FR-1.1** 引擎 MUST 提供「提交脚本 → 编译 → 用户确认 → 后台运行 → 完成自动通知」的完整能力面；运行 MUST 在后台进行，宿主与用户 MUST NOT 需要轮询（SKILL.md §13、§16.1）。

**FR-1.2** `agent()`/`ask` MUST 是脚本内产生模型会话的唯一入口；引擎 MUST NOT 向脚本暴露绕过它直接调用模型的原语（facade 全集见第 2 章附录 A）。

**FR-1.3** 脚本 MUST 编译于 `strict` 之下且不含 Node/Web API 原语；`Date.now()`、`Math.random()`、`fetch`、`fs`、`process` 的出现 MUST 构成编译诊断（编译规则全集见第 2 章；此处为概览级约束，依据 SKILL.md §16.3）。

**非目标**：引擎不替代宿主已有的单次任务委托能力——「该用单次委托还是工作流」的路由判断属方法论文档（仅显式点名工作流才启动 run），见第 5 章；引擎也不规定宿主面板的视觉样式，宿主只需满足第 4 章的最小协议。

## 1.2 设计公理：模型会话的四个性质

引擎的全部机制由四条对模型会话的经验事实推导而来。每条按「性质 → 推导机制 → 需求」展开。

### 公理一：贵而可并行

**性质**：一次模型会话有真实成本（时间与 token），而相互独立的会话可以同时进行。

**推导机制**：

1. 编排本身零模型成本：脚本逻辑（变量、控制流、模板拼接）是普通代码，不产生会话；会话只发生在叶子（FR-1.2）。
2. 并发是一等公民：不被 await 的扇出（`Promise.all` + `map`）与 `channel`/`future` 流水线让独立项同时推进；仅当下一步需要全部结果时才设 barrier（join）。共享同一子代理的 ask 按 FIFO 排队——那是为了「校准」（一致地评一整批），代价是串行，是作者的有意选择而非默认。
3. 已付成本可复用：修订脚本时，同名子代理按序字节一致的 ask 从记录中零 token 重放（「修订缓存」，FR-1.5，细节见第 3 章）。
4. provider 侧瞬态错误由运行时自适应重试，不进脚本视野；作者也不得自写重试循环（那是死代码）。

**FR-1.4** 引擎 MUST 并发执行相互独立的 ask 与 stage；`max_concurrency` MUST 仅作为并发上限存在且仅当用户要求限流时设置；运行时 MUST 面对限流/过载自适应调整扇出，而不是把 provider 错误抛给脚本（SKILL.md §16.1、§16.3）。

**FR-1.5** 修订（amend）MUST 按「同名子代理 + 按序字节一致的 ask 指令」匹配并导入前代已完成工作，命中者以记录结果零模型成本重放；缓存保持开放直至修订 run 中首个 live 写动作发生（失效规则精确语义见第 3 章；依据 SKILL.md §16.4）。

**FR-1.6** 运行时 MUST 无限次自动重试瞬态 provider 错误（限流、过载、网络错误、超时），期间不向脚本暴露任何异常；确定性 provider 错误（登录过期、模型不在套餐、配额上限）MUST 将 run 转 `stopped` 并附指明修复方式的 error 块（状态机见 FR-1.20；SKILL.md §16.3）。

### 公理二：上下文有限

**性质**：单会话的上下文窗口有限且按 token 计价；向一个会话塞入大量内容既贵又易失焦。

**推导机制**：

1. 结果类型化且窄：`ask<T>` 以脚本内 interface 生成 schema，属性上的 JSDoc 注释成为子代理实际读到的字段描述——这是最便宜的质量杠杆。结果要跨 schema 边界并被插值进下一个 prompt，宽结果双倍计费。
2. 传路径不传内容：子代理有自己的文件工具；把 4000 行文件字符串化进 prompt 是在为子代理本可自行读取的东西付费（「传路径不传内容」作为作者方法见第 5 章）。
3. 会话不嵌套：子代理不能再发起工作流；大子任务用更多子代理建模，避免上下文层层套娃。
4. 超限有明确出口：单个 ask 超出模型上下文（压缩后仍超出）抛 `ContextLimit`，是唯一可被脚本捕获的模型相邻错误，修法是拆小 ask。

**FR-1.7** `ask<T>` MUST 以脚本内 plain interface 的 T 生成 schema 并对答案做结构化校验；无类型参数时 MUST 返回子代理最终回复文本；JSDoc 属性注释 MUST 作为字段描述传给子代理（逐 API 行为规格见第 2 章；结构化输出的实现策略见第 5 章适配层）。

**FR-1.8** 子代理 MUST NOT 具有发起工作流的能力（无嵌套编排）；引擎 MUST 在适配层工具面上保证这一点（SKILL.md §2）。

**FR-1.9** 除 `ContextLimit`（ask 本身超出模型上下文，MUST 作为可捕获异常抛给脚本）之外，模型侧错误 MUST NOT 以异常形式进入脚本（SKILL.md §16.3）。

### 公理三：输出不受控

**性质**：模型的自由文本不可信也不稳定——它可能答非所问、虚构结构、声称做了没做的事。

**推导机制**：

1. 能用命令判定的事不问模型：`world.run` 执行真实命令，退出码作为返回值（而非异常）交付，脚本据它分支；「verified」只能来自独立复核或这里的退出码。
2. 结构编译期固定：phase 图、`world.run` 命令集、artifact id 集全部在编译期确定并进确认窗供用户批准；运行期任何模型输出都改不了它们。
3. 结构扩展的唯一出口是人写的 hole：模型可以提供「接下来该做什么」的答案（进 prompt），但下一个阶段的拓扑由作者补写代码。
4. 数据流可静态追踪：引擎靠读代码恢复依赖图——普通变量、模板插值、解构被精确追踪；把结果藏进容器或间接层会得诊断。确认窗里的 phase 依赖箭头正由此而来。

**FR-1.10** 引擎 MUST 提供确定性命令原语 `world.run`：命令名 MUST 为编译期字符串字面量（构成确认窗展示并获批准的命令集），非零退出码 MUST 作为返回值交付（rejection 仅保留给 spawn 失败、超时等「世界未应答」情形）；每次执行结果 MUST 记入 journal 并在重放时复用（SKILL.md §16.2、§5）。

**FR-1.11** 编排结构（phase 图、命令集、artifact id 集、模型声明集）MUST 在编译期完全确定并构成确认窗内容；运行期 MUST NOT 存在由模型输出驱动新结构的路径——结构扩展仅经 `FillWorkflowHole` 由作者提交（SKILL.md §15、§16.3）。

**FR-1.12** 引擎 MUST 对脚本做静态数据流追踪（普通变量、模板插值、解构、内联小助手），作为 phase 依赖图推断与相关诊断的依据；结果藏入容器或间接层 SHOULD 产生诊断（SKILL.md §7）。

### 公理四：口说无凭

**性质**：模型自称「已完成」「已验证」不可作为事实——让子代理给自己的工作打分，它打分是宽松的。

**推导机制**：

1. 一切已发生的事实入 journal：ask 结果、world 读、命令结果全部记录；重放按 journal 走而不是重新执行——「发生过」由记录背书，而非由复述背书。
2. 独立复核进报告协议：要紧的发现须由未参与的确认者或确定性命令复核，以 `verified`/`unconfirmed` 标签与严重度交付；未被复核的发现保留并标注，绝不静默丢弃。
3. 诚实有人格出口：persona 承载「绝不谎报核查」契约；子代理卡壳时 escalation，而不是造假或硬磨到轮次上限。
4. 展示层不撒谎：已记录的 report 条目重放不重复显示；正在重试 provider 的 run 显示「等待 provider」而不是失败。

**FR-1.13** 引擎 MUST 维护 per-run journal，记录全部已发生事实（ask 结果、world 读、`world.run` 结果、report 条目、phase 进出等）；重放与恢复 MUST 以 journal 为准（重放语义见第 3 章；存储布局见第 5 章）。

**FR-1.14** 完成与失败通知 MUST 按报告协议呈现：结论 → 逐条发现（每条含证据、`verified`/`unconfirmed` 标签、严重度）→ 核实了什么（verified）→ 没覆盖什么（notCovered）；primary artifact 置顶。协议形状定义见第 2 章，通知呈现规格见第 4 章。

**FR-1.15** 每个子代理 MUST 天然具备 escalation 通道（无需脚本开启）：提问仅挂起该子代理的该一问，兄弟子代理、脚本控制流与 run 状态照常；不超时，直至被回答或 run 被取消；应答原文 MUST 逐字成为该子代理该次调用的返回值；每个 ask 至多三次 escalation，第四次 MUST 以普通结果返回并告知子代理自行判断（SKILL.md §14）。

**FR-1.16** persona MUST 在 `agent()` 创建子代理时冻结，并叠加在宿主自身的子代理契约之上（引用 `path:line`、绝不报告未执行过的核查、如实说明未做到、卡壳即 escalation 而非造假）；persona 是可共享的值（子代理与其名字不是）；引擎 MUST NOT 提供运行中改写 persona 的 API（SKILL.md §2）。

## 1.3 用户角色

| 角色 | 是谁 | 关心什么 | 关键权限 |
| --- | --- | --- | --- |
| 终端用户 | 发起请求的人 | 结果、产物、进度 | 批准确认窗；回答 escalation；补 hole；停 run；保存工作流 |
| 宿主主 agent（兼脚本作者） | 宿主内承载对话的 agent 会话 | 设计子代理拓扑、写对脚本 | 加载方法论文档后提交/修订脚本；处理编译诊断；amend/resume |
| 子代理 | `agent()` 创建的独立模型会话 | 完成叶子任务 | 能力由 persona 与 ask 界定；可 escalation；不可嵌套编排 |
| run 拥有者 | 启动该 run 的宿主会话 | 跟踪与修复自己的 run | 可阻塞等待自有 run；amend/fill 免确认窗 |

**FR-1.17**（run 拥有权）本会话启动的 run，其 amend 与 fill MUST 免确认窗；被用户停止的 run、另一会话启动的 run、拟把子代理放到双方都未用过的 provider 上的 amend，MUST 强制确认窗；运行中的他人 run MUST 拒绝本会话的 amend 与 fill（快照查询仍可用）（SKILL.md §16.4；完整确认规则见第 3 章）。

## 1.4 使用旅程概览

一次完整使用分八个阶段。每条标注【事实 n】＝亲历交互事实（该次真实运行中已发生的行为）。UI 细节规格统一见第 4 章；本节只定概览级需求。

**① 触发**【事实 1】用户以斜杠命令或自然语言点名 workflow。宿主主 agent 先加载方法论文档（authoring contract），据此设计子代理拓扑，再提交脚本。

**② 提交与编译**【事实 2】脚本可提交内联 `script` 或文件路径 `path`（另有 `saved` 来源，见第 3 章）。编译失败时返回诊断列表并给出草稿文件路径，明确「未运行任何东西」；修复方式＝编辑该草稿文件后以 `path` 重新提交，不要重发内联全文。编译干净后自动进入确认窗。

**③ 确认窗**【事实 3】展示 phase 图（每个 phase 一个节点、依赖推断箭头）、将执行的命令集（`world.run` 命令名列表）、脚本全文。批准后 run 在后台启动，返回 run id 与脚本文件路径，并告知「完成会自动通知，无需轮询」。

**④ 运行中面板**【事实 4】phase 进度、子代理卡片（显示人性化名字）、log 流（叙述行）、report 条目随到随显（已记录，重放不重复显示）、artifact 卡片：file/markdown 发布后立即可打开，chart/table/metrics/board 是 `report(item, id)` 驱动的实时投影并跨重放存活。

**⑤ escalation**【事实 5】子代理卡壳提问 → 通知带 run id、子代理名、问题与证据、全局唯一 question id（前缀 `dwfq-`，原文规定形态——见章首「id 形态声明」）；仅该子代理在那一问上挂起，其余照跑；不超时，直到被回答或 run 取消；答复原文成为该子代理工具调用的返回值。

**⑥ hole**【事实 6】run 到达未填 hole → 通知带 site id（形如 `hole#十六进制`）、hole 名、类型契约 T、prompt（含运行时插值值）、草稿路径与行号、前后 phase 名。补洞＝提交一段代码体（内联或文件路径）；成功后同一 run 继续（run id 与 journal 不变），草稿被改写为生效脚本。

**⑦ 完成通知**【事实 7】最终 return 值 + 全部 reported items + artifact 清单（id/类型/版本号/primary 标记/字节数）；按报告协议（FR-1.14）呈现，primary artifact 置顶。失败（`errored`/`stopped`）的 run 同样送达已收条目（SKILL.md §10、§13）。

**⑧ 终态与后续**【事实 8、9、10】终态恰为四值：`completed`（脚本返回）/`errored`（脚本自身失败；拒绝原样重放——resume 会同样失败；指引编辑脚本文件后以 `path` 调 amend）/`stopped`（可原样 resume；stop 原因枚举 `user`＝用户停、`model`＝宿主 agent 停、`interrupted`＝宿主进程退出、`provider`＝确定性模型侧错误，附 error 块指明修复）/`superseded`（被 amend 取代，不发通知）。运行中可修：amend 一次调用完成「打停前代 → 导入已完成工作 → 以修订脚本重启」；缓存命中＝同名子代理按序字节一致的 ask。run 卡在 provider 重试上超过 20 分钟，发一次「等待 provider」提示。

概览级需求：

**UI-1.1** 编译失败响应 MUST：逐条给出 `{文件}:{行}:{列} {消息}` 格式的诊断（消息文案由实现自定义）、给出草稿文件路径、明示未运行任何东西；修复指引 MUST 为「编辑该草稿后以 `path` 重新提交，不要重发内联全文」。

**UI-1.2** 确认窗 MUST 展示 phase 图、`world.run` 命令集与脚本全文；批准后 MUST 返回 run id 与脚本文件路径，并告知完成自动通知、无需轮询。

**UI-1.3** 运行面板 MUST 提供：phase 进度、子代理卡片、log 流、report 条目随到随显、artifact 卡片（CONTENT 类发布即可打开；PRESET 类为实时投影）；重放 MUST NOT 重复显示已记录条目。

**UI-1.4** escalation 通知 MUST 含 run id、子代理名、问题与证据、question id；应答交互 MUST 满足 FR-1.15 的语义。

**UI-1.5** hole 通知 MUST 含 site id、hole 名、类型契约 T、含运行时插值值的 prompt、草稿路径与行号、前后 phase 名。

**UI-1.6** 完成/失败通知 MUST 含：最终 return 值、全部 reported items、artifact 清单（id、类型、版本号、primary 标记、字节数），并按报告协议顺序呈现、primary artifact 置顶。

**UI-1.7** `errored` 通知 MUST 指引「编辑通知所列脚本文件后以 `path` 调 amend」；`stopped`（`provider`）MUST 附指明修复方式的 error 块；等待 provider 超过 20 分钟 MUST 恰发一次「等待 provider」提示。

**FR-1.18** 五个作者工具（`CreateWorkflow`、`AmendWorkflow`、`FillWorkflowHole`、`SaveWorkflow`、`EvalWorkflowSnippet`）在方法论文档未于本会话加载时 MUST 拒绝执行；唯一豁免是按名运行已保存工作流（SKILL.md 开篇、§16.1）。

**FR-1.19** 补洞成功 MUST 保持 run id 与 journal 不变（同一 run 继续），并以生效脚本改写草稿文件（SKILL.md §16.7）。

**FR-1.20** 终态 MUST 恰为 `completed`/`errored`/`stopped`/`superseded` 之一，语义如上；`errored` MUST 拒绝 resume；`superseded` MUST NOT 发送通知（SKILL.md §13；状态机与各态允许的操作见第 3 章）。

**输入→输出示例（编译诊断）**：提交内联脚本，其中扇出 `map` 内写了两次字面量 `agent("auditor")`——

```text
输入：script = "…items.map((i) => agent(\"auditor\").ask<Verdict>(`Judge ${i}`))…"
输出：诊断列表：
  draft-ai-编码-cli-选型调研.dwf.ts:12:9 子代理名 "auditor" 在同一 run 内必须唯一
  ……（每条一行，格式 {文件}:{行}:{列} {消息}）
  草稿文件：.zcode/workflow-drafts/….dwf.ts（参考实现路径形态）
  本次未运行任何东西；请编辑上述草稿后以 path 重新提交。
```

## 1.5 术语表

| 术语 | 英文/符号 | 定义 |
| --- | --- | --- |
| 引擎 | engine | 本产品：编排运行时与工具层的合称（含编译器、journal 与缓存） |
| 宿主 | host | 承载引擎的 agent 产品（CLI、桌面等），经三类适配层接入引擎 |
| 方法论文档 | authoring contract | 随引擎分发的编排方法与质量判断层；作者工具的加载门槛（资产清单见第 5 章） |
| 脚本 | script | 作者提交的 TypeScript 编排程序 |
| 草稿 | draft | 内联脚本提交后落盘的文件；后续修订以 `path` 针对它（参考实现：`.zcode/workflow-drafts/`） |
| 生效脚本 | effective script | 原脚本拼接全部已填 hole 体之后的形态；重放、amend、保存都以它为准 |
| 已保存工作流 | saved workflow | 带元数据（name/description/whenToUse/args）存盘、可按名重跑的脚本 |
| run | run | 脚本的一次执行实例 |
| run id | `run.id` | run 的全局唯一标识；amend 铸新 id 并记录 `run.resumedFrom` |
| run 拥有者 | run owner | 启动该 run 的宿主会话 |
| 终态 | terminal state | `completed` / `errored` / `stopped` / `superseded` |
| stop 原因 | stop-reason | `user` / `model` / `interrupted` / `provider` |
| resume | `ResumeWorkflowRun` | 按原脚本与 journal 原样恢复一个 `stopped` 的 run |
| amend | `AmendWorkflow` | 以修订脚本（或仅改设置）取代现有 run，并导入其已完成工作 |
| supersede | superseded | 被 amend 取代的 run 的终态；不发通知 |
| 子代理 | subagent，`agent()` | 独立模型会话；上下文跨 ask 累积；名字是 run 内唯一身份与缓存键 |
| ask | `ask<T>()` | 交给子代理的一个叶子任务回合 |
| Node | `Node<T>` | 一次 ask 的 pending 结果，PromiseLike，可 await 或进 `Promise.all` |
| 类型化结果 | typed result | 以脚本内 interface 为 T 的 ask 答案，经 schema 校验；JSDoc 即字段描述 |
| persona | persona | 子代理创建时冻结的人格与配置（`system`/`model`/`budget`）；可共享的值 |
| 模型声明 | `model()` / `ModelRef` | 编译期字面量声明的模型；运行期只能在声明的 ModelRef 间路由 |
| subagent_model | `subagent_model` | run 级子代理默认模型（`providerId/modelId` 或裸 id，可带 `$reasoningLevel`） |
| 搜索预算 | `budget.webSearch` | 每 ask 的 `WebSearch` 次数上限；默认 128、上限 1024、整数 |
| phase | `phase("…")` | 呈现用的命名阶段；确认窗节点与面板进度的单位 |
| phase 图 | phase graph | 由静态数据流推断的 phase 依赖图，展示于确认窗 |
| hole | `hole<T>()` | 作者预留的类型化代码缺口；运行到达时挂起该分支等作者补写 |
| site id | `hole#…` | hole 站点标识（参考实现由 hole 名派生，形如 `hole#21b40fca`） |
| 补洞 | fill，`FillWorkflowHole` | 提交 hole 代码体；成功后同 run 继续、草稿改写为生效脚本 |
| tail hole | tail hole | 以 `return await hole<T>(…)` 结尾的脚本尾部缺口；脚本随之逐步生长 |
| artifact | `artifact.*` | 用户打开的产物。CONTENT（`file`/`markdown`，异步、可 catchable 拒绝）与 PRESET（`chart`/`table`/`metrics`/`board`，同步声明） |
| primary | `primary: true` | run 的交付物标记；至多一个 id；完成卡片、面板与通知以其置顶 |
| 版本 | version | 同一 id 重复发布铸造下一版本并保留旧版本 |
| dashboard | dashboard | 由 `report(item, id)` 驱动的 PRESET 投影面；声明一次、随 report 增长、跨重放存活 |
| report 条目 | `report(item[, id])` | 随到随发的中间结果；记录制（重放不重复显示，失败也随通知送达） |
| log | `log(…)` | 面向观看者的叙述行 |
| journal | journal | run 全部已发生事实的记录；重放、恢复与缓存导入的唯一事实源 |
| 重放 | replay | 按 journal 复现已发生步骤而不重新执行 |
| world | `files` / `git` / `world` | 脚本对工作区的只读视图与命令执行面 |
| world.run | `world.run(cmd, args)` | 确定性命令门控；命令名编译期字面量；退出码是返回值；结果记录 |
| world 读缓存 | world-read cache | `files.*`/`git.*`/`world.run` 的结果记录；重放直接取记录值而不重读 |
| 修订缓存 | amend cache | amend 导入的前代已完成工作；命中＝同名子代理按序字节一致的 ask |
| 编译诊断 | diagnostic | 形如 `{文件}:{行}:{列} {消息}` 的编译失败条目；诊断即未运行任何东西 |
| facade | facade | 编译器据以检查的 API 声明基线（第 2 章附录 A 照录全文） |
| 确认窗 | confirmation window | 批准 run 的用户门控：phase 图 + 命令集 + 脚本全文 |
| escalation | escalation | 子代理向作者/用户上抛的阻塞性提问；question id 全局唯一 |
| provider 错误 | provider error | 瞬态（自动重试）/确定性（转 `stopped`）模型侧错误；不进脚本视野 |
| ContextLimit | `ContextLimit` | ask 超出模型上下文（含压缩后）；唯一可被脚本捕获的模型相邻错误 |
| 报告协议 | report shape | `conclusion`/`findings`（证据+标签+严重度）/`verified`/`notCovered` |
| 试车 | `EvalWorkflowSnippet` | 同步编译并运行小片段、不留任何持久化的测试台 |

## 1.6 核心概念模型

概念之间的关系：

```text
script ──编译──▶ run ──执行──▶ subagent ──ask──▶ 模型会话（叶子）
  │               │               │
  │               │               └─ persona / model / 搜索预算（创建时冻结）
  │               ├─ journal：一切已发生事实（重放、恢复、缓存导入的依据）
  │               ├─ phase：呈现单位（确认窗节点、面板进度）
  │               ├─ hole：类型化缺口；fill 后并回 script 成为生效脚本
  │               ├─ report 条目 ──投影──▶ dashboard（PRESET artifact）
  │               └─ artifact：CONTENT（file/markdown）+ PRESET（chart/table/metrics/board）
  └─ world 读缓存：files/git/world.run 结果记录
```

### 1.6.1 script（脚本）

作者提交的 TypeScript 程序，是编排的静态与权威描述。编译期即确定 phase 图、命令集、artifact id 集与模型声明集（FR-1.11）。内联提交先落盘为草稿再编译，响应无论成败都给出草稿路径【事实 2】；run 永远记得自己的脚本文件（完成/失败通知给出该路径，快照以 `scriptPath` 呈现），因此修订永远是「编辑该文件 + `path` 重提交」。生效脚本＝原脚本拼接已填 hole 体，是 resume 重放、amend 修订与保存的基线【事实 6】。

**FR-1.21** 引擎 MUST 为每个 run 记住其脚本文件路径（内联来源落盘草稿），并在通知与快照中可得；`path` 提交的字节与已运行脚本完全一致时 MUST 拒绝（`script_unchanged`）且不停止、不创建任何 run（SKILL.md §13、§16.4）。

### 1.6.2 run（运行实例）

脚本的一次执行。一切可观察状态——phase 进度、子代理卡片、log 流、report 条目、artifact、待答问题（pendingQuestions）、待填 hole——都是 run 的投影。run 在后台执行，完成自动通知【事实 1、3】。

**FR-1.22** run id MUST 全局唯一且可从通知与工具调用中引用；amend MUST 铸造新 id 并以 `run.resumedFrom` 指向被取代的 run；`ResumeWorkflowRun` MUST 保持原 id（SKILL.md §16.2、§16.4）。

### 1.6.3 subagent（子代理）

`agent()` 创建的独立模型会话：每次调用都开一个新的空会话，要共享就共享返回值。上下文跨 ask 累积——同一子代理再被问，前几轮所学仍在，这是循环便宜的原因；同一子代理上的并发 ask 按 FIFO 排队（串行是校准的代价）。名字是 run 内唯一身份（字面量重复编译失败、运行期计算重复使 run 失败），也是修订缓存匹配的键；匿名总是合法且永不复用缓存。所有子代理工具面相同，能做什么由 ask 说了算（如「不得编辑任何文件」写进 ask）。

**FR-1.23** 子代理名 MUST 在 run 内唯一；引擎 MUST 保证同一子代理上的 ask 按发出顺序 FIFO 执行（SKILL.md §2、§16.2）。

### 1.6.4 ask（叶子任务）

一次叶子任务回合：把一段指令交给子代理，返回 `Node<T>`（PromiseLike）。带类型参数时答案是经 schema 校验的 T 值；不带时是最终回复文本（FR-1.7）。ask 是 journal 的基本记录单位，也是修订缓存的匹配单位（按序字节一致，FR-1.5）。ask 的失败（逻辑性失败）可被脚本捕获——如结果校验不过、门控未过——每个 item 一试、代价一个 item（SKILL.md §7、patterns #8）。

### 1.6.5 persona（人格）

子代理创建时冻结的人格与配置（FR-1.16）：`system`（角色与判断标准，应承载宿主子代理契约，把「怎么做才算诚实」写死）、`model`（该子代理的模型覆盖）、`budget`（搜索预算）。persona 与子代理是两类东西：persona 是可共享的值（多个子代理共用一份角色定义），子代理与其名字不是。

### 1.6.6 模型与搜索预算

模型声明 `model(id)`（编译期字符串字面量，可写 `providerId/modelId` 与 `$reasoningLevel`）产出 `ModelRef`；脚本运行期只能在已声明的 ModelRef 之间路由（按路由子代理的类型化键查表），不能运行期发明新模型。子代理级 `persona.model` 覆盖 run 级 `subagent_model`；跨 provider 的模型必须写全名且仅当用户点名——擅自把子代理挪到另一 provider 是另一张账单，引擎以确认窗把关（FR-1.17）。搜索预算：每 ask 默认 128 次 `WebSearch`，上限 1024、整数；预算耗尽后 `WebSearch` 拒绝，子代理以已有信息收尾——结果里暗示搜索被截断时必须告诉用户，需要更多就 amend 加大预算。

**FR-1.24** 搜索预算 MUST 默认 128、可设上限 1024（整数）；预算耗尽 MUST 拒绝后续 `WebSearch` 并让该 ask 以已有信息收尾；结果暗示搜索被截断时 MUST 上报用户（SKILL.md §2；预算映射见第 5 章适配层）。

### 1.6.7 phase（阶段）

呈现用的命名阶段：不启动、不等待、不返回任何东西（presentation only）。标记是编译期字面量，词法地覆盖其后所在代码块（含嵌套块与内联助手）；两个同名标记是同一个 phase——循环体因此一框到底，不随轮次膨胀。每个 phase 必须至少含一个 ask 或一次 `world.run`，纯脚本逻辑不配开阶段；标记不得放进并发扇出回调。phase 图由静态数据流推断（FR-1.12），是确认窗的节点、运行面板的进度（SKILL.md §8）。

### 1.6.8 hole（类型化缺口）

作者预留的代码位，三种形式（纯缺口 / 带体缺口 / prompt+体）。名字是 phase 名级别的呈现物，至多 128 字符，在全部 hole 与 phase 标记间唯一；`T` 是补体被检查的类型契约；prompt 是把运行时值带给作者的唯一通道。运行到达未填 hole 时该分支挂起、通知作者【事实 6】；其余照跑。补体在 hole 位编译、看得见其前声明的全部绑定、看不见其后；可以再开自己的 hole。填一次，每次到达都跑（循环/助手中的 hole 填一回、每轮执行）；禁止放进 fan-out 回调。补体只能使用 run 启动时已声明的模型。成功后同 run 继续、草稿改写为生效脚本（FR-1.19）。

### 1.6.9 artifact（产物）

用户打开的东西：卡片随 run 展示、run 终了后保留。两类（FR-1.11、第 2 章详规格）：CONTENT（`file`/`markdown`）是效果——异步、解析为 `{id, version}`、可 catchable 拒绝（文件缺失、越出工作区、超上限、宿主无产物存储），字节在发布时拷贝；PRESET（`chart`/`table`/`metrics`/`board`）是声明——同步、void，由 `report(item, id)` 驱动。id 是编译期字面量（`[A-Za-z0-9_.-]`，至多 64 字符），一个 id 只属一种 kind；重复发布铸新版本并保留旧版；`primary: true` 至多一个 id（一旦设定，后续版本沿用）。上限：每 run 32 个 id、每 id 16 个版本、单文件 20 MiB、单 markdown 256 KB、标题 120 字、描述 500 字。

### 1.6.10 report（进度条目）

随到随发的中间结果：发布即时上屏【事实 4】，记录制——resume 不重复显示，且 errored/stopped 的 run 也随通知送达（抢救语义：run 死在第十二项，前十一项的成果不丢）。条目必须 JSON 可序列化（函数、类实例、Date、promise 是编译错误）。上限按 run 计、超限失败整个 run：65,536 条、单条序列化 1 MiB、累计 1 GiB。带 artifactId 的条目双落：进 run 结果，同时成为该 PRESET 的一个点/行/牌值；tag 指向不存在的东西或指向 file/markdown 则失败整个 run。

### 1.6.11 dashboard（仪表盘）

为「盯着 run 的人」准备的投影面：声明一次（顶层）、随 report 增长、跨重放存活【事实 4】。一个 report 调用喂两个面（结果列表 + 投影）。适用判断属作者方法论：run 有值得边跑边看的状态才声明，跑完才有人看的 run 不需要（见第 5 章）。

### 1.6.12 journal（日志簿）

run 全部已发生事实的记录（FR-1.13）：ask 的结果、world 读、`world.run` 结果、report 条目、phase 进出、hole 等待点等。它支撑三件事：resume 按记录值重放（ask 不重问、读不重读、命令不重跑）；amend 导入已完成工作（修订缓存，FR-1.5）；面板「已记录、重放不重复显示」【事实 4】。存储介质与格式规格权威原文未定义——见开放问题 OQ-1.1：第 5 章 FR-531 定义语义与持久性要求，物理格式与位置在 5.6-Q2 收敛。

### 1.6.13 world 读缓存

`files.*`、`git.*` 与 `world.run` 的每次结果都记录；恢复的 run 拿到与当时相同的答案，而不是重新读一遍世界。与修订缓存的联动是关键不变量：修订导入的缓存保持开放，直到修订 run 里出现第一个 live 写动作（live 子代理写工作区，或 live `world.run` 执行）——从那一刻起，缓存的世界读与「读过/跑过世界」的 ask 描述的已是一个不再存在的世界，因此全部转 live 重跑；只「答复过」的 ask 继续命中缓存（SKILL.md §16.4）。

**FR-1.25** world 读 MUST 记录并在重放时返回记录值；修订缓存 MUST 在修订 run 的首个 live 写动作（子代理写或 live `world.run`）后对世界读与相关 ask 失效，其余 ask 继续命中（精确规则见第 3 章）。

## 1.7 总体架构分层概览

```text
┌ 脚本作者视角 ─────────────────────────────────────────────┐
│ L1 编排 API 与编译器：facade API + 静态规则 + 数据流追踪      │→ 第 2 章
│ L2 作者工具契约：CreateWorkflow / AmendWorkflow /           │
│    FillWorkflowHole / SaveWorkflow / EvalWorkflowSnippet    │→ 第 3 章
├ 用户视角 ─────────────────────────────────────────────────┤
│ L3 确认（用户门控）：确认窗内容、豁免与强制确认场景            │→ 第 3 章（规则）/ 第 4 章（交互）
│ L4 运行时：journal/重放/缓存、并发调度与 FIFO、provider      │
│    自适应重试、stall 提示、终态状态机、ChannelDeadlock 检测   │→ 第 3 章
├ 宿主集成视角 ─────────────────────────────────────────────┤
│ L5 三类适配层：LLM provider 适配器（会话循环、结构化输出、    │
│    搜索预算映射、模型路由）/ shell 世界适配器（world.run 与  │
│    只读视图执行边界）/ 宿主 UI 适配器（最小协议的实现面）      │→ 第 5 章（最小协议见第 4 章）
└──────────────────────────────────────────────────────────┘
```

- **L1 编排 API 与编译器**：脚本面对的全部 API（facade）与编译期规则。facade 声明即编译器基线——同一份常量喂给编译器，所见即所检（SKILL.md §16.2）；静态数据流追踪（FR-1.12）支撑 phase 图推断与诊断。逐 API 行为规格、编译规则全集与声明全文见第 2 章。
- **L2 作者工具契约**：五个作者工具的字段、语义与错误语义（编译诊断格式、`script_unchanged`/`fill_unchanged`/`hole_not_waiting` 等拒绝码），见第 3 章。
- **L3 确认**：确认窗是「用户批准」的唯一门控——phase 图、命令集、脚本全文（UI-1.2）。哪些调用免窗（本会话自有 run 的 amend/fill）、哪些强制（他人 run、被用户停的 run、跨 provider 模型）见 FR-1.17 与第 3 章；端到端交互见第 4 章。
- **L4 运行时**：journal 与重放、缓存（world 读缓存 + 修订缓存）、并发调度（FIFO、自适应扇出）、provider 重试与 stall 提示、终态状态机、channel 停滞检测（`ChannelDeadlock`/`ScriptStalled`）。见第 3 章。
- **L5 三类适配层**：引擎与外界的全部接缝——模型 provider（会话循环、结构化输出策略、搜索预算映射、模型路由）、shell/世界（`world.run` 与只读视图的执行边界）、宿主 UI（最小协议实现面）；存储布局（草稿目录/journal/产物）也在此层。见第 5 章。
- **横切资产**：方法论文档（authoring contract）不是附属文档而是产品的一部分——它是作者工具的加载门槛（FR-1.18）与质量判断层（拓扑设计、换人审读、确定性门控、流水线编排、报告协议），PRD 引用而不复述其全文；资产清单见第 5 章。

端到端走查（对应 §1.4 旅程）：用户点名工作流 → 主 agent 加载方法论文档并设计拓扑（L5 方法论资产）→ `CreateWorkflow` 提交（L2）→ 编译（L1）→ 确认窗（L3）→ 后台 run：journal 逐条记录、面板为 run 的投影（L4）→ escalation / hole 中途交互（L3/L4，通知经 L5 宿主 UI 适配器）→ 终态通知（L4）→ 需要时 amend/resume（L2/L4）。

## 1.8 开放问题

- **OQ-1.1** journal 的持久化介质与格式：权威规格只约定「记录并可重放」，未定义存储布局；参考实现以文件承载。→ 决策归属第 5 章：FR-531 定义语义与持久性要求，物理格式与位置在 5.6-Q2 收敛（实现前须产品拍板）；本章不另立决策点。
- **OQ-1.2** 未设 `max_concurrency` 时的默认调度上限与自适应节流的数值策略：规格只说运行时「面对 provider 错误自适应调整扇出」，具体策略未给出。
- **OQ-1.3** 完成通知中 artifact 清单的字段 schema（含「字节数」）：来自亲历交互事实【事实 7】，权威规格未逐字定义该清单形状；按【事实 7】实现。
- **OQ-1.4** id 的字面格式：question id（`dwfq-…`）、hole 站点 id（`hole#<十六进制>`）、片段占位 id（`dwfeval-…`）已由权威原文规定（见本章「id 形态声明」——PRD 有意通用化、默认保留原文形态，非开放项）；**仍开放的只有 run id 的形态**（唯一性作用域已定：全局唯一、可从通知与工具引用）。
- **OQ-1.5** 通知渠道形态（宿主内如何呈现通知、是否有 run 外提醒）：属宿主 UI 适配层，规格未定义通道；最小协议见第 4 章。

## 1.9 与后续章节的边界

| 内容 | 归属 |
| --- | --- |
| facade 逐 API 行为规格、编译器与静态检查规则全集、facade 声明全文（附录 A） | 第 2 章 |
| 五个作者工具的字段与错误语义、journal/重放/缓存的精确规则、终态状态机 | 第 3 章 |
| 确认窗、运行面板、各类通知的完整交互规格；宿主 UI 最小协议 | 第 4 章 |
| 方法论文档资产清单、三类适配层详表、存储布局、NFR、验收标准、里程碑 | 第 5 章 |

# 第 2 章 编排 API（facade）规格

> 本章是产品「动态工作流引擎」对**脚本作者**暴露的全部 API 的行为规格，以及脚本必须满足的编译器与静态检查规则。权威素材为 authoring skill 原文（`SKILL.md`）之 §16.2「The facade」与 §16.3「Rules the compiler and the analyzer enforce」，补充素材为 `patterns.md`、`examples.md` 与一份真实运行留下的示例脚本（参考实现路径 `.zcode/workflow-drafts/AI-编码-CLI-选型调研.dwf.ts`，走查见第 3 章 3.8）。文中「zcode」仅在标注**参考实现**路径/格式时出现，不构成对其他宿主的依赖。

## 2.0 本章范围与互引约定

**本章覆盖：**

- facade 全部 API 成员的逐个行为规格：`agent()` / `ask` / `model()` / `phase()` / `hole()` / `world.run` / `files.*` / `git.*` / `channel` / `future` / `artifact.*` / `report` / `log` / `run` / `args`（2.2–2.10）；
- 编译器与静态检查规则：把 §16.3 全部规则编号成 FR（2.11）；
- 附录 A：§16.2 的 facade TypeScript 声明**全文逐字照录**，作为实现基线。

**本章不覆盖（互引）：** 五个 authoring 工具（`CreateWorkflow` / `AmendWorkflow` / `FillWorkflowHole` / `SaveWorkflow` / `EvalWorkflowSnippet`）的字段表、错误语义与确认规则，journal 与重放、缓存键与失效、生命周期状态机、诊断格式与修复路径、provider 重试与 stall，见第 3 章；确认窗、运行面板、通知与报告协议的**呈现**规格见第 4 章；拓扑设计、换人审读、门控选型等写作方法论及各适配层（含 ask 结构化输出的实现策略）见第 5 章；概念模型、术语与设计公理见第 1 章。若总纲章节号调整，以章名为准。

**术语（沿用第 1 章 §1.5 术语表，全文统一）：**「引擎」＝编排运行时与工具层（含编译器、journal 与缓存）；「宿主」＝承载引擎的 agent 产品；「脚本」＝作者提交的 TypeScript 编排程序；「run」＝脚本的一次执行实例；「子代理」＝脚本经 `agent()` 创建的模型会话。

需求编号规则：`FR-2xx` 功能需求、`NFR-2xx` 非功能需求。每条以 MUST（必须）/ SHOULD（应当）措辞。呈现类交互（确认窗、面板、通知样式）统一归第 4 章 `UI-4xx`，本章不设 UI 编号。规格原文未规定而实现又必需的点，列入 2.13「开放问题」，不擅自编造。

**亲历交互事实落点对照**（十条事实的完整叙述见第 1 章 §1.4；此处逐条指明本章落点或归属章节）：

| # | 亲历事实 | 本章落点 | 交互/呈现归属 |
| --- | --- | --- | --- |
| 1 | 点名 workflow → 宿主先加载 authoring contract 再设计拓扑、提交脚本 | 机制不在本章 | 第 3 章 FR-301/302；方法论见第 5 章 |
| 2 | 内联/路径提交；编译失败返回诊断列表（`{文件}:{行}:{列} {消息}`）+ 草稿路径 +「未运行任何东西」；以 `path` 修复重提 | FR-277（修复路径）；机制保证 FR-269–273 | 第 3 章 FR-303–308 |
| 3 | 确认窗展示 phase 图、`world.run` 命令集、脚本全文；批准后后台启动并返回 run id | FR-216/217（phase 图可推断）、FR-227（命令集封闭） | 第 3 章 UI-301/FR-309；呈现见第 4 章 |
| 4 | 运行面板：子代理卡片显示人性化名字；log 叙述流；report 条目随到随显、重放不重复；file/markdown 发布即可打开；preset 是 report 驱动的实时投影并跨重放存活 | FR-203（卡片名）、FR-263（log）、FR-262（记录语义）、FR-254/259（投影语义）、NFR-203 | 呈现见第 4 章 |
| 5 | escalation 通知带 run id、子代理名、问题与证据、全局唯一 question id（前缀 `dwfq-`）；仅该子代理那一问挂起、其余照跑、不超时；答复原文成为该子代理工具调用的返回值 | FR-213（ask 运行语义） | 第 3 章 FR-362；呈现见第 4 章 |
| 6 | hole 通知带 site id（`hole#<十六进制>`）、洞名、类型契约 `T`、含运行时插值值的 prompt、草稿路径与行号、前后 phase 名；补洞成功后同一 run 继续（run id 与 journal 不变），草稿改写为生效脚本 | FR-221/222/225 | 第 3 章 UI-302/FR-332 |
| 7 | 完成通知 = 最终 return 值 + 全部 reported items + artifact 清单（id/类型/版本号/primary 标记/字节数） | FR-266（return 语义）、FR-251（版本）、FR-252（primary） | 第 4 章报告协议 |
| 8 | 终态语义：completed / errored（拒绝原样重放）/ stopped（`user` / `model` / `interrupted` / `provider`）/ superseded（不发通知） | 机制不在本章 | 第 3 章 3.7.4–3.7.5 |
| 9 | amend 一次调用完成「打停前代→导入已完成工作→以修订脚本重启」；缓存命中 = 同名子代理按序字节一致的 ask | FR-203（名字=缓存键）、FR-264（run.resumedFrom） | 第 3 章 3.3.3/FR-324 |
| 10 | provider 限流/过载自动重试不进脚本视野；卡住 20 分钟发一次「等待 provider」提示；报告协议「结论→发现（证据+verified/unconfirmed+严重度）→核实了什么→没覆盖什么」，primary artifact 置顶 | FR-276（provider 错误不进脚本）、FR-267（报告形状） | 第 3 章 3.7.3；呈现见第 4 章 |

---

## 2.1 facade 总览与设计不变式

### 2.1.1 API 面一览

| 组 | 成员 | 一句话职责 | 规格 |
| --- | --- | --- | --- |
| 子代理 | `agent()` | 创建一个保持上下文的子代理 | 2.2.1 |
| 子代理 | `Agent.ask<T>()` | 给子代理一个任务，得到类型化值或纯文本 | 2.2.2 |
| 子代理 | `model()` / `ModelRef` | 声明子代理可运行的模型 | 2.2.1 |
| 阶段 | `phase()` | 标注一个命名阶段（确认窗 phase 图的节点） | 2.3 |
| 生长 | `hole<T>()` | 类型化缺口：运行到达时向作者要一段代码体 | 2.4 |
| 世界 | `files.glob/read/grep` | 工作区只读视图（记录、可重放） | 2.6 |
| 世界 | `git.changedFiles/diff/status/log` | 工作树只读 git 视图（记录、可重放） | 2.6 |
| 世界 | `world.run` | 执行一条真实命令作为确定性门控 | 2.5 |
| 交付 | `report()` | 随运行发布中间结果（打捞 + 仪表盘数据源） | 2.8.4 |
| 交付 | `artifact.*`（4 preset + file/markdown） | 用户打开的产物卡片 | 2.8 |
| 交付 | `log()` | 面向用户的进度叙述 | 2.9 |
| 环境 | `run.id` / `run.resumedFrom` / `args` | 运行身份与入参 | 2.9 |
| 并发 | `channel<T>()` / `future()` | 阶段间流式传递与并发阶段 | 2.7 |

facade 的 TypeScript 声明全文见附录 A；每个脚本与片段都对照这批声明类型检查，且它们与编译器使用**同一份常量**（NFR-201）。

### 2.1.2 四条设计不变式

以下四条是 facade 全体成员共同服从的架构约束，由第 1 章的概念模型推导而来；各成员规格不得与之冲突。

- **INV-1 提交即定型。** 脚本在提交时即为最终形态：运行期只执行既定控制流，拓扑级的变化走补洞（2.4）或修订（`AmendWorkflow`，见第 3 章 3.3），不存在运行期改脚本的旁路。
- **INV-2 一切可重放。** 脚本不得含非确定性 API（FR-273）；`files.*`、`git.*`、`world.run` 的每次调用结果由引擎记录（FR-232/237），重启/续跑按 journal 重放（机制见第 3 章 3.7.1）。
- **INV-3 字面量封闭。** phase 名、hole 名、子代理名（字面形式）、`world.run` 命令名、artifact id 与 report tag 必须是编译期字符串字面量——因此用户在确认窗看到的 phase 图（FR-216）与命令集（FR-227）在批准时刻即封闭，运行不会执行用户没批准过的东西。
- **INV-4 世界只从门进。** 脚本环境内不存在 Node/Web API（FR-273）；对工作区与世界的一切读写 MUST 经 facade 的只读视图与 `world.run`，写文件是子代理的工作（FR-237）。

---

## 2.2 子代理：`agent()` 与 `ask`

### 2.2.1 `agent()`：创建与身份

- **FR-201 创建语义** `agent(name?, persona?)` 每次调用 MUST 创建一个**全新的空会话**；共享上下文的唯一方式是共享 `agent()` 的返回值（同一 `Agent` 值的多次 `ask` 在同一会话内继续）。在循环外提出 `agent()` 调用会把扇出变成队列——引擎无须（也不应）拒绝这种写法，但其后果（FIFO 串行）由 FR-207 定义。
  - 示例（独立 vs 共享，原文 §2）：
    ```ts
    // Independent: each judge sees only its own item. Runs concurrently.
    items.map((i) => agent(`judge-${i.id}`).ask<Verdict>(`Judge ${i.id}`));

    // Calibrated: one context sees every item in sequence. Asks on one subagent queue FIFO.
    const judge = agent("judge", "You rank consistently across a whole batch.");
    items.map((i) => judge.ask<Verdict>(`Judge ${i.id}`));
    ```
- **FR-202 名字唯一性** 一个运行内，任何两个子代理 MUST NOT 共享同一个非空名字。名字为**字面量**的重复 MUST 在编译期拒绝（诊断指名重复处）；名字为**运行期拼出**的重复 MUST 使运行失败（错误指名重复的名字）。匿名（不传 name）永远合法。
  - 示例（输入→输出）：
    - 输入：`items.map((i) => agent("judge").ask<Verdict>(...))` —— 扇出内固定字面量名。
      输出：编译诊断，指名该 `agent("judge")` 调用处「子代理名在运行内必须唯一」。
    - 输入：`` items.map((i) => agent(`judge-${i.id}`).ask<Verdict>(...)) ``，且两条 `i.id` 相同。
      输出：编译通过；运行时该 run 以「重复的子代理名 judge-x」失败。
- **FR-203 名字的双重身份** 非空子代理名同时是：(a) 运行面板上给用户看的**卡片名**；(b) 修订运行（`AmendWorkflow`）匹配缓存工作的**键**。引擎 MUST 保证二者一致；宿主与脚本作者 SHOULD 面向用户、以会话语言写名（如「代码评审员」，而非 `reviewer_2`/`节点3`），并跨修订保持名字稳定；匿名子代理 MUST NOT 复用缓存工作。缓存匹配算法（同名子代理 + 按序逐字节一致的 ask）见第 3 章 FR-324。
- **FR-204 persona 冻结** persona 在 `agent()` 创建时固定，运行期不可更改；接受 `string`（视为 system prompt）或 `AgentPersona` 形式。persona 叠加在**宿主自身的子代理通用契约**（引用 `path:line`、不谎报没跑过的检查、如实说做不到、卡壳即升级——内容见第 5 章的资产清单）之上，因此 persona SHOULD 只写角色与判断标准，不重复通用规则。persona 是值，可被多个子代理共享；子代理与名字不可共享（每次 `agent()` 都是新会话、新名字）。
  - 示例（examples #3 原样）：同一 persona 值喂给每文件一个的迁移子代理：
    ```ts
    const MIGRATOR = { system: `You migrate call sites from ${OLD_API} to the async ${NEW_API}...` };
    const migration = await agent(`migrator-${path}`, MIGRATOR).ask<Migration>(...);
    ```
- **FR-205 per-subagent model** `AgentPersona.model` 接受 `ModelRef | string`；省略时子代理 MUST 运行在该 run 的 `subagent_model` 上（未设则继承会话模型；工具字段规则见第 3 章）。字符串形式须为模型 id 字面量或 `providerId/modelId`，可附 `$reasoningLevel` 后缀（如 `"GLM-5.3$high"`）；`model(id)` 声明 `ModelRef`，其**实参必须是字符串字面量**（编译期要求），引擎 MUST 在运行启动（launch）时校验其可解析，不可解析则启动失败并指名该 id；`ModelRef` 值本身可在运行期按脚本逻辑挑选（路由模式：路由子代理给出类型化 key，代码映射到 `model()` 表，见 patterns.md #13 与第 5 章）。**跨 provider 限制**：裸模型名只在本会话 provider 内解析；切换到另一 provider 的模型 MUST 写全 `providerId/modelId`，且只在用户点名该模型时使用——工具层（`subagent_model` 字段与强制确认场景）见第 3 章。
  - 示例：`agent("judge", { model: "GLM-5.3-Flash" })`；或顶部声明一次、amend 只改一处：
    ```ts
    const MODELS = { light: model("GLM-5.3-Flash"), strong: model("GLM-5.3$high") };
    ```
- **FR-206 webSearch 预算** `AgentPersona.budget.webSearch` 定义**每次 ask** 允许的 `WebSearch` 调用数：MUST 为整数字面量，缺省 128，至多 1024。预算耗尽后，引擎 MUST 让 `WebSearch` 拒绝该子代理的后续搜索并令其**就地完成**（用已搜到的内容收尾）；该 ask 的结果 MUST 能反映「搜索被预算截断」。宿主 MUST 把预算触顶告知用户（与第 1 章 FR-1.24 同强度；SKILL.md §2 为祈使语气），并在用户要求更多时以 `AmendWorkflow` 提高预算（示例：`agent("scout", { budget: { webSearch: 512 } })`）。宿主环境无任何搜索工具时，预算条款按第 5 章 FR-512 退化为 no-op，不构成错误。
- **FR-207 ask 的 FIFO 排队** 一个子代理正忙时，发给它的后续 `ask` MUST 排队等待，先进先出；队列语义不引入额外失败。 SHOULD 注意：同一子代理上的 `Promise.all` 并不产生并行（队列串行），校准型评审正是利用这一点保持前后一致。

### 2.2.2 `ask`：一次任务

- **FR-208 签名** `ask<T = string>(instructions: string): Node<T>`（附录 A）。`Node<T> extends PromiseLike<T>`：调用即发出任务，可 `await` 单个结果，也可与其他 `Node` 一起进入 `Promise.all` 扇出（示例见 FR-201）。
- **FR-209 类型化结果与 schema 生成** 传类型参数时，`T` MUST 是脚本内以**普通 `interface` 或 `type` 别名**定义的类型（禁 `declare`，见 FR-271）。引擎 MUST 由该 TS 类型生成 JSON schema，并要求子代理的回答**按 schema 校验**为一个 `T` 值；校验不通过的处理属运行时行为（第 3 章），脚本视角表现为该 ask 可捕获地失败（FR-212）。结构化输出的实现策略（合成工具、校验、有界修复）见第 5 章适配层。
- **FR-210 JSDoc 即字段描述** 类型成员上的 JSDoc 注释 MUST 成为子代理实际读到的字段描述。这是整个 API 面上最廉价的质量杠杆；无 JSDoc 时子代理只能猜测字段含义。
  - 示例（输入→输出，原文 §4）：
    ```ts
    interface Finding {
      /** Workspace-relative path the problem is in. */
      path: string;
      /** One sentence: what is wrong, not how to fix it. */
      problem: string;
      /** How much it matters. Reserve "high" for data loss or a crash. */
      severity: "low" | "medium" | "high";
    }
    ```
    输入：如上带 JSDoc 的 interface 作为 `ask<Finding>` 类型参数。
    输出：schema 的 `severity` 字段描述为「严重度；只有数据丢失或崩溃才用 high」；子代理按此填值。若去掉注释，输出退化为其对 `severity` 的随意猜测。
- **FR-211 无类型参数返回纯文本** 不传类型参数（`ask(...)`，`T` 缺省 `string`）时，结果 MUST 是子代理的**最终回复文本**：不经 schema 校验、不承担结构。
- **FR-212 ask 的失败语义** 一次 ask 以**拒绝（reject）**收尾的情形限于：结果未通过 schema 校验、ask 超出模型上下文（`ContextLimit`，即使压缩后仍装不下；修法是拆小 ask）、以及宿主/引擎侧的会话失败。这些 MUST 可被脚本 `try`/`catch` 捕获（例：examples #3 对每文件 `try`/`catch`，一个坏文件只损失一个文件）。**provider 侧错误不在此列**：限流/过载/网络错误/超时由引擎自适应重试，MUST NOT 进入脚本视野（FR-276）。
- **FR-213 escalation 随行于 ask** 每个子代理都可在任一 ask 进行中向宿主上报阻塞性问题；**脚本无法开启或关闭此机制**，脚本 MUST NOT 假设可将其关闭。行为规格：
  - 一次 ask 期间子代理至多升级 **3 次**；第 4 次升级 MUST 以一个**普通结果**返回，指示子代理按自身最佳判断继续（防滥用的护栏）。
  - 升级只挂起**该子代理在该次 ask 上**：其兄弟子代理、脚本控制流与 run 状态 MUST 照常推进；等待**不设超时**，直到被回答或 run 被取消。
  - 宿主的答复文本 MUST **逐字**成为该子代理这次工具调用的返回值，子代理从该处继续其回合。
  - 通知字段（run id、子代理名、问题与证据、全局唯一 question id——前缀 `dwfq-` 系原文规定形态，PRD 有意通用化，见第 1 章「id 形态声明」）与宿主应答交互见第 3 章 FR-362 与第 4 章；`GetWorkflowRun` 的 `pendingQuestions` 快照见第 3 章。
- **FR-214 结果宽度（SHOULD）** 类型化结果 SHOULD 保持窄：结果要跨 schema 边界并被插值进下一个 prompt，宽结果花两次 token；SHOULD 传路径而非文件内容（子代理有自己的文件工具）。写作守则见第 5 章。

---

## 2.3 `phase()`：阶段标注

- **FR-215 必需性与呈现语义** 每份脚本 MUST 用 `phase("...")` 标记覆盖全脚本（每阶段头部一个标记）——用户经 phase 图体验运行：确认窗按每个 phase 画一个节点（第 3 章 UI-301）。标记本身**纯呈现**：不启动、不等待、不返回任何值（返回 `void`），对控制流无影响。
- **FR-216 名字规则** phase 名 MUST 是**非空编译期字符串字面量**，且调用必须是**独立语句**（不得嵌进表达式）。名字 SHOULD 以用户语言写「这个阶段为用户完成了什么」（「逐个检查改动的文件」），不写机器词汇（「扇出评审阶段」「节点3」）——守则见第 5 章。两个同名标记 MUST 合并为**一个** phase（这正是循环体跨轮次保持一框的机制；也因此不能用插值给轮次编号）。
- **FR-217 覆盖范围（词法标注）** 一个标记 MUST 声称从它到**所在块结束**的全部步骤，嵌套块与内联 helper 调用包括在内；`if` 内的标记只声称该分支。引擎的步骤→phase 标注 MUST 是**词法的**（由静态分析在编译期决定归属），而不是「引擎最后传入的标记」——两个并发阶段各自头部有自己的标记时，它们的步骤必须各归其主（NFR-202）。禁例：
  - 并发扇出回调**内**不得放标记：二十个 `map(async …)` 回调乱序重入 `phase("评审")` 会把每次重入都数成一轮；
  - 以 future 写的并发阶段（2.7）每个 future 体头部 MUST 有自己的标记，但 per-item 回调与 `for await` 体内部仍不得放标记。
- **FR-218 每阶段须含 ask 或 world.run** 每个阶段 MUST 至少包含一个子代理 `ask` 或一个 `world.run`。纯脚本逻辑——读 `args`、拼 prompt、组 `return`、只用 `report`/`log` 叙述的分支——不构成阶段，MUST 折进其前/后的阶段；脚本开头的 setup 与结尾的 `return` MUST NOT 开 phase。
  - 示例（原文 §8 的优化循环，输入→输出）：下述脚本编译后确认窗 phase 图为 **5 节点**，其中从「Measure whether it is actually faster」有一条回到「Make one improvement」的推断箭头；真实脚本长到三十步，图仍是这 5 个框：
    ```ts
    phase("Measure today's baseline");
    const baseline = await world.run("cargo", ["bench"], { timeoutMs: 1_800_000 });
    // ...每轮循环体内依次进入 "Make one improvement"、"Check that the tests still pass"、
    //    "Measure whether it is actually faster" ——同名标记不重复开框
    phase("Collect the final numbers");
    return { approach: winner, commit: head.stdout.trim() };
    ```

---

## 2.4 `hole()`：类型化缺口与补洞契约

`hole<T>()` 是脚本作者留下的「知道会停在这里、但下一步要看前面的发现才知道」的缺口：运行到达未填的洞时该分支挂起，作者补一段代码体后**同一 run 原地继续**。

- **FR-219 三种形式** 引擎 MUST 支持且仅支持以下三种调用形式（附录 A 原文）：
  ```ts
  const plan = await hole<Plan>("决定分组", `最慢的模块是 ${survey.slowest}`);        // ① 决策后继续
  return await hole<Guide>("第1步：决定导览结构", `盘点：${JSON.stringify(survey)}`); // ② 尾洞：后续未写
  const plan = await hole<Plan>("决定分组", `…`, async () => { /* body */ });         // ③ 已填形态：体站位于洞
  ```
  形式①②为**未填**形态（运行到达时等待补洞）；形式③为**已填**形态（等价于补洞成功后的生效脚本）。
- **FR-220 静态契约（诊断 9012）** 以下每一条违规 MUST 产出编译诊断（规格原文将 hole 类违规统一编号为 **9012**）：
  1. 必须写**显式类型参数** `T`；
  2. 名必须是**字面量**、至多 128 字符，且在整份脚本的**洞名与 phase 名**中唯一（洞名承担 phase 名职责：标注站点、通知与填充文件）；
  3. 调用必须被 `await` 且**内联书写**（不得存入变量、不得别名调用）；
  4. 不得处于任何**数组方法扇出回调**内（`.map` 等；`for...of` 体是允许的）；
  5. 体不得读任何在洞**之后**声明的绑定。
- **FR-221 prompt 是唯一的值通道** 未填形态的 `prompt` MUST 插值该决策所需的运行时值；运行到达时引擎 MUST 通知宿主，通知中携带的 prompt MUST 含**运行时插值后的实际值**，同时载明 site id（`hole#<十六进制>`，站点 id 派生自洞名）、洞名、类型契约 `T`、草稿路径与洞所在行号、洞前后相邻 phase 名。通知交互与呈现见第 3 章 UI-302 / 第 4 章。
  - 示例（原文 §16）：门控失败后的补救洞：
    ```ts
    const gate = await world.run("pnpm", ["test"]);
    if (gate.exitCode !== 0) {
      await hole<void>("测试没过怎么办", `退出码 ${gate.exitCode}：\n${gate.stderr.slice(0, 2000)}`);
    }
    ```
    输出：运行停在洞处，通知的 prompt 已带真实退出码与 stderr 片段。
- **FR-222 body 契约** 补洞提交的是**一段语句体**（不带 `hole(...)` 调用、不带箭头外壳），引擎 MUST 将其在**洞所在位置对整份脚本**编译：体可见洞**之前**声明的全部绑定、不可见之后的（见 FR-220 第 5 条）；体 MUST 返回 `T` 类型的值，或以一个**新的尾洞**结尾（链式生长：每补一步、长出新洞，直至某步 `return`——模式见 patterns.md #14–16，写作守则见第 5 章）；体可以自含 phase、子代理、扇出、`world.run` 与自己的洞。体在**运行期抛出**时 MUST 在洞位置拒绝并使 run `errored`，除非被捕获；届时按第 3 章的 amend 修法处理。`FillWorkflowHole` 的字段、`hole_not_waiting` 各情形与生效脚本回写见第 3 章 3.4。
- **FR-223 禁止在扇出回调内** hole MUST NOT 出现在扇出回调（`.map` 等数组方法体）中：补洞会被「欠着」而条目已在跑。已在 FR-220 第 4 条列为编译诊断。
- **FR-224 一次填充、逐次到达执行** 位于循环或 helper 内的洞 MUST 只填一次，其体在**每次到达**时以该轮的绑定执行——填的是一段**过程**（怎么分诊、派谁、何时标 unconfirmed），不是某一条目的答案（那是循环内的一次子代理 ask）。判定「该用洞还是该用 ask」的值/代码二分法见第 5 章。
- **FR-225 补洞生效语义** 补洞成功后引擎 MUST 令**同一 run 继续**：run id 与 journal 不变；运行草稿 MUST 被就地改写为**生效脚本**（运行脚本 + 拼入的体），此后 resume 重放、amend 修订、`SaveWorkflow` 保存的都是这份生效脚本。机制见第 3 章 FR-332。
- **FR-226 体可用的模型（诊断 9011）** 补洞体中出现的模型 MUST 限于该 run 启动时已声明的模型；引入新模型 MUST 报诊断 **9011**，加模型的正路是 amend 该 run。

---

## 2.5 `world.run`：确定性门控

机器可判定的检查（构建、测试、证明检查器）MUST 作为命令运行并按**退出码**分支，而不是派子代理去跑然后采信其说法。

- **FR-227 命令名编译期字面量** `world.run` 的第一个实参 `cmd` MUST 是**编译期字符串字面量**——脚本的全部命令名构成用户在确认窗看到的**命令集**，批准时封闭（INV-3）。路径、旗标、轮次号等运行时值 MUST 插值进 **args 数组**，MUST NOT 拼进命令名。
  - 示例（输入→输出）：
    - 输入：`const cmd = "npm"; world.run(cmd, ["test"]);`（命令名存变量）。
      输出：编译诊断「命令名必须是编译期字面量」。
    - 输入：`` world.run("npm", ["test", "--", path]) ``。
      输出：编译通过；确认窗命令集出现 `npm`。
- **FR-228 执行模型（固定 argv）** 引擎 MUST 以**固定 argv 直接派生进程**，不经 shell：无管道、无重定向、无展开；`cwd` 为工作区。Node 内置能力经 `world.run("node", ["-e", code])` 触达。
- **FR-229 退出码是返回值非异常** 命令**正常结束**时（含非零退出码）Promise MUST **resolve** 并返回 `WorldRunResult { exitCode, stdout, stderr }`；Promise 仅在**世界未能作答**时 reject——spawn 失败、超时、输出超 cap——且该拒绝可捕获。脚本 MUST 读 `exitCode` 分支、把 `stderr` 作为下一轮反馈携带，而非 `catch` 非零退出。
  - 示例（原文 §8 简化）：
    ```ts
    for (let round = 1; round <= 5; round++) {
      const unit = await world.run("npm", ["test"]);
      if (unit.exitCode === 0) break;
      await fixer.ask(`The unit tests failed:\n${unit.stderr}\nFix them.`);
    }
    ```
- **FR-230 timeoutMs** 命令超时缺省 **300000ms**；`opts.timeoutMs` MUST 可覆盖且**无上限**（真实构建/基准检查允许写长，如 `1_800_000`）。超时按「世界未能作答」处理（FR-229 的 reject 之一）。
- **FR-231 output 三种模式** `opts.output` 作用于两个输出流，MUST 支持且仅支持三种取值：
  | 取值 | 语义 |
  | --- | --- |
  | `"full"`（缺省） | 捕获全部输出（UTF-8）；超过 **16 MiB** 该调用以「世界未能作答」拒绝 |
  | `"discard"` | `stdout`/`stderr` 均为 `""`（只看退出码的门用它） |
  | `{ tail: n }` | 只保留**末尾 n 字节**，`n ≤ 16777216`（16 MiB）（把失败信息交给下一轮的门用它） |
  三种模式均 MUST NOT 限制进程本身的打印量。
  - 示例（原文 §5）：只看退出码的强门 `world.run("cargo", ["bench"], { output: "discard" })`；要把失败交下去的门 `world.run("npm", ["test"], { output: { tail: 16_384 } })`。
- **FR-232 结果记录与重放** 每次调用的结果 MUST 由引擎记录；续跑/重放 MUST 复用记录的结果而**不重复执行命令**（journal 机制见第 3 章 3.7.1）。

---

## 2.6 `files` 与 `git`：只读世界视图

### 2.6.1 `files`

- **FR-233 `files.glob(pattern)`** 返回匹配 glob 的**工作区相对路径、排序后**的数组；超过 **2000 条**该调用 MUST 拒绝。
- **FR-234 `files.read(path)`** 读取**单个工作区文件**为 UTF-8 文本；有 size cap（具体数值规格原文未给出——见开放问题 OQ-1）。
- **FR-235 `files.grep(pattern, glob?)`** 以 **ripgrep 兼容正则**搜内容，可用路径 glob（`"*.ts"`、`"src/**"`）收窄；每个匹配行一个条目 `GrepMatch { path, line, text }`（path 工作区相对、line 1-based、text 整行原文）。超过 **2000 条匹配或 256KB 结果**该调用 MUST 拒绝。
- **FR-236 拒绝而非截断** 以上 caps 一律**拒绝调用并报错，绝不截断返回部分结果**——脚本拿到的路径/匹配列表要么完整、要么没有，不存在「悄悄少了一半的视图」。设计后果：扇出前 MUST 先收窄（宽 glob 换 grep 定位、粗 pattern 换窄 pattern）。
  - 示例（原文 patterns #1）：先 grep 再扇出：
    ```ts
    const hits = await files.grep("dangerouslySetInnerHTML", "src/**/*.tsx");
    const paths = [...new Set(hits.map((h) => h.path))];
    ```
- **FR-237 只读与记录** `files.*` 与 `git.*` MUST 为**只读**（facade 无任何写入口：写文件是子代理的工作）；每次调用结果 MUST 被记录，续跑 MUST 取回相同答案而不重读（与 FR-232 同一 journal 机制）。

### 2.6.2 `git`

- **FR-238 `git.changedFiles(base?)`** 无 base：对 `HEAD` 修改的文件**加**未跟踪文件；有 base ref：当前状态与该 ref 不同的**已跟踪**文件（含未提交编辑），**不含**未跟踪文件。base MUST 是**单个 ref**（不接受 `".."` 区间）。
- **FR-239 `git.diff(base?, path?)`** 返回对 base（缺省 `HEAD`）的 unified diff；覆盖整个工作区，或收窄到单个工作区相对路径；cap **512KB**（超限拒绝）。
- **FR-240 `git.status()`** 返回当前工作树状态 `GitStatus { branch?, clean, staged, unstaged, untracked }`：`branch` 在 detached HEAD 时缺席；`clean` 为真当无暂存/修改/未跟踪；三个路径数组均为工作区相对（`untracked` 尊重 `.gitignore`）。
- **FR-241 `git.log(count?)`** 返回最近的提交、新者在先，缺省 **20** 条、至多 **100** 条；`GitCommit { hash, subject, author, date }`（date ISO 8601）；此项为**仓库全域**（不受工作区路径限制）。git 调用的路径参数均为工作区相对；工作区之外的改动不报告。
- **FR-242 环境拒绝与 catch 回退** 在 git 仓库之外、或环境无 git 时，**每个** `git.*` 调用 MUST 可捕获地拒绝。因为读是可捕获的，粗化的回退 MUST 用 `catch` 写——这**不是**防御性冗余，而是惯用法：
  ```ts
  let paths: string[];
  try {
    paths = await git.changedFiles("origin/main");
  } catch {
    paths = await files.glob("src/**/*.ts");
  }
  ```

---

## 2.7 `channel` 与 `future`：流式并发原语

- **FR-243 `channel<T>(name?)`** 创建无界 FIFO 通道：`send` 永不等待（缓冲无界）；每项 MUST 恰好送达**一个**接收者；通道是 `AsyncIterable<T>`，接收侧以 `for await` 排空。`name` 只是**死锁消息的标签，不是身份**；空而未闭的通道上等待的接收者一直等到 `send` 或 `close`。
- **FR-244 `send`** 同步入队、永不阻塞；`close()` 之后再 `send` MUST 抛 `ChannelClosed`（可捕获——计数式反馈回路靠它兜底错序，见 patterns.md #12）。
- **FR-245 `close`** 结束流：接收者 MUST 先收完剩余项，然后其 `for await` 循环退出；`close` 幂等。**生产侧拥有 close**：阶段体 MUST 在 `finally` 中关闭其输出通道——一个失败的研究者也要结束流，否则消费者永远等下去。
- **FR-246 停滞失败（永不超时）** 引擎 MUST 以**失败运行**（而非超时）处理停滞：当接收者在等待**再无任何在飞代码可能向其发送**的通道时，run MUST 以 `ChannelDeadlock` 失败，消息**逐一指名**这些通道；当某些其他 promise 永不落定时，以 `ScriptStalled` 失败。防死锁的三条写法守则（生产侧 finally close、反馈回路计数关闭、消费者内新子代理进数组并在阶段结束前 join）属方法论，见第 5 章。
- **FR-247 `future`：阶段即 future** `future<T>(body: () => Promise<T>): Promise<T>` MUST **立即启动** body 并返回其 promise（不等到 await）。流式管线范式（引擎保证的原语组合，详见 patterns.md #11 与第 5 章）：
  1. 每个阶段是一个 `future`，体以自己的 `phase` 标记开头，随后是 worker（对输入通道的 K 个 `for await`），最后在 `finally` 中 `close()` 输出通道；
  2. **先启动全部阶段，再一次 join**：启动与 `Promise.all([seed, research, verify])` 之间 MUST NOT 有 `await`——夹在中间的 await 会让其他阶段的失败没有监听者，变成 unhandled rejection 而不是使 run 失败；
  3. 消费阶段内逐条目开新子代理时，MUST 在 `for await` 体内以 `future` 启动、推入数组，并在阶段结束前 join——缺了它，通道关闭时阶段就带着还在跑的检查提前结束且无人报告。
- **FR-248 facade callable 必须直呼（诊断 9001）** `channel`、`future`、`Channel.send`、`Channel.close` MUST 直接调用；**存入变量或别名后调用** MUST 产生诊断 **9001**（引擎需要静态识别这些原语）。例外：**通道值本身**可以自由存储与传递（跨阶段共享正是其用途）。
  - 示例（输入→输出）：`const f = future; await f(async () => {...});` → 编译诊断 9001；`const q = channel<Fact>("facts"); future(async () => { for await (const x of q) ... })` → 合法。

---

## 2.8 `artifact` 与 `report`：交付与打捞

### 2.8.1 通用契约

- **FR-249 id 规则** 每个 artifact id MUST 是**编译期字符串字面量**：非空、至多 64 字符、仅 `[A-Za-z0-9_.-]`；一个 id MUST 只与 artifact 的**一个成员（kind）**配套使用（声明为 chart 的 id 不能再用于 markdown，反之亦然）。由此，一个运行**可发布的 artifact 集在用户批准时封闭**（INV-3）；运行期拼装的 id MUST 产出编译诊断。
- **FR-250 声明一次** 四种 preset（chart/table/metrics/board）是**声明**：同步、返回 `void`、从打了 tag 的 `report` 条目取数；MUST 在**顶层声明一次**——不得在循环、回调或分支内声明（补洞场景：preset 声明写在洞体所在处，即其洞的位置）。**完全相同**的重复声明 MUST 被视为 no-op；**不同或畸形**的 spec MUST 使整个 run 失败。
- **FR-251 版本递增** 对同一 id 的每次（重新）发布 MUST 铸造**下一版本**并保留旧版本；发布 MUST 返回 `ArtifactRef { id, version }`。
- **FR-252 primary 唯一** 整个 run 至多一个 id 携带 `primary: true`；它标记为该 run 的**交付物**：完成卡片、运行窗格与通知 MUST 以其领头。一旦某 id 设了 primary，其后续版本 MUST 保持 primary。设了多个 primary 的脚本 MUST 被拒绝（编译期规则，2.11）。
- **FR-253 caps 总表** 引擎 MUST 施加以下上限：
  | 项 | 上限 |
  | --- | --- |
  | 每运行 artifact id 数 | 32 |
  | 每 id 版本数 | 16 |
  | 每个 file 产物 | 20 MiB |
  | 每个 markdown 产物 | 256 KB |
  | title 长度 | 120 字符 |
  | description 长度 | 500 字符 |
  同一 id 超出版本上限时的行为规格原文未定义（见开放问题 OQ-3）。
- **FR-254 CONTENT 的可捕获拒绝与修复机会** `artifact.file` / `artifact.markdown` 是**效果**：异步、resolve 为 `ArtifactRef`，在下列情形 MUST **可捕获地拒绝**：文件缺失、path 不是文件、path 逃出工作区、超过 cap、宿主无 artifact 存储。字节在发布时拷贝。发布拒绝是**修复机会而非吞掉的错误**：诚实处理是把缺口交回子代理并重发布。
  - 示例（原文 §10 简化）：
    ```ts
    try {
      await artifact.file("profile", "out/profile.html", { title: "Query profile" });
    } catch {
      const profiler = agent("profiler");
      await profiler.ask("out/profile.html is missing. Profile the query path as it stands and write the profile there.");
      await artifact.file("profile", "out/profile.html", { title: "Query profile" });
    }
    ```

### 2.8.2 四种 preset（report 驱动的实时投影）

四种 preset 的行为模型一致：**`report(item, "<id>")` 驱动**——每个打 tag 的条目成为图上一线、表上一行、瓦片一值或看板一卡，同时仍进入运行的 Results 列表；投影是**实时**的（运行中面板随到随显）并**跨重放存活**（resume 后不丢）。声明细节：

- **FR-255 `chart(id, spec: ChartSpec)`** 每个 tag 条目是图上一个点。`type` 缺省 `"line"`，可选 `"bar"` / `"scatter"`；`x`/`y` 为 `ArtifactField { field, label?, unit? }`（`field` 是进入条目的点路径，如 `"timing.after"`；`y` 可为数组=多序列）；`scale` 作用于 y 轴，缺省 `"linear"`，可选 `"log"`；`baseline` 为参考值水平线，取自**首个**含该字段的条目。
- **FR-256 `table(id, spec: TableSpec)`** 每个 tag 条目是一行。`columns: ArtifactField[]` 定义列；`key` 字段标识行——后到条目与某行同 key 时 MUST **替换**该行；缺省为**只追加**。
- **FR-257 `metrics(id, spec: MetricsSpec)`** 每个 `metrics: ArtifactField[]` 瓦片显示**最新**一个含该字段条目的值。
- **FR-258 `board(id, spec: BoardSpec)`** 每个 tag 条目是一张卡，按其 `status` 字段落列；`key` 字段标识卡（后到同 key 条目移动/更新卡）；`columns` 固定列序，status 不在列名中的条目 MUST 落入尾部 **"other"** 列；`cardTitle` 指定标题字段（缺省用 key），`detail` 指定卡上额外字段。
  - 示例（examples #2 原样）：候选卡随判定移列：
    ```ts
    artifact.board("candidates", {
      title: "Flaky test candidates",
      key: "testId", status: "status",
      columns: ["candidate", "false positive", "verified", "unconfirmed"],
      detail: [{ field: "file" }, { field: "kind" }],
    });
    // 扫描产出 → report({...finding, status: "candidate"}, "candidates")；
    // 判为误报 → report({...finding, status: "false positive"}, "candidates")（同 key 替换/移列）。
    ```
- **FR-259 tag 语义** `report(item, artifactId)` 的 `artifactId` MUST 是编译期字面量，命名一个**其声明已在此前执行**的 preset id；条目进入对应投影的同时 MUST 仍进入运行 Results。tag 指向**不存在的 id**、或指向 **file/markdown 产物**的 id，MUST 使 run 失败（规格原文记作 "fails the run"；该失败发生在运行期，见开放问题 OQ-4）。一次 `report` 同时喂两面：示例 `report({ ...outcome, target: TARGET_MS }, "perf")` 使该轮结果同时落在图上与 Results 里。

### 2.8.3 `file` 与 `markdown`

- **FR-260 `artifact.file(id, path, opts?)`** 发布一个**工作区文件**：`path` 按 `files.read` 同样规则解析（工作区相对）；类型按扩展名嗅探，`opts.contentType` MUST 可覆盖（如 `"application/pdf"`、`"text/html"`）。发布后该卡片 MUST 立即可打开（运行未结束时亦然，交互事实 4）。可捕获拒绝情形见 FR-254。
- **FR-261 `artifact.markdown(id, content, opts?)`** 发布脚本**组合的 markdown 文本**（如由 return 同源的值拼成的长文）。cap 256KB（FR-253）。
  - 两种卡片的选用与「每个 run 发布其交付物」的原则属方法论，见第 5 章；引擎侧要求只有：**发布即生效**（FR-254/260）与**版本化**（FR-251）。

### 2.8.4 `report`

- **FR-262 report 的记录语义与 caps** `report(item, artifactId?): void` 在运行进行中发布一个中间结果。MUST：
  - **记录**条目：续跑的 run MUST NOT 把同一条目显示两次；
  - 条目 MUST 随完成通知送达——**即使 run 失败**（errored/stopped 亦然）：这是「第十二个任务上死掉的 run 仍保住前十一个任务成果」的打捞机制；
  - `item` MUST 为 JSON 可序列化值（plain objects、arrays、strings、numbers、booleans、null）；functions、class instances、`Date`、promises MUST 为**编译错误**；
  - caps 以**整个 run 失败**（而非该调用失败）计：每 run **65,536** 条、每序列化条目 **1 MiB**、每 run **1 GiB**。
  - 呈现（随到随显、重放不重复）见第 4 章；「逐条发现随落地即 report，而非攒数组到 return」的写法守则见第 5 章。

---

## 2.9 `log`、`run`、`args`

- **FR-263 `log(message: string): void`** 向用户发出进度叙述（返回 void、无副作用、不进任何数据面）。典型位置（方法论）：扇出定容后、每轮循环开头（如 `` log(`派出 ${tools.length} 名调研员`) ``）。片段场景中 log 行按序回传（第 3 章 FR-344）。
- **FR-264 `run.id` / `run.resumedFrom`** `run: { readonly id: string; readonly resumedFrom?: string }`。`run.id` 是本运行的身份；`run.resumedFrom` 在本 run 由 amend 产生时指名**被修订的前任 run**（`ResumeWorkflowRun` 保持两个 id 原样；`AmendWorkflow` 铸新 id——见第 3 章 FR-319）。用途：给超出 run 生命的记录盖章（台账行、给后续 run 读的文件、可被追溯的 report 条目）MUST 带 `run.id`。**禁令**：二者 MUST NOT 出现在 ask 文本、persona 与 `files`/`world` 参数中——这些是缓存键，且 amend 会铸新 id，引了就永远错过缓存（交互事实 9 的 API 侧根源；缓存算法见第 3 章 FR-324）。
- **FR-265 `args`** `args: Readonly<Record<string, unknown>>`，**恒有定义**。来源：saved 工作流按其声明校验实参并填默认值后注入（声明与校验见第 3 章 3.5）；内联脚本与片段得到 `{}`。值类型为 `unknown`，脚本 MUST 自行收窄。
  - 示例（examples #6 原样）：`const topic = String(args.topic ?? "this repository");`

---

## 2.10 最终 `return` 与报告协议

- **FR-266 顶层 await 与最终 return** 脚本允许顶层 `await`，并以**最终 `return <值>`** 收尾；返回值 MUST **原样**成为完成通知所携带的内容（通知形态与终态语义见第 3 章 3.7.4；呈现见第 4 章）。除此之外不存在其他结果通道。
- **FR-267 推荐报告形状** 脚本的最终 `return` SHOULD 采用下述报告形状（**SKILL §10 原文照录**，可直接编译），使宿主的报告协议——「结论→逐条发现（证据 + verified/unconfirmed 标签 + 严重度）→核实了什么→没覆盖什么」——有可靠数据源；呈现规格（primary artifact 置顶等）见第 4 章。裸数组返回属反模式（第 5 章）。
  ```ts
  interface Finding {
    /** Workspace-relative path, with a line when it applies: "src/a.ts:42". */
    where: string;
    /** One sentence: what is wrong, or what was found. */
    what: string;
    /** What showed it: the lines read, or the command and the output that proved it. */
    evidence: string;
    /** "verified" when an independent subagent or a deterministic check confirmed it; "unconfirmed" when confirmation failed or was not attempted. */
    status: "verified" | "unconfirmed";
    /** How much it matters. Reserve "high" for data loss, a crash, or a wrong result. */
    severity: "low" | "medium" | "high";
  }
  interface WorkflowReport {
    /** Two or three sentences answering what the user asked for. */
    conclusion: string;
    findings: Finding[];
    /** What the run checked and how: the commands it ran, the files it covered. */
    verified: string[];
    /** What the run did not look at or could not check, and why. */
    notCovered: string[];
  }
  ```
  字段语义：`conclusion` 回答用户问的问题；`findings` 带证据与状态（"seen" 与 "suspected" 可区分）；`verified` 说明本 run 实际核查了什么、怎么核查；`notCovered` 说明没看哪里、为什么——它是「没找到」与「没去找」的区别。四个字段 SHOULD 以会话语言书写。
- **FR-268 模型面与用户面分工** 最终 `return` 是**模型面**结果（宿主主 agent 读并转述）；`artifact.*` 是**用户面**交付物（用户自己打开、运行结束后保留）。同一内容 MUST NOT 同时放进两者。

---

## 2.11 编译器与静态检查规则

本节把 §16.3「Rules the compiler and the analyzer enforce」全部编号。引擎的编译器/分析器 MUST 施加以下全部规则；违规 MUST 以第 3 章 FR-306 的诊断格式（`{文件}:{行}:{列} {消息}`）报告，且诊断即无副作用（第 3 章 FR-305）。

- **FR-269 普通类型定义** 结果类型 MUST 以**普通** `interface Foo { ... }` 或 `type Foo = ...` 定义并作为 `ask<T>` 的类型实参传入；脚本 MUST NOT 使用 `declare` 修饰符定义它们。
- **FR-270 `strict` 下编译、索引豁免** 编译 MUST 开启 TypeScript `strict`，并**关闭** `noUncheckedIndexedAccess`：数组/记录的索引访问（`items[i]`）**无需** undefined 守卫；但 `.find()`、`.match()`、`Map.get()` 与可选属性仍产出 `T | undefined` / `null`，使用前 MUST 守卫。
  - 示例（输入→输出）：
    - 输入：`const first = items[0].path;` → 编译通过（索引豁免）。
    - 输入：`const hit = list.find((x) => x.id === id); hit.path;` → 编译诊断「`hit` possibly `undefined`」；守卫后通过。
- **FR-271 禁 `declare`** 脚本编译在**函数体内**，环境声明非法：任何 `declare` 修饰符 MUST 产出诊断。
- **FR-272 禁 `export` / 禁 `import`** 脚本 MUST NOT 含 `export` 语句（工作流的输出就是其最终 `return`）；MUST NOT 含 `import` 语句。均 MUST 产出诊断。
- **FR-273 禁 Node/Web API 与确定性** `process`、`fetch`、`fs` 等 Node/Web API MUST **不存在**并致类型检查失败；`Date.now()`、`Math.random()` 同理 MUST 被拒绝（可重放的运行不能包含它们，INV-2）。脚本与世界的一切交互 MUST 走 `files.*` / `git.*` / `world.run`。
- **FR-274 `world.run` 命令名与退出码** 命令名 MUST 是编译期字面量（FR-227）；非零退出码 MUST 作为**值**返回而非异常（FR-229）。本条为 §16.3 对应规则的编译器侧汇总，行为规格见 2.5。
- **FR-275 字面量约束汇总** 分析器 MUST 施加（细节在各成员节）：
  - `phase` 名：非空字面量、独立语句、每阶段含至少一 ask 或一 world.run（FR-215–218）；
  - `hole`：显式 `T`、名字面量 ≤128 字符且在洞名与 phase 名中唯一、调用被 await 且内联、不在数组方法扇出回调内、体不读洞后绑定——全部为诊断 **9012**（FR-220–223）；补洞体引入运行未携带的模型为 **9011**（FR-226）；
  - 子代理名：字面量重复=编译拒绝；运行期拼出的重复=run 失败（FR-202）；
  - artifact id 与 report tag：编译期字面量、一 id 一 kind、至多一个 `primary: true`、preset 仅顶层声明（FR-249/250/252/259）；
  - `world.run` `cmd`：编译期字面量（FR-227）；
  - `channel`/`future`/`send`/`close` 直呼，别名调用为诊断 **9001**（FR-248）。
- **FR-276 provider 错误不进脚本** 模型侧错误 MUST NEVER 到达脚本：
  - **瞬态错误**（限流、过载、网络错误、超时、未知 provider 错误）：由引擎**无上限自适应重试**（同时自适应扇出并发），脚本 MUST NOT 对其写重试循环或 `try`/`catch`（那是死代码）；
  - **确定性错误**（登录过期、模型不在套餐内、配额上限）：使 run 以 `stopped` 停下、由用户修复后续跑（`<stop-reason>` 与 `<error>` 块见第 3 章 3.7.5）；
  - **可捕获的模型侧错误仅 `ContextLimit`**：ask 本身超出模型上下文（压缩后仍装不下），修法是拆小 ask；
  - `try`/`catch` MUST 留给**逻辑失败**：结果未过校验、门未通过、世界读超 cap、artifact 源文件缺失。
- **FR-277 诊断后的修复路径** 收到编译诊断后，宿主 MUST 编辑响应指名的文件并以 `path` 重新提交同一工具；MUST NOT 再次内联粘贴整份脚本（诊断示例与「未运行任何东西」语义见第 3 章 FR-305–308）。

**非功能需求：**

- **NFR-201 facade 声明单一来源** 附录 A 的声明块与编译器输入 MUST 是**同一份常量**（规格原文："They are the same constant the compiler is fed, so what you read here is what typechecks"）：实现 MUST 从单一 `.d.ts` 源同时驱动编译器、`EvalWorkflowSnippet` 与文档生成，杜绝「文档声明与实际类型检查不一致」。
- **NFR-202 phase 标注词法化** 步骤→phase 的标注 MUST 由编译期静态分析完成（词法归属），不得依赖运行期「最近一次执行的标记」：并发阶段同跑时步骤必须各归其主（FR-217）。
- **NFR-203 可重放与投影存活** 引擎 MUST 保证：同一脚本 + 同一 journal 重放出相同的 world 读结果与 `world.run` 结果（第 3 章 3.7.1）；preset 投影与 reported items **跨重放存活**——resume 后卡片不丢、条目不重复显示（FR-259/262，交互事实 4）。

---

## 2.12 需求与素材对照索引

| 需求 | 素材出处 |
| --- | --- |
| FR-201–207 | SKILL.md §2（子代理拓扑）、§16.2 facade（`Agent`/`AgentPersona`/`agent`/`model`） |
| FR-208–214 | SKILL.md §4（typed results）、§14（escalation）、§16.2（`Node`/`Agent.ask`） |
| FR-215–218 | SKILL.md §8（phases）、§16.2（`phase`）、§16.3 |
| FR-219–226 | SKILL.md §15（holes）、§16.2（`hole`）、§16.3（9012）、§16.7（9011） |
| FR-227–232 | SKILL.md §5（world.run 门控）、§16.2（`world`/`WorldRunResult`）、§16.3 |
| FR-233–242 | SKILL.md §5（caps 与回退）、§16.2（`files`/`git`/`GrepMatch`/`GitStatus`/`GitCommit`）、patterns.md #1/#2 |
| FR-243–248 | SKILL.md §7（channels）、§16.2（`Channel`/`channel`/`future`）、§16.3（9001/`ChannelDeadlock`/`ScriptStalled`）、patterns.md #11/#12 |
| FR-249–262 | SKILL.md §10（verify, report, deliver）、§16.2（`report`/`artifact`/`ArtifactRef`/各 Spec）、§16.3 |
| FR-263–265 | SKILL.md §10（log/run.id）、§16.2（`log`/`run`/`args`）、§16.6（片段中的 `run.id`/`args`） |
| FR-266–268 | SKILL.md §10（return 形状）、§16.3（顶层 await/return、模型面 vs 用户面）、§13（完成通知内容） |
| FR-269–277、NFR-201–203 | SKILL.md §16.3 全部规则、§12 反模式表（禁确定性 API 行）、§16.2 首注（同一常量）、§8（词法标注） |
| 附录 A | SKILL.md §16.2 `facade-dts:start`–`facade-dts:end` 全文逐字 |
| 交互事实对照表 | 本 PRD 工作流脚本 brief 所附「亲历交互事实」10 条；归属行另见第 3/4 章 |

---

## 2.13 开放问题

以下各点为**规格原文未规定**而实现又必需或读者会追问的点；实现前需产品确认，本章不替原文作答。

- **OQ-1 `files.read` 的 size cap 数值**：原文仅写 "Size-capped"，未给具体上限与超限行为（拒绝？截断？按 FR-236 应为拒绝，但数值未定）。
- **OQ-2 `world.run` 16 MiB output cap 的口径**：原文写 `opts.output` 作用于 both streams、超过 16 MiB 拒绝，但未明说 16 MiB 按**两流合计**还是**每流各自**计。
- **OQ-3 artifact 同一 id 超过 16 个版本的行为**：caps 表给出 16 versions/id，但第 17 次发布是拒绝调用、使 run 失败还是滚动淘汰旧版，原文未规定。
- **OQ-4 report tag 指向未声明 preset / file-markdown id 的失败阶段**：原文写 "fails the run"（运行期）；编译器是否也在编译期拒绝该字面量组合未明说。
- **OQ-5 子代理名的字符集与长度上限**：artifact id（64 字符 `[A-Za-z0-9_.-]`）、phase/hole 名（128 字符）均有约束，子代理名原文未给任何格式约束；实现需定义（且须考虑其作为缓存键与卡片名的稳定性）。
- **OQ-6 匿名子代理的呈现形态**：匿名合法且永不复用缓存，但匿名子代理在运行面板卡片上如何显示，原文未规定。
- **OQ-7 persona 字符串形式的确切等价**：示例行为表明 `string` 即 system prompt，但原文未字面声明其等价于 `{ system: <string> }`（本章 FR-204 按此语义写成要求，需实现确认）。
- **OQ-8 诊断编号目录**：原文仅固定 **9001**（别名调用 facade callable）、**9011**（补洞体引入新模型）、**9012**（hole 违规族）；其余违规（phase 缺失、各字面量违规、禁用 API、`declare`/`import`/`export` 等）的诊断编号未固定，实现需给出完整编号表并保持向后兼容。
- **OQ-9 run id 格式**：真实运行的 id 格式与唯一性作用域未在本素材中规定（片段占位 id 前缀 `dwfeval-`、escalation question id 前缀 `dwfq-` 已知）。已列入第 3 章 3.11，本章不重复展开。
- **OQ-10 `ask<T>` 的类型子集与 schema 生成规则**：FR-209 与第 5 章 FR-511 要求「由脚本内 TS 类型生成 JSON schema 并校验」，但支持的类型子集（嵌套 interface、可选属性、联合与字面量联合、数组、`Record`、递归类型等）与不可支持时的行为（编译期拒绝还是运行期失败）规格原文未规定；实现前需产品拍板（与第 5 章 5.6-Q1 一并收敛）。

---

## 附录 A facade TypeScript 声明（实现基线，原文照录）

以下为权威规格 `SKILL.md` §16.2 的 facade 声明**全文逐字拷贝**（`facade-dts:start` 至 `facade-dts:end`），是编译器实际使用的同一常量；实现 MUST 以此为类型基线（NFR-201）。注意：该块使用 `declare` 是因为它是宿主的环境 API 描述——**脚本不得模仿**；脚本定义普通 interface，从不使用 `declare`（FR-271）。

<!-- facade-dts:start -->
```ts
/** The pending result of one ask. Await it, or pass it to Promise.all with others. */
declare interface Node<T> extends PromiseLike<T> {}

/** A model declared with model(). */
declare class ModelRef { private constructor(); private readonly modelRef: never }

/**
 * Declare a model subagents may run on: "modelId" or "providerId/modelId", optional "$level".
 * String literal only (checked at launch); choose among ModelRefs at run time.
 */
declare function model(id: string): ModelRef;

/** Persona of a subagent, fixed when agent() creates it. Every subagent has the same working tools. */
declare interface AgentPersona {
  /** System prompt describing the actor's role. */
  system?: string;
  /** Model id literal or ModelRef; omitted = the run's subagent model. */
  model?: ModelRef | string;
  /** WebSearch calls per ask (integer literal, at most 1024); omitted = 128. */
  budget?: { webSearch?: number };
}

/**
 * A subagent: one conversation that keeps its context across asks. Asks issued while it is
 * busy wait their turn, first in, first out.
 */
declare interface Agent {
  /**
   * Give the subagent one task. With a type argument, the answer is a value of type T,
   * validated against a schema built from it: T is an interface you define in this script
   * with a plain "interface" declaration (no "declare" modifier). Without one, the answer is
   * the subagent's final reply text.
   */
  ask<T = string>(instructions: string): Node<T>;
}

/**
 * Create a subagent. Every call starts a new, empty conversation; to share one, share the
 * returned value. A non-empty name is an identity: unique within the run (a literal duplicate
 * is a compile error, a computed one fails the run) and the key AmendWorkflow matches cached
 * work by. Unnamed subagents are allowed and never reuse cached work.
 */
declare function agent(name?: string, persona?: string | AgentPersona): Agent;

/**
 * The run's arguments. For a saved workflow they are validated against its declared
 * arguments, with defaults filled in, before the run starts; an inline script or a snippet
 * gets {}. Always defined; the values are unknown, so narrow them (String(args.target), a
 * typeof guard).
 */
declare const args: Readonly<Record<string, unknown>>;

/**
 * This run's id, and the run it amends. ResumeWorkflowRun keeps both; AmendWorkflow mints a
 * new id. Keep them out of ask text, personas and world arguments: those are cache keys.
 */
declare const run: { readonly id: string; readonly resumedFrom?: string };

/** Emit a progress message to the user. */
declare function log(message: string): void;

/**
 * Publish one intermediate result while the run is going; returns nothing. Items are
 * recorded: a resumed run never shows one twice, and they reach the completion notification
 * even when the run fails. The item must be JSON-serializable (plain objects, arrays, strings,
 * numbers, booleans, null); functions, class instances, Date and promises are compile
 * errors. Caps fail the whole run, not the call: 65,536 items per run, 1 MiB per serialized
 * item, 1 GiB per run.
 *
 * artifactId routes the item to a dashboard: a compile-time literal naming a preset
 * (artifact.chart / table / metrics / board) whose declaration has executed by then. The
 * item becomes one point, row, tile value or card there and still lands in the run's
 * Results. A tag naming nothing, or a file/markdown artifact, fails the run.
 */
declare function report(item: unknown, artifactId?: string): void;

/** A published artifact version: the id it was published under, and which version this call minted. */
declare interface ArtifactRef { id: string; version: number }
/** Card metadata every artifact kind accepts. */
declare interface ArtifactOptions {
  /** Shown as the card title; defaults to the id. In the user's language. */
  title?: string;
  /** A sentence or two, shown beside the title when this artifact is the run's primary. */
  description?: string;
  /** The run's deliverable: the card and the run pane lead with it. At most one id per run; once set it stays set for later versions. */
  primary?: boolean;
}
declare interface ArtifactFileOptions extends ArtifactOptions {
  /** Overrides the type sniffed from the extension ("application/pdf", "text/html", …). */
  contentType?: string;
}
/** One value taken from a reported item: a dot path into the item ("timing.after"). */
declare interface ArtifactField { field: string; label?: string; unit?: string }
declare interface ChartSpec extends ArtifactOptions {
  type?: "line" | "bar" | "scatter";        // default "line"
  x: ArtifactField;
  y: ArtifactField | ArtifactField[];        // several = several series
  scale?: "linear" | "log";                  // y axis, default "linear"
  /** A reference value drawn as a horizontal rule, taken from the first item that has the field. */
  baseline?: ArtifactField;
}
declare interface TableSpec extends ArtifactOptions {
  columns: ArtifactField[];
  /** Field that identifies a row; a later item with the same key replaces the row. Absent = append-only. */
  key?: string;
}
declare interface MetricsSpec extends ArtifactOptions {
  /** Each tile shows the value from the latest item that has the field. */
  metrics: ArtifactField[];
}
declare interface BoardSpec extends ArtifactOptions {
  /** Field identifying a card; a later item with the same key moves/updates the card. */
  key: string;
  /** Field holding the card's column. */
  status: string;
  /** Column order. Items whose status is not listed land in a trailing "other" column. */
  columns: string[];
  /** Field for the card title (default: the key) and extra fields shown on the card. */
  cardTitle?: string;
  detail?: ArtifactField[];
}
/**
 * Publish what the user keeps: cards beside the run, kept after it ends. Every id is a
 * compile-time string literal (non-empty, at most 64 characters of [A-Za-z0-9_.-]) and is
 * used with one member only.
 * - CONTENT (file, markdown) are effects: async, resolve to an ArtifactRef, and reject
 *   catchably (missing file, not a file, outside the workspace, over the cap, or no artifact
 *   store in this host).
 *   Bytes are copied at publish time; republishing an id mints the next version and keeps
 *   the old ones.
 * - PRESET (chart, table, metrics, board) are declarations: synchronous and void, drawn from
 *   the items tagged report(item, "<id>"). Declare each once, at the top level; an identical
 *   re-declaration is a no-op, a different or malformed spec fails the whole run.
 * Caps: 32 ids per run, 16 versions per id, 20 MiB per file, 256 KB per markdown, 120
 * characters of title and 500 of description.
 */
declare const artifact: {
  /** Publish a workspace file, path resolved as in files.read(). The type comes from the extension unless opts.contentType sets it. */
  file(id: string, path: string, opts?: ArtifactFileOptions): Promise<ArtifactRef>;
  /** Publish markdown text the script composed. */
  markdown(id: string, content: string, opts?: ArtifactOptions): Promise<ArtifactRef>;
  /** Declare a chart fed by report(item, id): each tagged item is one point. */
  chart(id: string, spec: ChartSpec): void;
  /** Declare a table fed by report(item, id): each tagged item is one row. */
  table(id: string, spec: TableSpec): void;
  /** Declare a metric tile row fed by report(item, id): each tile shows the newest value it has. */
  metrics(id: string, spec: MetricsSpec): void;
  /** Declare a board fed by report(item, id): each tagged item is a card, placed by its status field. */
  board(id: string, spec: BoardSpec): void;
};

/**
 * Mark the start of a phase: a named group of the steps that follow, drawn as one node on
 * the graph the user approves. Presentation only: it starts, waits for and returns nothing.
 * Required. The name is a non-empty compile-time literal and the call a standalone
 * statement. A marker covers every step from it to the end of the block it stands in
 * (nested blocks and inlined helpers included); two markers with the same name are one
 * phase. Every phase contains at least one ask or world.run.
 */
declare function phase(name: string): void;

/**
 * A typed gap: code you write later, once an earlier step's findings are in. When the run
 * reaches an unfilled hole, that branch waits while you write the body (FillWorkflowHole);
 * the rest of the run keeps going. prompt is the message you will receive, so interpolate
 * the values the decision needs. The body runs in the hole's place, sees the bindings
 * declared before it, and returns the hole's value. The filled form passes the body last.
 */
declare function hole<T>(name: string, prompt?: string): Promise<T>;
declare function hole<T>(name: string, body: () => Promise<T>): Promise<T>;
declare function hole<T>(name: string, prompt: string, body: () => Promise<T>): Promise<T>;

/** One matching line found by files.grep. */
declare interface GrepMatch {
  /** Workspace-relative path of the file the match was found in. */
  path: string;
  /** One-based line number of the match. */
  line: number;
  /** The full text of the matching line. */
  text: string;
}

/**
 * Read-only views of the workspace. Each result is recorded, so a resumed run gets the same
 * answer back instead of reading again. There is no write: writing is a subagent's task.
 */
declare const files: {
  /** Workspace-relative paths matching a glob, sorted. Over 2000 files the call rejects. */
  glob(pattern: string): Promise<string[]>;
  /** Read one workspace file as UTF-8 text. Size-capped. */
  read(path: string): Promise<string>;
  /**
   * Search contents with a ripgrep-compatible regex, optionally narrowed by a glob over
   * paths ("*.ts", "src/**"); one entry per matching line. Over 2000 matches or 256KB of
   * results the call rejects.
   */
  grep(pattern: string, glob?: string): Promise<GrepMatch[]>;
};

/** The working tree's status, as reported by git.status(). */
declare interface GitStatus {
  /** Current branch name; absent when HEAD is detached. */
  branch?: string;
  /** True when nothing is staged, modified, or untracked. */
  clean: boolean;
  /** Workspace-relative paths staged for the next commit. */
  staged: string[];
  /** Workspace-relative paths modified in the working tree but not staged. */
  unstaged: string[];
  /** Workspace-relative paths git does not track (honouring .gitignore). */
  untracked: string[];
}

/** One commit, as reported by git.log(). */
declare interface GitCommit {
  /** Full commit hash. */
  hash: string;
  /** First line of the commit message. */
  subject: string;
  /** Author name. */
  author: string;
  /** Author date, ISO 8601. */
  date: string;
}

/**
 * Read-only git views, recorded like files.* so a resumed run gets the same answer back; no
 * call can write. A base names a single ref (no ".." ranges). Paths are workspace-relative, and
 * changes outside the workspace are not reported; git.log alone is repository-wide. Caps
 * reject rather than truncate: diff at 512KB, log at 100 commits. Outside a git repository,
 * or without git, every call rejects catchably.
 */
declare const git: {
  /**
   * Workspace-relative paths that changed. With no base: files modified against HEAD, plus
   * untracked files. With a base ref: tracked files whose current state differs from that
   * ref, uncommitted edits included, untracked files not.
   */
  changedFiles(base?: string): Promise<string[]>;
  /**
   * Unified diff against base (default HEAD). Covers the whole workspace unless you
   * narrow it to one workspace-relative path.
   */
  diff(base?: string, path?: string): Promise<string>;
  /** The current working-tree status, for the workspace. */
  status(): Promise<GitStatus>;
  /** The most recent commits, newest first. Default 20, maximum 100. */
  log(count?: number): Promise<GitCommit[]>;
};

/** The outcome of one world.run command, including nonzero exits. */
declare interface WorldRunResult {
  /** The process exit code. Nonzero is a normal, returned outcome — branch on it. */
  exitCode: number;
  /** Captured output (UTF-8), shaped by opts.output. */
  stdout: string;
  stderr: string;
}

/**
 * Run a command. Each call runs once and its result is recorded: a resumed run reuses the
 * recorded result instead of running the command again. A completed process RESOLVES,
 * nonzero exit included; the promise rejects (catchably) only on spawn failure or timeout
 * (default 300000ms, timeoutMs overrides, no upper cap). cmd is a compile-time string
 * literal, shown to the user at confirmation. Fixed argv, never a shell: no pipes,
 * redirection or expansion. cwd is the workspace. Node builtins are reachable as
 * world.run("node", ["-e", code]).
 * opts.output (both streams): "full" (default) rejects over 16 MiB; "discard" is "";
 * { tail: n } keeps the last n bytes, n <= 16777216 (16 MiB). Neither bounds what the process prints.
 */
declare const world: {
  run(cmd: string, args?: string[], opts?: { timeoutMs?: number; output?: "full" | "discard" | { tail: number } }): Promise<WorldRunResult>;
};

/**
 * A stream of typed items between two stages: one stage send()s, another drains it with
 * for await. Unbounded, first-in-first-out, each item to exactly one receiver.
 */
declare interface Channel<T> extends AsyncIterable<T> {
  /** Enqueue one item; synchronous, never waits. Throws ChannelClosed after close(). */
  send(item: T): void;
  /**
   * End the stream: receivers get the remaining items, then their loops exit. Idempotent.
   * A channel nobody closes fails the run as ChannelDeadlock, naming it, once nothing in
   * flight could send to it again.
   */
  close(): void;
}

/**
 * Create a channel. The name labels the deadlock message; it is not an identity. A receiver
 * on an empty, open channel waits until a send or the close.
 */
declare function channel<T>(name?: string): Channel<T>;

/**
 * Run an async block as a concurrent stage. It starts immediately, not when awaited, and
 * returns its promise.
 */
declare function future<T>(body: () => Promise<T>): Promise<T>;
```
<!-- facade-dts:end -->

# 第 3 章 五大工具契约与运行时行为

> 本章是产品「动态工作流引擎」的工具层与运行时层规格。权威素材为 authoring skill 原文（`SKILL.md`，其中 §16 为工具参考），补充素材为 `patterns.md`、`examples.md`；样例脚本取自一次真实运行留下的 `.zcode/workflow-drafts/AI-编码-CLI-选型调研.dwf.ts`。文中「zcode」仅在标注**参考实现**路径/格式时出现，不构成对其他宿主的依赖。

## 3.0 本章范围与互引约定

**本章覆盖：**

- 工具层：`CreateWorkflow`、`AmendWorkflow`、`FillWorkflowHole`、`SaveWorkflow`、`EvalWorkflowSnippet` 五个工具的字段表、语义、错误语义与确认规则；
- 运行时层：journal 记录与重放、缓存键与失效条件、provider 错误自适应重试与 stall 通知、`ContextLimit` 处理、生命周期状态机（`completed` / `errored` / `stopped` / `superseded`）、编译诊断格式、停止原因枚举、运行中可观测面（面板/通知）、escalation 与 hole 的运行中交互。

**本章不覆盖（互引）：** facade API 的逐条行为规格与编译规则（`agent()` / `ask<T>` / `phase()` / `world.run` / `artifact.*` / `channel` / `future` 等）见第 2 章；方法论资产与三类适配层（含宿主如何路由用户请求、如何设计子代理拓扑）见第 5 章；确认窗、运行面板与通知的呈现规格见第 4 章；总体架构分层概览见第 1 章 §1.7。若总纲章节号调整，以章名为准。

**术语（沿用第 1 章 §1.5 术语表，全文统一）：**「引擎」＝编排运行时与工具层（含编译器、journal 与缓存）；「宿主」＝承载引擎的 agent 产品；「脚本」＝作者提交的 TypeScript 编排程序；「run」＝脚本的一次执行实例；「子代理」＝脚本经 `agent()` 创建的模型会话。

需求编号规则：`FR-3xx` 功能需求、`UI-3xx` 交互/呈现需求、`NFR-3xx` 非功能需求。每条以 MUST（必须）/ SHOULD（应当）措辞。规格原文未规定而实现又必需的点，列入 3.11「开放问题」，不擅自编造。

---

## 3.1 工具层总则

### 3.1.1 工具门禁

- **FR-301 authoring contract 门禁** 引擎 MUST 保证五个 authoring 工具（`CreateWorkflow`、`AmendWorkflow`、`FillWorkflowHole`、`SaveWorkflow`、`EvalWorkflowSnippet`）在宿主会话已加载 authoring contract（方法论文档，内容见第 5 章）之后才可执行；未加载时 MUST 拒绝并提示先加载。**唯一豁免**：`CreateWorkflow` 以 `saved` 来源运行一个已保存工作流——这是五个工具中唯一不需要 contract 已加载的调用。
- **FR-302 触发前置** 宿主主 agent 收到用户以斜杠命令或自然语言点名 workflow 后，MUST 先加载 authoring contract、据此设计子代理拓扑，再提交脚本；路由规则（何时必须/禁止用 workflow）见第 5 章。

### 3.1.2 提交物与草稿落盘

- **FR-303 来源互斥** `CreateWorkflow` 的 `script` / `saved` / `path` 三种来源 MUST 恰好传一个；`AmendWorkflow` 与 `FillWorkflowHole` 的 `script` / `path` MUST 恰好传一个（`AmendWorkflow` 允许两者都不传来仅改设置）；`SaveWorkflow` 的 `script` / `script_path` MUST 恰好传一个。违反互斥 MUST 报参数错误。
- **FR-304 内联脚本先落盘再编译** 引擎收到内联 `script` 后，MUST 先把它写入引擎的**工作流草稿目录**（参考实现：`.zcode/workflow-drafts/`，机器所有、git-ignored），然后编译；**无论编译成败**，响应 MUST 给出该草稿文件的路径。`path` 来源则该文件本身就是草稿，不产生新文件。
- **FR-305 诊断即无副作用** 编译产生诊断时，引擎 MUST 在响应中明确「未运行任何东西」：`CreateWorkflow` 未启动运行、`AmendWorkflow` 未打停任何运行也未创建新运行、`FillWorkflowHole` 未向运行拼接任何内容、`SaveWorkflow` 未写盘、`EvalWorkflowSnippet` 未执行。
- **FR-306 诊断格式** 每条编译诊断 MUST 呈现为 `{文件}:{行}:{列} {消息}`（规格原文记作 `{path}:L{line}:C{column} {message}`），行列为 1-based、按诊断所属文件计数。诊断所锚定的文件：整脚本编译时是草稿文件；补洞体编译时，体**内部**的锚定到填充文件、体**外部**（整脚本上下文）的锚定到运行草稿。
- **FR-307 修复路径** 收到诊断后，修复方式 MUST 是：编辑响应指名的那个文件，然后以 `path` 重新提交同一工具。宿主 MUST NOT 把内联全文重发一遍（重发会重新流式传输整个脚本，代价高且可能拖垮 provider）。若响应未指名文件（罕见），允许再次内联提交。
  - 示例（输入→输出）：
    - 输入：`CreateWorkflow { script: "phase(\"评审\");\nconst x: number = \"oops\";" }`
    - 输出：诊断列表 `[ ".zcode/workflow-drafts/评审.dwf.ts:2:19 Type 'string' is not assignable to type 'number'." ]`（示例路径为参考实现形态），并附草稿路径与「未运行任何东西」说明；下一步 = 编辑该文件第 2 行后 `CreateWorkflow { path: "<草稿路径>" }`。
- **FR-308 编辑草稿不触发确认** 草稿目录是机器所有、git-ignored 的；宿主对其中文件的编辑 MUST NOT 触发确认窗。确认窗始终横在**文件与运行之间**：随便改文件，提交动作才是用户回答的对象。

### 3.1.3 确认窗（创建与补洞共用语义）

- **UI-301 确认窗内容** 编译干净后，引擎 MUST 自动进入确认窗，至少展示：(a) **phase 图**——每个 `phase()` 一个节点、按脚本结构推断的依赖箭头；(b) **将执行的命令集**——脚本中全部 `world.run` 的命令名列表（命令名是编译期字面量，因此该列表在用户批准时即封闭）；(c) **脚本全文**。phase 图与命令集的推断依据见第 1 章 FR-1.12 与第 2 章 NFR-202；呈现细节见第 4 章 §4.4。
- **FR-309 批准即后台启动** 用户批准后，引擎 MUST 在后台启动运行，响应携带 run id 与脚本文件路径，并告知宿主「完成会自动通知，无需轮询」。

---

## 3.2 `CreateWorkflow`

对一个新脚本做类型检查；编译干净则请用户确认，确认后在后台启动运行；运行落定（settle）时以脚本最终 `return` 值通知宿主。它**只用于新建运行**——要修改一个已存在的运行（无论 completed / errored / stopped / 运行中），MUST 用 `AmendWorkflow`，MUST NOT 再次调用 `CreateWorkflow`（FR-318）。

### 3.2.1 字段表

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `script` | string | 三选一 | 内联一次性脚本。先落盘为草稿文件（FR-304），响应指名该文件；修订走 `path`。 |
| `saved` | `{ name: string; args?: Record<string, unknown> }` | 三选一 | 按名字运行本项目或全局已保存的工作流。`args` 在任何东西运行之前按其声明校验（FR-313）。 |
| `path` | string | 三选一 | 磁盘上的脚本文件（相对工作目录或绝对路径），通常是此前结果指名的草稿；文件带参数声明时随传 `args`。 |
| `args` | Record<string, unknown> | 否 | 脚本在元数据块中声明参数时传入；校验规则见 `SaveWorkflow`（3.5）。 |
| `name` | string | 内联脚本 SHOULD 必传 | 运行的短标签，用会话语言（如「PR review」「代码评审」）。它在所有界面标注该运行，并命名其草稿文件。`saved` 来源缺省继承已保存工作流的名字。 |
| `max_concurrency` | number | 否 | 同时工作的子代理数上限。仅当用户要求限制并行度时设置；MUST NOT 作为对 provider 限流/错误的应对（运行时已自适应，见 FR-351）。 |
| `subagent_model` | string | 否 | 子代理所用模型，`providerId/modelId` 或裸模型 id（可带 `$reasoningLevel` 后缀）。仅当用户点名时设置，规则见 FR-315。 |

### 3.2.2 行为需求

- **FR-310 编译→确认→后台运行** 时序 MUST 为：类型检查（对照 facade，见第 2 章附录 A）→ 干净则确认窗（UI-301）→ 批准则后台启动 → 落定通知（FR-349/UI-305）。
- **FR-311 saved 来源** `saved: { name: "pr-review", args: { pr: "123" } }` 形式运行已保存工作流；引擎 MUST 在**任何东西运行之前**按其 `args` 声明校验参数（缺省填默认值）。宿主在从零新写一个脚本前 SHOULD 先用 `ListSavedWorkflows` 查找：用户留下的已保存工作流优先于重建。
- **FR-312 path + args** `path` 来源且文件声明了参数（元数据块）时，引擎 MUST 校验随附 `args`；未声明参数而传 `args` 的行为见开放问题 3.11-11。
- **FR-313 name 字段规则** 内联脚本 MUST 随传 `name`（宿主责任）；引擎在 `name` 缺失且非 `saved` 来源时 SHOULD 给出明确诊断或使用可派生的默认名（默认名策略见开放问题 3.11-12）。`name` 决定草稿文件名与全界面运行标签。
- **FR-314 max_concurrency 语义** 该值是「同时工作的子代理数」上限，MUST NOT 被解释为阶段数、请求数或其他粒度。引擎 MUST 拒绝非正整数。宿主 MUST 仅在用户明确要求限制并行时传它。
- **FR-315 subagent_model 跨 provider 限制**：
  - 裸模型名只在**会话所属 provider** 内解析；跨 provider MUST 写全名 `providerId/modelId`，而宿主只允许在**用户点名了该模型**时写全名。
  - 引擎解析失败时，返回可解析的模型 id 列表（或经 `ListModels` 获取）；宿主从中挑选，MUST NOT 擅自跨 provider 换模型——不为评审换、不因为「看起来更便宜」换。
  - 若宿主认为别家更便宜/更快的模型更合适，MUST 先问用户（说清模型、provider、省什么），用户的「是」才是请求；引擎侧 MUST 在 amend 确认窗再次让用户确认跨 provider 选择（FR-329 第 3 条）。
  - 无论如何，宿主自身始终使用会话模型。
- **FR-316 运行通知** 运行落定时的通知内容与呈现协议见 FR-349 / UI-305。

### 3.2.3 错误语义

| 情形 | 行为 |
| --- | --- |
| 编译诊断 | 返回诊断列表（格式 FR-306）+ 草稿文件路径 + 「未运行任何东西」；不进入确认窗（FR-305） |
| 来源互斥违反（多传/全不传） | 参数错误，不落盘、不编译 |
| `saved.name` 不存在 | 参数错误，指名未找到的工作流；宿主应先 `ListSavedWorkflows` |
| `saved`/`path` 的 `args` 未通过声明校验 | 参数错误，列出每个不合法参数及原因；不编译、不运行 |
| `subagent_model` 无法解析 | 返回可解析 id 列表，不进入确认窗 |
| 工具在 contract 未加载时被调用 | 拒绝（`saved` 来源豁免，FR-301） |

---

## 3.3 `AmendWorkflow`

修订一个已存在的运行：它启动一个**取代（supersede）**旧运行的新运行，并把旧运行的已完成工作作为缓存导入，于是只有被改动的部分重新付费。它作用于本项目的任意运行——completed、errored、stopped 或**仍在运行**；对运行中的前任，打停与取代发生在同一次调用里，因此宿主 MUST NOT 先 `TaskStop`，也 MUST NOT 用 `CreateWorkflow` 从零重写。要**原样继续**一个 stopped 运行，用 `ResumeWorkflowRun` 而不是本工具。

### 3.3.1 字段表（凡省略的字段继承前任值）

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `run_id` | string | **是** | 来自 `CreateWorkflow`/`AmendWorkflow` 结果、通知、`GetWorkflowRun` 或 `ListWorkflowRuns`。 |
| `path` | string | 与 `script` 二选一，可全省 | 首选形态：终局通知与 `GetWorkflowRun` 都指名运行的脚本文件——就地编辑后把**同一路径**传回，一次 `Edit` 完成修订。字节未变的文件被拒（FR-320）。 |
| `script` | string | 同上 | 内联整份修订脚本，对照同一 facade 与规则书写；引擎将其落盘为草稿并在结果中指名，下次修订回到 `path`。 |
| （两者全省） | — | — | 保留前任脚本逐字节不变，仅改下列设置；其已完成工作仍从缓存重放。 |
| `name` | string | 否 | 新显示标签；缺省继承前任。 |
| `max_concurrency` | number \| null | 否 | 缺省保留；`null` 移除上限；数字为改设（仅当用户要求）。 |
| `subagent_model` | string \| null | 否 | 缺省保留；`null` 把子代理放回会话模型；模型 id 为改设（仅当用户要求，跨 provider 规则同 FR-315）。`ListModels` 列出可用 id。 |

### 3.3.2 行为需求

- **FR-317 一次调用完成「打停+导入+重启」** 对运行中的 run 调用本工具：引擎 MUST（按序）打停前任、等待其落定、把落定于打停之前的工作以零成本导入缓存、以修订脚本启动新运行。宿主 MUST NOT 也不需要先 `TaskStop` 或轮询。运行越早修越便宜。
- **FR-318 不从零重写** 对已存在的运行（含 completed 的分析想追加一个阶段、errored 的脚本要修 bug），宿主 MUST 用 `AmendWorkflow`；MUST NOT 用 `CreateWorkflow` 重做。
- **FR-319 运行 id 语义** 本工具 MUST 铸造**新 run id**，并在结果的 `resumedFrom` 中记下被修订的运行 id（脚本内 `run.id` / `run.resumedFrom` 由此而来）。`ResumeWorkflowRun` 则保持两个 id 原样。
- **FR-320 `script_unchanged`** `path` 指向的文件字节与该运行实际运行的脚本完全一致时，引擎 MUST 以 `script_unchanged` 拒绝——含义是宿主的 `Edit` 没有落上——且**不打停任何东西、不创建任何东西**。例外：该调用同时改了 `max_concurrency` 或 `subagent_model`，则允许通过。
  - 示例：运行 R 的脚本是 `draft.dwf.ts`；宿主 `AmendWorkflow { run_id: "R", path: "draft.dwf.ts" }`（未编辑过）→ 输出：错误 `script_unchanged`，R 不受影响。
- **FR-321 仅改设置仍打停** 对运行中的 run 只改 `name` / `subagent_model`（或同时改 `max_concurrency` 与脚本之一），引擎仍 MUST 打停并以新运行重启；原有在飞的 ask 在新运行中重跑，**例外**：某具名子代理那次未完成的 ask 文本未被改动时，它 MUST 从原 ask 处续起而非从头再来。
- **FR-322 纯并发度重整（原地 retune）** 调用只携带 `run_id` + `max_concurrency` 且目标 run 仍在运行时，引擎 MUST **原地**调整该运行的并发上限：同一个 run、不打停、不重跑任何东西。
- **FR-323 superseded 无通知** 被取代的旧运行状态置为 `superseded`，MUST NOT 发出自己的通知；新运行落定时通知。引擎 MUST 在 amend 结果中同时给出被取代 run（若有打停）与新 run 的 id。

### 3.3.3 缓存导入规则

- **FR-324 缓存键** 具名子代理跨两份脚本**按名字**匹配；每个子代理的 ask **按出现顺序**以**逐字节一致**的指令文本匹配。命中者从记录的结果落定，**零模型 token**；被改动或新增的 ask 现场运行。匿名子代理永不复用缓存。因此：修订时名字 MUST 保持稳定；可调常量（阈值、轮数上限）MUST 留在控制流里而不进 ask 文本——ask 文本里提到一个常量，改它就冲掉该 ask 及其全部下游的缓存（见第 5 章的写法守则）。
- **FR-325 上游结果插值是安全的** 把上游**结果**插值进下游 prompt，在 resume 上按字节一致重放，故 prompt 亦字节一致、缓存不破；但一次**修订**改动了上游结果时，下游 prompt 文本随之改变，下游缓存自然失效——这是预期级联，不是缺陷。
- **FR-326 缓存失效条件（写动作使 world 读缓存失效）** 缓存保持开放，直到**一个现场子代理对工作区做出第一次写**（或一次现场 `world.run` 执行）：从那一刻起，「缓存的 world 读结果」与「其子代理曾读/曾跑过东西的缓存 ask」描述的是一个已不存在的工作区，因此 MUST 转为现场执行；**只应答过**（未读未跑未写）的 ask 继续从缓存落定。编辑某条 ask 的文本是强制它重跑的手段。
- **FR-327 修订诊断无副作用** 编译产生诊断时，引擎 MUST 保证没有停止任何运行、没有启动任何运行；宿主修结果指名的文件后以 `path` 再调。

### 3.3.4 确认规则

- **FR-328 豁免** 运行由**本会话**启动（经 `CreateWorkflow`、此前一次 `AmendWorkflow`、或宿主的工作流中心）时，amend 它 MUST 跳过确认窗——运行中也一样。
- **FR-329 强制确认** 以下情形 MUST 出确认窗：
  1. 目标运行是**用户手动停的**；
  2. 目标运行是**另一会话**启动的（已停止或已完成）；
  3. 这次修订会把子代理放到**会话与该运行都不曾用过的 provider** 上——`subagent_model` 或脚本里点名了另一 provider 的模型。这是用户的决定，窗就是做决定的地方。
- **FR-330 他会话运行中的 run 不可跨会话操作** 另一会话**仍在运行**的 run，本会话 MUST 被拒绝 `AmendWorkflow` 与 `FillWorkflowHole`；只有那个会话能对它行动。

### 3.3.5 错误语义

| 情形 | 行为 |
| --- | --- |
| `run_id` 未知/不属于本项目 | 参数错误 |
| `path` 字节未变且未同时改 `max_concurrency`/`subagent_model` | 拒绝 `script_unchanged`；无打停、无新建 |
| 编译诊断 | 无打停、无新建；修指名文件后以 `path` 重调 |
| 他会话运行中的 run | 拒绝（FR-330） |
| `script` 与 `path` 同传 | 参数错误（FR-303） |

---

## 3.4 `FillWorkflowHole`

为一个运行正等待其上的洞（`hole<T>()`，语义见第 2 章 §2.4）写入函数体。它**不启动任何东西**：run 保持原 id、journal 与子代理；「生效脚本」（运行脚本 + 拼入的函数体）就是此后 resume 重放、amend 修订、`SaveWorkflow` 保存的那个脚本。

### 3.4.1 字段表

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `run_id` | string | **是** | 同 `AmendWorkflow`。 |
| `hole_id` | string | **是** | 来自通知或 `GetWorkflowRun`；是**站点 id**（形如 `hole#21b40fca`），不是洞名。 |
| `script` | string | 与 `path` 二选一 | **只有函数体的语句**——不是 `hole(...)` 调用、不是箭头函数。内联 `script` 先落盘为填充文件（草稿目录下）再编译，结果指名该文件。 |
| `path` | string | 同上 | 通常是上一次被拒的填充文件经 `Edit` 后的路径；字节与上一次被拒尝试完全一致时拒绝为 `fill_unchanged`。 |

### 3.4.2 行为需求

- **FR-331 体在洞位编译** 函数体 MUST 在洞所在位置对**整份脚本**编译：体可读洞**之前**声明的全部绑定，不可读洞之后声明的（该编译规则见第 2 章 FR-220 第 5 条）；体可以返回 `T` 类型的值，也可以以一个新的尾洞结尾（链式生长，见第 5 章）。
- **FR-332 运行不换身份** 补洞成功后，引擎 MUST 让同一 run 继续：run id 与 journal 不变，仅生效脚本增长；响应 MUST 指名新增的 phase，并把**运行草稿就地改写为生效脚本**——宿主下次读草稿读到的就是正在运行的脚本。
- **FR-333 模型白名单** 体只可以点名**该运行启动时所用的模型**；点名其他模型为诊断 9011。要给运行增加模型，走 `AmendWorkflow`，不走补洞。
- **FR-334 `hole_not_waiting` 语义** 该错误表示「运行不在飞行中，或不在那个洞上等待」，覆盖三种情形：该洞已被填、运行尚未到达该洞、id 未知。对 stopped 的 run：先 `ResumeWorkflowRun`，然后该洞会重新发出等待通知。
- **FR-335 `fill_unchanged`** `path` 字节与上一次**被拒**的尝试一致时 MUST 拒绝为 `fill_unchanged`（语义同 FR-320：编辑没有落上）。
- **FR-336 运行时失败** 补进去的体在运行时抛出，则在洞位拒绝并使运行 errored（除非脚本捕获）；宿主照常修订草稿（amend 流程）。
- **FR-337 确认规则随 amend** 本会话的运行补洞跳过确认窗；否则确认窗展示体新增的「站点」与其加入的 `world.run` 命令。
- **UI-302 hole 等待通知** 运行到达未填洞时，引擎 MUST 向宿主推送通知，载明：run id、站点 id（`hole#<十六进制>`）、洞名、类型契约 `T`、**带运行时插值后的实际值**的 prompt、草稿路径与洞所在行号、该洞前后相邻的 phase 名。
  - 示例（输入→输出）：脚本 `return await hole<Guide>("第1步：决定导览结构", \`盘点：${JSON.stringify(survey.dirs)}\`)` 到达 → 通知含 `hole_id: "hole#21b40fca"`、`name: "第1步：决定导览结构"`、`type: "Guide"`、`prompt: "盘点：\n- src/：源码…"`、`draft: "<草稿路径>"`、`line: 18`、`prevPhase: "盘点仓库顶层目录"`（无后继 phase）。
  - 补洞输入：`FillWorkflowHole { run_id, hole_id, script: "phase(\"分章并行撰写初稿\");\nconst drafts = await Promise.all(...);\nreturn await hole<Guide>(\"第2步：审读与交付\", ...);" }` → 输出：新增 phase 名列表 + 已改写的草稿路径；run id、journal 不变。（呈现规格见第 4 章 §4.7；载荷语义见第 5 章 UI-504。）

### 3.4.3 错误语义

| 情形 | 行为 |
| --- | --- |
| 编译诊断 | 不拼接任何内容，洞继续等待；修响应指名的文件（体内部诊断锚定填充文件，见 FR-306）后以 `path` 重调 |
| `hole_not_waiting` | 拒绝，附原因归类（已填/未到/未知 id）；stopped 先 resume |
| `fill_unchanged` | 拒绝，无副作用 |
| 体点名未在运行白名单中的模型 | 诊断 9011（FR-333） |
| 他会话运行中的 run | 拒绝（FR-330） |

---

## 3.5 `SaveWorkflow`

把一份脚本连同元数据保存下来，供日后按名字经 `CreateWorkflow` 的 `saved` 来源再次运行、经 `ListSavedWorkflows` 发现。项目级定义放在项目的已保存工作流目录（参考实现：`.zcode/workflows/<name>.dwf.ts`，随仓库提交）；全局定义放在用户主目录（参考实现：`~/.zcode/workflows/<name>.dwf.ts`），本机所有项目可用。

### 3.5.1 触发规则

- **FR-338 从不未经请求保存** 保存会向用户仓库写文件，这是用户的决定。宿主 MUST NOT 主动调用本工具；当刚建好的工作流看起来可复用（换个输入还能再跑），宿主 SHOULD 用一句 prose 建议（说清保存什么、为什么），然后**停下等待**；仅在用户同意、或用户直接要求（「保存这个工作流」）时调用。为单一问题量身定制的一次性脚本不值得建议保存。

### 3.5.2 字段表

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `name` | string | **是** | 文件安全标识符：字母、数字、点、横线、下划线。对已有名字保存即**替换**该工作流；确认信息 MUST 说明文件是新建还是覆盖——重用名字即更新，取新名字即变体。 |
| `description` | string | **是** | 写给**没见过本次对话**的读者；在工作流被列出的所有地方显示。 |
| `whenToUse` | string | 否（SHOULD 提供） | 同上，说明何时该用它。 |
| `scope` | `"project" \| "global"` | **是（无默认）** | 脚本引用了本仓库的文件、命令、约定或布局 → `project`；不依赖项目任何东西 → `global`。 |
| `script` | string | 与 `script_path` 二选一 | **只有脚本体**——不带元数据块。 |
| `script_path` | string | 同上 | 保存一个 `CreateWorkflow`/`AmendWorkflow` 结果指名的草稿，**不重新传输**其内容；该文件里若已有元数据块则被丢弃——元数据一律来自本次调用的字段。 |
| `args` | 声明数组 | 否 | 精确命名「将来各次运行之间会变的值」——一个 PR 号、一个目录、一个深度。每条声明含 `type`（`string` / `number` / `boolean` / `json`——json 收其余一切）、可选 `description`、`required: true` 与 `default`；此后每次运行都按它们校验。 |

### 3.5.3 行为需求

- **FR-339 文件格式** 保存出的文件 MUST 是合法 TypeScript：先是 `/* zcode-workflow */` 定界的 YAML 元数据块，随后是脚本逐字原文。该定界块格式系 SKILL.md §16.5 以契约语气规定的保存文件形态（原文：「a `/* zcode-workflow` block of YAML metadata, then the script verbatim」），PRD 照录为产品固定格式，不随宿主配置。
- **FR-340 保存前先编译** 脚本 MUST 先经与 `CreateWorkflow` 相同的编译器检查，**然后才**问用户；诊断意味着什么都没写盘。第 2 章 §2.11 的全部脚本规则（phase 覆盖在内）都适用——未来的调用者没见过这次对话，**phase 名就是他们得到的全部说明**。
- **FR-341 元数据块来源唯一** `script_path` 保存既有草稿时，引擎 MUST 丢弃文件内既有元数据块、以本次调用字段为准（见 3.5.2 字段表 `script_path` 行）。
- **FR-342 args 校验闭环** `CreateWorkflow { saved }` 与带元数据块的 `path` 运行，MUST 按保存的 `args` 声明校验：缺 `required` 且无 `default` → 拒绝；类型不符（按 `type` 判）→ 拒绝；`default` 自动补齐。

---

## 3.6 `EvalWorkflowSnippet`

同步地编译并运行一小段代码，使用与真实运行相同的编译器、沙箱与 world-read 执行路径，结果直接随工具调用返回。**什么都不持久化**：不写 journal 行、不建后台任务、不产生运行。它是脚本的**试车台**（验一个 glob 真返回什么、一个 gate 谓词是否如期工作、一条命令的 stderr 怎么解析），不是编排工具。

### 3.6.1 字段表

| 字段 | 类型 | 必填 | 语义 |
| --- | --- | --- | --- |
| `code` | string | 与 `path` 二选一 | 内联片段。 |
| `path` | string | 同上 | 承载片段的文件，整体读入、无元数据处理。 |
| `timeoutMs` | number | 否 | 整个片段的墙钟上限；默认 60000，**最大 600000**。 |

### 3.6.2 行为需求

- **FR-343 缺席的 API** 片段可用的 facade 为：`args`、`run`、`log`、`files`/`git`、`world.run`、`channel`、`future`；其中 `run.id` 是一次性占位 id（前缀 `dwfeval-`，原文规定形态、PRD 有意通用化——见第 1 章「id 形态声明」）。`agent()`、`report()`、`artifact.*`、`hole()`、`phase` 标记**不存在**，引用即类型检查失败。语言规则与脚本一致：plain interface、顶层 `await`、最终 `return <值>`。
- **FR-344 返回值** 返回值 MUST 被序列化进结果——**返回摘要而非倾倒**；超过 256 KB 则本次调用失败。`log(...)` 行按序随结果返回。
- **FR-345 world.run 仍需确认** 片段含 `world.run` 时，引擎 MUST 先请求用户确认再执行（片段没有后台运行，确认是同步的一步）。
- **FR-346 诊断即未运行** 有诊断时什么都没执行；修片段再调。

---

## 3.7 运行时层

### 3.7.1 journal 与重放

- **FR-347 journal 记录** 引擎 MUST 为每个运行维护 journal，记录：每个已落定（settled）ask 的结果、每次 `files.*`/`git.*` 读的结果、每次 `world.run` 的结果、以及每个 `report(...)` 条目。读操作与命令执行**各运行且仅运行一次**。
- **FR-348 重放语义** `ResumeWorkflowRun` 与洞链重启 MUST 从 journal 重放：已落定的 ask 返回记录值而不重新调模型；已执行的读/命令返回记录结果而不重新执行；运行从它等待的地方继续（洞链从其等待的洞继续，已完成的步骤自 journal 重放）。
- **FR-349 reported items 三规则** (a) 条目是**已记录**的：resume 后的运行绝不重复显示同一 条目；(b) 条目在**运行失败（errored/stopped）时同样送达**完成/失败通知——这是「跑到第十二个任务死掉的运行保住前十一个任务成果」的机制；(c) 脚本只在 `return` 被到达时才有返回值，条目无论何时都存活。条目上限（超限整个运行失败而非单次调用失败）：每运行 65,536 条、单条序列化 1 MiB、每运行 1 GiB。
- **FR-350 journal 持久性** journal MUST 持久化到进程外存储，使「宿主进程退出（stop 原因 `interrupted`）」之后的 resume 可完整重放。存储介质与格式见开放问题 3.11-6。

### 3.7.2 缓存键与失效（汇总）

缓存服务于两类「免费」：resume 重放（FR-348）与 amend 导入（FR-324）。键的构成与失效条件集中如下：

| 键/规则 | 内容 |
| --- | --- |
| 子代理键 | 非空名字，运行内唯一（字面量重复是编译错误，运行时算出的重复使运行失败）；具名子代理跨脚本按名匹配 |
| ask 键 | 同一具名子代理内，按 ask 出现顺序 + 指令文本**逐字节一致** |
| 匿名子代理 | 永不命中缓存 |
| 禁入键的值 | `run.id` 与 `run.resumedFrom` MUST NOT 出现在 ask 文本、persona、`files`/`world` 参数里——它们是缓存键，而 amend 铸造新 id，引用即缓存全失 |
| 共享池的缓存局部性 | 共享 worker 池（`verifier-1…3`）把哪个条目落到哪个 worker 交给时序，修订改变一个上游条目就可能让**整池**脱靶；逐条目具名（`verifier-${fact.id}`）只损失自身 |
| 失效开关 | 第一**写动作**（现场子代理写工作区）或第一**现场 `world.run`** 使缓存转封闭：其后缓存的 world 读与「曾读/曾跑」的 ask 全部转现场；纯应答 ask 不受影响（FR-326） |

### 3.7.3 provider 错误：自适应重试、stall、ContextLimit

- **FR-351 模型侧错误不进脚本视野** 瞬态 provider 错误——限流、过载、网络错误、超时、未知 provider 错误——MUST 由运行时**不限次数地重试**，并随重试自适应调整扇出（并发）；脚本 MUST 看不到这类错误。因此宿主在写脚本时 MUST NOT 为 provider 错误写重试循环或 `try`/`catch`（那是死代码）；`try`/`catch` 留给逻辑失败——结果未过校验、gate 未过、world 读超上限、artifact 源文件缺失、`ContextLimit`。
- **FR-352 确定性 provider 错误 → stopped** 确定性模型侧错误——登录过期、模型不在套餐内、配额耗尽——MUST 使整个运行以 `stopped` 落定，stop 原因为 `provider`，并附 **error 块**指明修复方法（见 FR-360）；用户修好因后 resume。
- **FR-353 stall 通知** 运行处于 provider 重试（面板显示「等待 provider」徽标）时，它没坏、不需要宿主做任何事；自进入重试起满 **20 分钟**，引擎 MUST 发出**一次** stall 通知（不多发；后续策略见开放问题 3.11-9），且该通知 MUST 声明「无需宿主行动」。
- **FR-354 `ContextLimit`** 唯一能被脚本捕获的模型侧错误：ask 本身在压缩之后仍超出模型上下文。引擎 MUST 以可捕获错误 `ContextLimit` 交付给脚本；修复手段是拆小 ask（拆分输入、传路径不传内容）。

### 3.7.4 生命周期状态机

```
              CreateWorkflow/确认批准                       return 到达
   (无) ────────────────────────────▶ running ────────────▶ completed
                                        │  ▲                    │
                     AmendWorkflow(任意态)│  │ResumeWorkflowRun   │ AmendWorkflow
                          （铸新 id）     │  └──── 仅 stopped ──┘ │
                                        ▼  │                     ▼
              FillWorkflowHole（不换 id）   ├─▶ stopped ◀── provider/user/model/interrupted
                                        │                          │
                     脚本自身失败（未捕获抛出、超 cap、artifact 源缺失）
                                        ▼                          │
                                     errored ──(Resume 拒绝)──────┘
                                        │
                     AmendWorkflow ──▶ 旧运行置 superseded（无通知）+ 新 running
```

各态语义与允许操作：

| 终态 | 语义 | `ResumeWorkflowRun` | `AmendWorkflow` | `FillWorkflowHole` | 通知 |
| --- | --- | --- | --- | --- | --- |
| `completed` | 脚本 `return` 了 | 无意义（无可恢复），MUST 拒绝或空操作 | 允许（如给已完成的分析追加一个阶段） | 不适用 | 发送，按 UI-305 协议 |
| `errored` | **脚本自身**失败：未捕获抛出、越过 cap（如 report 条目上限）、artifact 源文件缺失等（对外错误标识 `ScriptError`，SKILL.md §13 以此名指称该情形） | **拒绝**——原样重放会在同一处再失败 | 允许且是**唯一修法**：编辑通知指名的脚本文件，以 `path` 提交 | 运行已不在飞行 → `hole_not_waiting` | 发送（含已 report 条目与 artifact 清单） |
| `stopped` | 被打停；原因见 FR-360 | **允许**，原样恢复（journal 重放） | 允许 | 运行不在飞行 → `hole_not_waiting`；先 resume 则洞重新等待并发通知 | 发送（含已 report 条目） |
| `superseded` | 被 amend 取代 | **不允许** | 不适用（它已是修订的产物） | 不适用 | **不发** |

- **FR-355 状态唯一性** 任一运行任一时刻恰处一个状态；运行结束后状态不可再变（`superseded` 只能由对它的 amend 一次性写入）。
- **FR-356 errored 的指引** errored 通知 MUST 指名该运行的脚本文件路径（`GetWorkflowRun` 以 `scriptPath` 报同一值），并说明：resume 会同样失败，修法是编辑该文件后 `AmendWorkflow { run_id, path }`。通知中的错误标识 MUST 为 `ScriptError`（SKILL.md §13 原文名）。至此 PRD 收录的错误标识全集为：`ScriptError`、`ContextLimit`、`ChannelDeadlock`、`ScriptStalled`、`ChannelClosed`、`script_unchanged`、`fill_unchanged`、`hole_not_waiting`。
- **FR-357 在飞 ask 的续起** 打停（含 amend 引发的打停）时在飞的 ask：修订脚本中该具名子代理的该 ask 文本未变 → 新运行中**从该 ask 处续起**；已落定部分一律自缓存/journal 重放（FR-321、FR-324）。
- **FR-358 查询工具（配套）** 引擎 MUST 配套提供：`GetWorkflowRun`（即时快照：状态、`scriptPath`、待答问题 `pendingQuestions` 含问题 id、等待中的洞）——适用于不能阻塞等待、或查看**其他会话**的运行；`ListWorkflowRuns`（枚举本项目全部运行，含他会话的）；`TaskOutput`（**阻塞**直至**本会话启动**的运行落定——等待工具；对他会话的运行不可见）；`ListSavedWorkflows`（发现已保存工作流）；`ListModels`（可解析的模型 id）。宿主 MUST NOT 轮询运行状态（完成自动通知，FR-309/UI-305）。
- **FR-359 通道停转是失败不是超时** 脚本级停转 MUST 使运行失败而非超时：无人再能发送的 channel 上有接收者等待 → `ChannelDeadlock`（消息指名各 channel）；其他永不落定的 promise → `ScriptStalled`。`close()` 后 `send` 抛出 `ChannelClosed`，脚本可捕获。

### 3.7.5 停止原因枚举（`stopped` 态）

- **FR-360 stop 原因 MUST 为以下四值之一**，并按行内指引呈现：
  | 原因 | 含义 | 通知指引 |
  | --- | --- | --- |
  | `user` | 用户手动停 | 别动它，除非用户要求 |
  | `model` | 宿主 agent 自己停的 | 宿主自知，无需转达 |
  | `interrupted` | 拥有它的宿主进程退出 | 应当 resume（journal 重放续跑） |
  | `provider` | 确定性模型侧错误（登录过期、配额等） | **附 error 块**指明修复；与用户解决因由后 resume |
  - 示例：`<stop-reason>provider</stop-reason>` + `<error>模型 id X 不在当前套餐内；将 subagent_model 改为套餐内模型或开通后 resume</error>` → 宿主与用户确认后 `ResumeWorkflowRun`。
- **FR-361 打停的落定等待** 任何打停（用户、宿主、amend）MUST 等待在飞请求落定/中止后再置终态；amend 还 MUST 在打停完成后才导入缓存并重启（FR-317）。

### 3.7.6 运行中可观测面（宿主呈现）

- **UI-303 运行中面板** 引擎 MUST 向宿主提供实时视图，至少含：phase 进度；**子代理卡片**（显示其人性化名字，即脚本作者为用户起的名字）；log 流（叙述行）；**report 条目随到随显**（已记录的条目在重放时不重复显示）；**artifact 卡片**（宿主呈现规格见第 4 章 §4.5；引擎推送载荷见第 5 章 UI-502）。
- **UI-304 artifact 卡片两族** `file`/`markdown` 卡片在发布后**立即可打开**（字节在发布时复制）；`chart`/`table`/`metrics`/`board` 是 `report(item, id)` 驱动的**实时投影**，随条目流入而生长，并**跨重放存活**（resume 后按 journal 重建）。
- **UI-305 终局通知与报告协议** 运行落定（completed 或 errored——stopped 亦携带条目）时，引擎 MUST 主动推送通知（宿主无需轮询），内容：脚本最终 `return` 值 + **全部** reported items + **artifact 清单**（每项：id、类型、版本号、是否 `primary`、字节数）。呈现协议 MUST 按序：**结论 → 逐条发现（每条带证据、`verified`/`unconfirmed` 标签、严重度）→ 核实了什么 → 没覆盖什么**；存在 `primary` artifact 时**置顶**（数据形状见第 2 章 FR-267；呈现细节见第 4 章 §4.9）。

### 3.7.7 escalation：子代理的运行中提问

- **FR-362 提问通知** 任何子代理可在运行中把阻塞性问题上报宿主（无需脚本开启任何开关）。通知 MUST 载明：run id、子代理名、问题原文及其附带的证据、**全局唯一问题 id**（前缀 `dwfq-`，原文规定形态、PRD 有意通用化——见第 1 章「id 形态声明」；宿主应答交互见第 4 章 §4.6，载荷语义见第 5 章 UI-503）。
- **FR-363 挂起范围** 只有提问的那个子代理在那**一个问题**上挂起；其兄弟子代理、脚本控制流、运行状态全部照常。**无超时**：一直等到被回答或运行被取消。
- **FR-364 应答语义** 宿主以 `ResolveWorkflowQuestion` 携该 `question_id` 应答；应答文本**逐字**成为该子代理那次工具调用的返回值，子代理自该处继续其回合。宿主不确定时 MAY 先 `GetWorkflowRun`（读 `pendingQuestions`）或向用户转问，再回来应答——没有任何东西会替宿主回答。
- **FR-365 防刷屏上限** 同一 ask 最多三次 escalation；第四次 MUST 作为**普通结果**返回，告知子代理自行按最佳判断继续。
- **FR-366 脚本坏了就修脚本** 问题若有答案（澄清、缺的事实、取舍），走 FR-364；若**脚本本身**错了（不可能通过的 gate、把工作路由给错误子代理的控制流），任何句子都修不了它——宿主 MUST 编辑运行脚本文件并 `AmendWorkflow`（FR-317）。escalation 让这次 amend 特别便宜：提出问题的 ask 从未落定，恰好位于缓存边界之外，其前的一切从旧运行零成本导入，它本身对着修好的脚本重跑。

### 3.7.8 hole：运行中生长（补洞交互流）

- **FR-367 流程闭环** 运行到达未填洞 → UI-302 通知 → 宿主读草稿该行附近（体在洞位编译、只见洞前绑定）→ 提交**只有语句**的体（先可在 `EvalWorkflowSnippet` 试车固定逻辑）→ `FillWorkflowHole` → 同一 run 继续（FR-332）；诊断则修指名文件以 `path` 重调，**不重发内联**。链式尾洞（每步一个新洞、直至某步 `return`）的写法守则见第 5 章；运行时保证是：重启在洞处续链，已完成步骤自 journal 重放（FR-348）。
- **FR-368 草稿即生效脚本** 每次成功补洞后，运行草稿被改写为生效脚本；此后宿主读到的草稿就是正在运行的脚本。对草稿文件的行做修订走 `AmendWorkflow`，不是直接改草稿——草稿文件里的行就是运行的**已记录脚本**。

---

## 3.8 样例走查：`AI-编码-CLI-选型调研.dwf.ts`

以一次真实运行留下的脚本为实例走查上述契约。脚本要点（引用行号为该文件实际行号）：

- **拓扑**：4 个 phase——`并行调研三个工具`（:55）、`汇总对比并给出推荐`（:81）、`换人审读初稿`（:90）、`按意见修订并发布报告`（:96）；5 个具名子代理——`调研员·Claude Code` / `调研员·Codex CLI` / `调研员·Gemini CLI`（:61，`map` 内模板名，满足唯一性）、`汇总编辑`（:82，跨两轮 ask 复用上下文）、`独立审读员`（:91，fresh eyes）。
- ** JOIN**：:78-79 注释声明唯一 barrier——下一步汇总需要每份调研在场；每个调研员的 `catch`（:59-69）是**逻辑失败**兜底（单个工具调研失败换 `null` 并 log），不是 provider 错误兜底——provider 错误根本到不了脚本（FR-351）。
- **条目与 artifact**：每个成功的 profile 落地即 `report(...)`（:74，逐条发布而非攒数组——失败也保住成果，FR-349）；发布 markdown artifact 并标 `primary: true`（:101-105）；最终 `return` 为四字段报告形状（:107-124）。
- **无 `world.run`、无工作区写**：确认窗的命令集为空；本脚本的缓存全程开放（无写动作触发 FR-326 失效开关）。

**场景 A｜正常完成。** 提交（内联或 path）→ 编译干净 → 确认窗：phase 图 4 节点（「并行调研三个工具」→「汇总对比并给出推荐」→「换人审读初稿」→「按意见修订并发布报告」，箭头按数据流推断）、命令集为空、脚本全文 → 批准 → 后台启动，返回 run id 与草稿路径（FR-309）。运行中面板：3 张调研员卡片并行、`report` 条目随到随显（UI-303）→ join → `汇总编辑` 第一次 ask → `独立审读员` ask → `汇总编辑` 第二次 ask → artifact `report` v1（primary）发布 → `completed`。终局通知按 UI-305：`conclusion`（最终推荐 + 演示说明）→ 3 条 findings（均 `unconfirmed`、severity `low`，各附来源 URL 作证据）→ `verified` 两条 → `notCovered` 两条 → artifact 清单（`report` / markdown / v1 / primary / 字节数）。

**场景 B｜provider 配额中断。** 设 `调研员·Codex CLI` 的 ask 进行中触发确定性配额错误：运行时确认其为确定性错误（FR-352），整运行置 `stopped`，stop 原因 `provider`，error 块指明「开通配额后 resume」。已落定的 `调研员·Claude Code` ask 与其 `report` 条目在通知中照常送达（FR-349b）。用户开通配额后 `ResumeWorkflowRun`：已完成 ask 自 journal 重放（零 token），未落定的 ask 现场重跑，运行沿原 journal 继续——script 脚本里的 `catch` 全程未感知（FR-351）。

**场景 C｜运行中修订（换调研对象）。** 用户在 `汇总对比` 进行中要求把 Gemini CLI 换成 Aider。宿主编辑草稿（`tools` 数组一项），`AmendWorkflow { run_id, path }` 一次调用：打停前任 → 导入落定工作 → 以修订脚本重启（FR-317）。缓存判定（FR-324/325）：`调研员·Claude Code`、`调研员·Codex CLI` 的 ask 文本逐字节一致 → 零 token 命中；`调研员·Gemini CLI` 消失、`调研员·Aider` 新增 → 现场；`汇总编辑` 第一 ask 文本含 `JSON.stringify(profiles)`——上游 profiles 变了 → 文本变 → 缓存失效，现场重跑；`独立审读员` 与 `汇总编辑` 第二 ask 依赖其输出 → 级联失效，现场。前任置 `superseded`、不发通知；新 run id 携 `resumedFrom` 指向前任（FR-319/323）。本例全程无写动作，缓存失效只由 ask 文本变化驱动。

**场景 D｜errored 与修法。** 设修订后 `artifact.markdown` 因宿主环境无 artifact 存储而抛出且未被捕获（发布拒绝可捕获，脚本未捕）→ 运行 `errored`。`ResumeWorkflowRun` 被拒（重放会在同一处再失败，FR-355 表）；通知指名 `scriptPath` 并给出修法：编辑该文件（例如给发布包上 `try`/`catch` 交给子代理修复后重发布），`AmendWorkflow { run_id, path }`。已 `report` 的条目在 errored 通知中完整送达（FR-349b）。

**场景 E｜用户手停与 resume。** 用户在「换人审读初稿」阶段手动停止 → `stopped` / 原因 `user` → 指引「别动它，除非用户要求」；用户改主意后 `ResumeWorkflowRun`：前三 phase 已落定步骤自 journal 重放，运行停在原处继续。若此时草稿被顺带改过，走的就不再是 resume 而是 amend（字节变了）。

---

## 3.9 非功能需求

- **NFR-301 诊断可机器解析** 诊断格式（FR-306）MUST 稳定、可被宿主以正则解析；行列 MUST 1-based 并与所指文件计数一致。
- **NFR-302 缓存零 token** 缓存命中 MUST 消耗零模型 token（从记录结果落定）；引擎 MUST NOT 为命中项发起任何模型请求。
- **NFR-303 journal 先落盘** 任何 ask/读/命令结果的记录 MUST 在其可被重放之前持久化（进程随时可能被打断，FR-350）。
- **NFR-304 通知主动推送** 运行落定、escalation、hole 等待、stall 通知 MUST 主动推送宿主；引擎 MUST NOT 要求宿主轮询（FR-358 的查询工具仅供建立确认快照用）。
- **NFR-305 诊断即无副作用不变式** FR-305 的五处「未运行任何东西」MUST 为硬不变式，任何诊断路径不得产生 journal、后台任务或文件写入（草稿落盘本身除外——它是诊断的载体）。
- **NFR-306 确认豁免判定** 确认豁免/强制（FR-328/329）MUST 基于运行的会话归属与 provider 集合判定，宿主不可绕过。
- **NFR-307 幂等防护** `script_unchanged` / `fill_unchanged` MUST 在任何等价输入下行为一致，且绝不产生副作用。

---

## 3.10 需求与素材对照索引

| 需求组 | 素材出处 |
| --- | --- |
| 工具门禁/五工具契约 | `SKILL.md` §16（行 1069–1631） |
| 草稿落盘/诊断/修复流 | `SKILL.md` §13（行 762–768） |
| 确认窗（phase 图/命令集/全文） | `SKILL.md` §8（行 413–495）、§16.1（行 1098） |
| Amend/缓存/确认豁免 | `SKILL.md` §13（行 770–849）、§16.4（行 1488–1543） |
| Fill/hole 通知/9011/`hole_not_waiting` | `SKILL.md` §15（行 894–1055）、§16.7（行 1607–1631） |
| Save/元数据块/args | `SKILL.md` §16.5（行 1545–1585） |
| Eval/缺席 API/caps | `SKILL.md` §16.6（行 1587–1605） |
| journal/重放/report 送达 | `SKILL.md` §16.2（行 1188–1204）、patterns.md #8 |
| provider 重试/stall/`ContextLimit` | `SKILL.md` §16.3（行 1470–1476）、§13（行 795–797）、patterns.md #8 |
| 状态机/停止原因 | `SKILL.md` §13（行 781–797） |
| escalation/问题 id/三问上限 | `SKILL.md` §14（行 851–889） |
| 亲历交互事实 1–10 | 本 ask 给定，已分别落入 FR-301/302、FR-304–309、UI-301/303/305、FR-362–370、UI-302、FR-349/353、FR-355–364、FR-317/324、FR-351–356 |
| 样例脚本走查 | `.zcode/workflow-drafts/AI-编码-CLI-选型调研.dwf.ts`（全文 124 行） |

---

## 3.11 开放问题

规格原文（`SKILL.md`）未规定、实现前需产品拍板：

1. **确认窗拒绝分支**：用户在确认窗拒绝/关闭后，引擎与草稿的确切状态（草稿保留？运行计数？）未定义；仅知「批准→后台启动」。
2. **run id 格式**：真实运行的 id 格式与唯一性作用域未规定（仅片段占位 id 的 `dwfeval-` 前缀有规定）。
3. **重试退避算法**：provider 瞬态错误「不限次数重试」已定，但退避曲线、单次重试间隔上限、自适应扇出的具体策略未规定（建议指数退避 + 抖动，属实现建议非规格）。
4. **`max_concurrency` 默认值**：未传时的默认并发上限与绝对上限未规定。
5. **`$reasoningLevel` 取值集**：合法后缀集合及其与 `ListModels` 返回的关系未规定。
6. **journal 存储介质与格式**：语义与持久性要求见 FR-347/FR-350；存哪里、什么格式、保留多久未规定——决策归属第 5 章 5.6-Q2（单一归属点，本章不重复开题）。
7. **诊断码目录**：已知固定码 9001（facade 可调用对象被存储/别名后调用）、9011（体点名未在白名单的模型）、9012（hole 书写规则）；完整错误码枚举与各工具参数错误的码表未规定。
8. **站点 id/问题 id 生成算法**：`hole#<十六进制>` 与 `dwfq-…` 的十六进制来源（内容散列还是计数器）未规定；仅知洞的站点 id 由洞名派生、同深度下保持短小。
9. **stall 重复提醒**：规格写明 20 分钟后发**一次**「等待 provider」提示；之后是否允许再次提醒未规定。
10. **交互事实与规格的表述差**：交互事实记录诊断为「{文件}:{行}:{列} {消息}」，规格原文为 `{path}:L{line}:C{column} {message}`；本文按二者并收（FR-306），产品需选定唯一展示格式。
11. **无声明时的 `args`**：`path`/`saved` 未声明参数而调用方传了 `args`——静默忽略还是拒绝，未规定（脚本内 `args` 恒为定义对象，运行时不受影响）。
12. **内联脚本缺 `name` 的默认名策略**：规格要求宿主「总是传」，引擎侧缺省行为未规定。
13. **phase 图箭头推断精度**：依赖箭头「按脚本结构推断」；经 `channel`/共享变量等非直接数据流的边如何呈现未规定。
14. **片段 `world.run` 确认被拒后的行为**：中止整个调用还是仅跳过该命令，未规定。
15. **加载判定的归属与标记**：FR-301／UI-402／AC-510 要求「方法论文档未于本会话加载」时拒绝五个创作工具，但「已加载」由谁判定、以何标记承载（会话级状态、宿主注入、资产是否需经引擎校验登记）规格原文未规定；实现前需产品拍板（与第 5 章 FR-503 的版本校验相衔接）。

# 第 4 章 端到端交互与 UI 规格

> 本章规定工作流功能在宿主产品中的完整用户旅程交互与 UI。全部行为出自权威规格 SKILL.md（dynamic-workflows authoring contract，唯一权威原文）及补充素材 patterns.md / examples.md / 一份真实示例脚本（`.zcode/workflow-drafts/AI-编码-CLI-选型调研.dwf.ts`）；每条需求标注素材出处。素材未覆盖而实现又必需的点，集中列于 §4.15「开放问题」，不作臆测。

## 4.0 范围、读者与约定

**读者**：负责实现本产品的 AI agent（vibecoding）。每条需求以 MUST/SHOULD/MAY 措辞，具体到可直接动手；关键行为给输入→输出示例（示例中的 id、路径、字节数均为示意，格式以实现为准）。

**角色**（角色定义见第 1 章 §1.3〈用户角色〉，术语表见第 1 章 §1.5）：

- **引擎**：编排运行时与工具层（含编译器、journal 与缓存）；运行时内部语义见第 3 章。
- **宿主**：承载引擎的 agent 产品（CLI/桌面等）。
- **宿主主 agent**：宿主内与用户对话的主 AI agent。它加载方法论文档、设计子代理拓扑、提交脚本、应答 escalation、补洞、amend/resume——它也是本章许多交互的「操作者」。
- **宿主 UI**：用户实际看到的表面——触发入口、确认窗、运行面板、通知。

**编号约定**：本章需求编号形如 `FR-4xx`／`UI-4xx`／`NFR-4xx`／`OPT-4xx`（4 为章号，与第 1 章 `FR-1.x`、第 2/3/5 章的 `FR-2xx/3xx/5xx` 区分）。凡写「素材：SKILL.md §n」指权威规格对应小节；「亲历事实 n」指任务提炼的十条真实运行行为（§4.14 有完整追溯表，每条事实均已落成需求）。

**通用化约定**：正文一律以「引擎」「宿主」自称；「zcode」一词仅在『参考实现』语境出现（如草稿区路径）；任何需求 MUST NOT 依赖特定产品独有的模型、功能或界面（形态无关性见 NFR-408 与 §4.12）。

**互引约定**：facade API 与编译规则见第 2 章；五个创作工具的字段与运行时语义（journal、缓存、调度、终态机）见第 3 章；方法论资产与三类适配层见第 5 章。本章只规定这些机制在交互层如何呈现与操作。

## 4.1 旅程总览

一次工作流交互的完整旅程（①–⑨ 对应 §4.2–§4.10）：

```
用户 ── 斜杠命令 / 自然语言点名 workflow ──▶ 宿主主 agent
 ① 触发：主 agent 加载方法论文档（authoring contract）      §4.2
 ② 设计子代理拓扑，提交脚本（内联 script 或 path）          §4.3
 ③ 编译诊断循环：失败 → 编辑草稿文件 → 以 path 重提交       §4.3
 ④ 确认窗：phase 图 + 将执行的命令集 + 脚本全文             §4.4
 ⑤ 后台运行：返回 run id 与脚本路径；运行面板实时呈现        §4.5
 ⑥ 中途交互：escalation 应答 ／ hole 补洞（同一 run 内）     §4.6 §4.7
 ⑦ 运行中与事后修改：amend（停+导入+重启）／resume           §4.8
 ⑧ 完成通知：return + 全部条目 + artifact 清单；报告协议     §4.9
 ⑨ 终态处理：completed / errored / stopped / superseded     §4.10
```

两条主线规则贯穿全程：

- **后台与推送**：run 一经批准即在后台执行；一切后续交付以通知推送，宿主与主 agent 的契约 MUST NOT 依赖轮询（NFR-401）。
- **用户语言**：用户直接读到的六类文案——phase 名、子代理名、log 行、artifact 标题与正文、报告四字段、escalation 问题——由脚本以会话语言写出，宿主 UI 原样呈现（UI-447、NFR-403）。

## 4.2 阶段一：触发

- **UI-401（MUST）显式触发**。宿主 MUST 提供「显式触发」入口：斜杠命令（如 `/workflow`），或用户在自然语言中把 workflow/工作流点名为手段（"用工作流""use a workflow"，任何措辞均算）。主 agent MUST NOT 因任务「看起来像编排」而自行启动工作流。示例：
  > 用户：「帮我调研这三个 CLI」→ 不触发（走普通委托或主 agent 自答）。
  > 用户：「**用工作流**帮我调研这三个 CLI」→ 触发；此后只讨论脚本该多大，不再讨论要不要用工作流。

  素材：SKILL.md §1。

- **UI-402（MUST）方法论文档门**。触发后，主 agent MUST 先加载方法论文档（authoring contract），才能调用五个创作工具：`CreateWorkflow`、`AmendWorkflow`、`FillWorkflowHole`、`SaveWorkflow`、`EvalWorkflowSnippet`。文档未加载时，这五个工具 MUST 拒绝执行并提示先加载。唯一例外：按名称运行已保存的工作流（`saved` 源）不需要加载文档。素材：SKILL.md §16 前言、§16.1。

- **UI-403（SHOULD）保存库优先**。主 agent 在从头创作前 SHOULD 先查询宿主的已保存工作流库（如 `ListSavedWorkflows`）；用户保存过且适用的，优先建议直接按名运行，而不是重写一份。素材：SKILL.md §16.1。

- **FR-401（MUST）设计静默**。主 agent 基于方法论文档设计子代理拓扑（子代理数量与命名、独立/共享上下文、门控命令、phase 划分），并在提交前完成。宿主 UI MUST NOT 在设计过程中插入用户交互；用户看到的下一个界面是诊断列表（编译失败）或确认窗（编译干净）。素材：SKILL.md §1–§8 + 亲历事实 1。

- **FR-402（MUST）saved 源参数前置校验**。以名称运行保存的工作流时，引擎 MUST 在任何东西运行之前按其声明的参数定义校验 `args`（缺必填、类型不符即报错），校验失败不进入编译与运行。素材：SKILL.md §16.1。

## 4.3 阶段二：提交与编译诊断循环

- **UI-404（MUST）双载体提交**。提交 MUST 支持且仅支持二选一：内联 `script`（一次性脚本）或 `path`（磁盘文件）。提交可附带运行标签 `name`（用户语言），该标签 MUST 贯穿运行卡片、通知与草稿文件名。素材：SKILL.md §16.1 + 亲历事实 2。

- **FR-403（MUST）草稿落盘**。内联提交的脚本在编译前 MUST 先落盘到宿主草稿区；无论编译成败，结果 MUST 把草稿文件路径交还给主 agent。参考实现（zcode）中草稿区为 `.zcode/workflow-drafts/`，机器所有、被版本控制忽略；通用要求是：草稿区由宿主管理、对用户仓库无侵入。素材：SKILL.md §13、§16.1。

- **UI-405（MUST）诊断呈现**。编译失败时，结果 MUST 同时包含三件事：诊断列表（每条格式 `{文件}:{行}:{列} {消息}`，行列为脚本文件内坐标）、草稿文件路径、明确声明「**未运行任何东西**」。输入→输出示例（示意）：
  > 输入：内联提交一段把 `string` 赋给 `number` 变量的脚本。
  > 输出：
  > ```
  > 编译失败，未运行任何东西。
  > 草稿：.zcode/workflow-drafts/选型对比.dwf.ts
  > 诊断：
  > 1. .zcode/workflow-drafts/选型对比.dwf.ts:12:9  Type 'string' is not assignable to type 'number'.
  > ```

  素材：SKILL.md §13 + 亲历事实 2。

- **UI-406（MUST）修复循环**。收到诊断后，主 agent MUST 编辑诊断所指的草稿文件，然后以 `path` 重新提交；MUST NOT 把脚本全文重新内联发送一遍（重发代价高且可能拖垮 provider）。仅当结果未指名文件时才允许内联重试。素材：SKILL.md §13 + 亲历事实 2。

- **UI-407（MUST）干净即确认**。编译干净后 MUST 自动进入确认窗（§4.4），不需要任何额外的「提交后」动作。素材：SKILL.md §16.1 + 亲历事实 2。

- **UI-408（MUST）草稿编辑无窗**。草稿区是机器所有的工作区：编辑草稿文件 MUST NOT 触发任何确认窗；确认窗只立在「文件 → 运行」的提交动作上。素材：SKILL.md §13。

- **FR-404（MUST）片段试验台**。宿主 MUST 提供同步片段求值工具（`EvalWorkflowSnippet`）：与真实运行同一编译器与执行路径、同步返回、不落 journal、不启动后台任务、不持久化任何东西；片段含 `world.run` 时 MUST 先征求用户确认再执行；编译失败时同样「未运行任何东西」。该工具服务 §4.3 的设计阶段（先验证 glob/grep/门控解析等固定逻辑）与 §4.7 的补洞撰写。素材：SKILL.md §6、§16.6。

## 4.4 阶段三：确认窗

确认窗是 run 的唯一出生门：无论脚本来自内联、`path` 还是 `saved`，启动前都必须过窗（amend 与补洞的窗规则见 §4.8 / §4.7）。确认窗 MUST 按任务概览、执行影响与权限、执行计划、执行详情、操作五层组织信息（§4.4.1）。

- **UI-409（MUST）phase 图**。确认窗 MUST 展示 phase 图：每个 phase 一个节点；节点间的依赖箭头由引擎对脚本数据流的静态推断得出（推断依据见第 1 章 FR-1.12 与第 2 章 NFR-202）；同名 marker 合并为一个节点——循环体保持一个框，三十步的脚本仍是一张可读的图。素材：SKILL.md §7、§8 + 亲历事实 3。

- **UI-410（MUST）命令集**。确认窗 MUST 列出本次运行将执行的命令集：脚本内全部 `world.run` 命令名的列表。命令名是编译期字面量，运行时值（路径、参数、轮次）只出现在 args 数组——用户批准的正是这份「会在机器上跑什么」的白名单。素材：SKILL.md §5、§16.3 + 亲历事实 3。

- **UI-411（MUST）脚本全文**。确认窗 MUST 展示实际提交的脚本全文（三种来源都展示真实脚本）。素材：SKILL.md §16.1 + 亲历事实 3。

- **UI-412（MUST）批准后果**。用户批准后：run 在后台启动；结果 MUST 返回 run id 与脚本文件路径；并 MUST 明示「**完成会自动通知，无需轮询**」。示例（示意）：
  > ```
  > 已批准，运行已在后台启动。
  > run id：wf-7c2a91
  > 脚本：.zcode/workflow-drafts/选型对比.dwf.ts
  > 完成会自动通知，无需轮询。
  > ```

  素材：SKILL.md §13、§16.1 + 亲历事实 3。

### 4.4.1 结构化确认窗（2026-12-05 优化）

纯文本堆砌无法让用户快速回答「要执行什么、要确认什么」。确认窗 MUST 把静态清单组织为五层信息，并让用户按「理解任务 → 了解影响 → 检查计划 → 按需审查脚本 → 批准执行」的顺序完成决策。信息未提供时 MUST 如实留空或说明，不得编造。

- **UI-452（MUST）任务概览**。确认窗顶部 MUST 展示：运行名称（`name`）、一句话运行目的（`purpose`；saved 来源缺省用其 `description`）、脚本来源（inline/path/saved）、草稿路径、规模（阶段/子代理/命令/产物/洞/模型）与确认有效期。
- **UI-453（MUST）执行影响与权限**。确认窗 MUST 从命令名与字面量参数、`files`/`git` 使用、子代理与 artifact 声明中**保守地**推导并展示：影响等级（低/中/高）、影响摘要、具体变更项、风险项与权限项。未知命令不得被断言为「会修改」；含远程推送/发布/合并等操作时 MUST 明确提示不可自动回滚，参数含运行时值时 MUST 说明实际参数在运行时才确定。
- **UI-454（MUST）执行计划**。确认窗 MUST 以垂直阶段时间轴展示每个 phase：序号、名称、可选的 `phase(name, description)` 说明、循环/并行标记、负责子代理（叶子任务）、本阶段命令与产物、前置阶段（入边）与洞。阶段 MUST 可展开查看上述明细；MUST 支持「全部展开/收起」。
- **UI-455（MUST）执行详情**。确认窗 MUST 以页签或等价分组提供「执行计划」「命令与权限」「脚本」三类详情，覆盖：运行配置（并发上限、子代理模型、确认有效期）、命令白名单（命令名、已观察到的字面量参数、按阶段归属、风险）、预期产物（id/kind/primary/阶段）与提交脚本全文。
- **UI-456（MUST）操作**。确认窗 MUST 提供三个互斥操作：**批准运行**（按原选项标签回答并启动）、**请求修改**（不启动；把修改意见回传主 agent，脚本修改后重新进入确认）与**取消**（不启动；保留草稿）。提交中 MUST 禁用重复操作；请求修改 MUST 允许填写文字意见，也允许只表达「要改」而不填具体意见。
- **UI-457（MUST）决策顺序**。确认窗的默认视图 MUST 依次呈现任务概览、执行影响、执行计划；脚本全文 MUST 在需要时一次点击可达，不默认占据首屏。操作区 MUST 固定在弹窗底部，批准与取消不得被折叠进二级菜单。
- **UI-458（MUST）回退**。宿主不支持富确认窗时，MUST 退回为可读的 Markdown 确认文档（任务概览、影响与权限、执行计划、执行详情、脚本）与原有问题卡片/对话确认；**不得**因富 UI 缺失而跳过确认。
- **UI-459（MUST）无隐藏副作用**。确认窗 MUST NOT 在用户操作前启动运行、写工作区或调用命令；「请求修改」MUST NOT 创建运行。确认卡片中的结构化数据 MUST 与实际提交的脚本、清单同源（NFR-201 的单一来源）。

## 4.5 阶段四：后台运行与运行面板

run 在后台执行期间，宿主 UI 以「运行面板」承载全部过程信息。最小信息集 = 以下 UI-413 至 UI-419 的并集。

- **UI-413（MUST）phase 进度**。面板 MUST 展示 phase 进度：当前所处 phase 与已走过的时间线；图与确认窗的 phase 图同构（同名循环仍是一个节点）。素材：SKILL.md §8 + 亲历事实 4。

- **UI-414（MUST）子代理卡片**。每个子代理一张卡片，显示其人性化名字——名字由脚本以会话语言给出（如「调研员·Claude Code」「独立审读员」），不是 `reviewer_2`、`节点3` 这类机制标签；名字即身份，运行内唯一。素材：SKILL.md §9、§16.2 + 亲历事实 4。

- **UI-415（MUST）log 流**。`log(...)` 产生的叙述行 MUST 以日志流按发生顺序呈现。素材：SKILL.md §10 + 亲历事实 4。

- **UI-416（MUST）report 条目随到随显**。`report(item)` 条目 MUST 随到随显（同时进入运行的 Results）。条目已记录在 journal：resume/重放后宿主 MUST NOT 重复显示同一条件目（幂等，见 NFR-404）。素材：SKILL.md §10、§16.2 + 亲历事实 4。

- **UI-417（MUST）artifact 卡片两类行为**。运行面板中的 artifact 卡片 MUST 按两类呈现：
  - **CONTENT（`artifact.file` / `artifact.markdown`）**：发布成功后卡片**立即可打开**（字节在发布时已拷贝）；同一 id 再次发布产生下一版本并保留旧版本。
  - **PRESET（`chart` / `table` / `metrics` / `board`）**：由 `report(item, id)` 驱动的**实时投影**——条目到达即长出一点/一行/一格/一卡；投影**跨重放存活**（resume 后从 journal 重建，不丢不重）。

  素材：SKILL.md §10、§16.2 + 亲历事实 4。

- **UI-418（MUST）provider 等待态**。限流、过载、网络抖动等瞬时 provider 错误由引擎自动重试，不进入脚本视野、不算失败；面板 MUST 以「等待 provider」徽标表达该状态。等待持续 20 分钟时，引擎 MUST 发出**恰好一次** stall 提示（发出主体以第 3 章 FR-353 与第 5 章 UI-507 为准，宿主仅经通知面呈现）；此后仍不需要用户做任何事。素材：SKILL.md §13、§16.3 + 亲历事实 10。

- **UI-419（MUST）挂起态不改变 run 状态**。子代理 escalation 挂起或 run 等待补洞时，run 的状态仍是「运行中」；宿主 MUST 把等待呈现在对应的子代理卡片/phase 站点上，而不是把 run 标成终态。素材：SKILL.md §14、§15 + 亲历事实 4。

运行面板示意（phase 名与子代理名取自真实示例脚本，id/字节数为示意）：

```
「AI 编码 CLI 选型对比」 · 运行中 · 当前 phase：汇总对比并给出推荐
  ✓ 并行调研三个工具        [调研员·Claude Code ✓][调研员·Codex CLI ✓][调研员·Gemini CLI ✓]
  ▶ 汇总对比并给出推荐      [汇总编辑 · 生成中]
  ○ 换人审读初稿
  ○ 按意见修订并发布报告
log  派出 3 名调研员，每人负责一个工具
log  Codex CLI 调研失败，本次对比将跳过它
条目  {tool: "Claude Code", bestFor: "…", pricing: "…"} · 刚刚
卡片  [AI 编码 CLI 选型对比] markdown · primary（发布后即可打开）
```

- **FR-405（MUST）run 查询接口**。宿主 MUST 提供三类查询：
  1. **阻塞等待**：等待**本会话启动的** run 结算（其他会话的 run 对它不可见）；
  2. **即时快照**：不阻塞，可看任何 run；至少含状态、stop 原因、scriptPath、待应答问题列表（`pendingQuestions`，含 question id）、等待中的 holes；
  3. **run 列表**：项目内全部 run，含其他会话启动的。

  工具语义的运行时定义见第 3 章 FR-358。

  素材：SKILL.md §13（`TaskOutput` / `GetWorkflowRun` / `ListWorkflowRuns`）、§14、§16.4。

## 4.6 阶段五：escalation——子代理提问与应答

子代理在运行中遇到「不归它决定、只有 run 发起方知道」的阻塞问题时，向主 agent 升级提问。这是脚本无法设计掉的唯一逃生门（方法论文档要求 persona 把「如实升级」写成廉价动作，见第 5 章 §5.1；运行时行为规格见第 3 章 §3.7.7）。

- **UI-420（MUST）通知字段**。escalation 通知 MUST 携带：run id、提问子代理的名字、问题原文及其附带的证据、全局唯一 question id（形如 `dwfq-…`）。示例（示意）：
  > ```
  > [escalation] run wf-7c2a91 · 子代理「评审员·src/auth.ts」
  > 问题：门控要求覆盖率 96%，但本仓库测试最多只能测到 94%，按现脚本无法通过。
  > 证据：npm test -- --coverage 的输出（附）。
  > question_id：dwfq-7c1e9a04
  > ```

  素材：SKILL.md §14 + 亲历事实 5。

- **UI-421（MUST）单点挂起**。只有提问的那个子代理在**那一次 ask** 上挂起；它的兄弟子代理、脚本的其余控制流、run 的状态全部照常推进。素材：SKILL.md §14 + 亲历事实 5。

- **UI-422（MUST）不超时**。挂起 MUST NOT 设超时：一直等到被应答，或 run 被取消。主 agent 可以先去干别的，但通知不得丢失。素材：SKILL.md §14 + 亲历事实 5（另见 NFR-402）。

- **UI-423（MUST）应答语义**。主 agent 以应答接口（question id + 答复文本）回答；答复**原文逐字**成为该子代理那次工具调用的返回值，子代理从该点继续它的回合。示例：
  > 应答：`ResolveWorkflowQuestion(question_id="dwfq-7c1e9a04", text="94 可接受，按 94 判定。")`
  > 效果：「94 可接受，按 94 判定。」逐字成为「评审员·src/auth.ts」本次 ask 的返回结果。

  素材：SKILL.md §14 + 亲历事实 5。

- **UI-424（MUST）两条处置路径**。主 agent MUST 按二分处置 escalation：
  1. **问题有答案**（澄清、缺失事实、只有发起人能做的取舍）→ 应答；拿不准就先看快照（FR-405）或转问用户，再回来应答——没有任何东西会替它回答；
  2. **脚本本身是坏的**（门控不可能通过、控制流路由错了）→ 不答，编辑 run 的脚本文件走 amend（§4.8）。escalation 的挂起点恰好落在缓存边界之前，使 amend 便宜：挂起前的一切从旧 run 零成本导入，只有被改处真正重跑。

  素材：SKILL.md §14 + 亲历事实 5。

- **UI-425（MUST）快照兜底**。通知未到达时，run 快照 MUST 列出全部待应答问题（含 question id）与等待中的 holes——这是主 agent 检查「run 是不是在等我」的方式。素材：SKILL.md §14。

- **FR-406（MUST）升级上限**。同一次 ask 至多三次 escalation；第四次引擎 MUST 不再发出通知，而是向子代理返回一条「按你自己的最佳判断继续」的普通结果（防滥用守卫）。素材：SKILL.md §14。

## 4.7 阶段六：hole——运行中生长

hole 是主 agent 留在脚本里的「类型化空位」：run 跑到那里就停下来等一段**代码**（不是答案——答案归子代理 ask）。补洞让脚本随运行所学生长。

- **UI-426（MUST）hole 通知字段**。run 到达未填 hole 时，通知 MUST 携带：run id、站点 id（形如 `hole#十六进制`）、hole 名、类型契约 `T`、prompt（**含运行时插值后的实际值**）、草稿路径与 hole 所在行号、前序 phase 名与后续 phase 名（字段语义的运行时定义见第 3 章 UI-302 与第 5 章 UI-504）。示例（示意）：
  > ```
  > [hole] run wf-7c2a91 等待补洞
  > hole_id：hole#21b40fca
  > 名称：第1步：决定导览结构
  > 类型契约：T = Guide
  > prompt：盘点：
  > - src/：源码
  > - docs/：文档
  > 草稿：.zcode/workflow-drafts/仓库导览.dwf.ts:18
  > 前序 phase：「盘点仓库顶层目录」｜后续 phase：暂无（尾洞）
  > ```

  素材：SKILL.md §15 + 亲历事实 6。

- **UI-427（MUST）补洞提交**。补洞 = 用补洞接口（`FillWorkflowHole`：run_id + hole_id + `script`/`path` 二选一）提交一段**代码体**：内容仅为语句（不含 `hole(...)` 调用、不含箭头包装），返回值满足 `T`，或以新的尾洞结束（链式生长）。素材：SKILL.md §15、§16.7 + 亲历事实 6。

- **UI-428（MUST）同 run 继续**。补洞成功后 run MUST 在**原 run 内**继续：run id 与 journal 不变、子代理不重建；响应 MUST 指明新增的 phase，以及已被改写为**生效脚本**（effective script）的草稿路径——此后 resume 重放、amend 修订、保存复用所依据的都是这份生效脚本。素材：SKILL.md §15、§16.7 + 亲历事实 6。

- **UI-429（MUST）补洞诊断循环**。补洞体编译失败时：未拼接任何内容、hole 继续等待；修复循环与 §4.3 相同（编辑响应指名的 fill 文件后以 `path` 重提交，禁止重发内联全文）；与上次被拒尝试字节相同的提交 MUST 以 `fill_unchanged` 拒绝。诊断锚定：体内的问题锚定 fill 文件，体外的问题锚定 run 的草稿。素材：SKILL.md §15、§16.7。

- **UI-430（MUST）hole_not_waiting 语义**。hole 不在等待时（已填、尚未到达、id 不明），补洞调用 MUST 以 `hole_not_waiting` 拒绝并说明原因；stopped 的 run 先 resume，到达该 hole 时会重新发出等待（错误语义的权威定义见第 3 章 FR-334）。素材：SKILL.md §16.7。

- **UI-431（MUST）补洞确认窗**。本会话启动的 run 直接填、无窗；否则确认窗 MUST 展示补洞体新增的 station（新 phase/子代理）与其新增的 `world.run` 命令。素材：SKILL.md §16.7。

- **UI-432（MUST）模型约束提示**。补洞体只能使用 run 启动时已声明的模型；引入其他模型 MUST 以编译诊断（9011）拒绝，并提示「要加模型请 amend 该 run」。素材：SKILL.md §16.7。

## 4.8 阶段七：amend 与 resume

- **UI-433（MUST）amend 一体化**。amend（`AmendWorkflow`）是一次调用完成三件事的复合操作：**打停前代 → 把已完成工作导入为缓存 → 以修订脚本启动新 run**。宿主 MUST NOT 要求或诱导「先手动停止再 amend」，也 MUST NOT 用「从头新建」替代 amend。素材：SKILL.md §13、§16.4 + 亲历事实 9。

- **UI-434（MUST）作用域**。amend 适用于本项目的**任何** run：completed、errored、stopped、以及仍在运行中的（运行中的前代在同一次调用里被停止并取代）。素材：SKILL.md §16.4 + 亲历事实 9。

- **UI-435（MUST）结果指名两代**。amend 结果 MUST 指明被取代的 run（若有）与新 run 的 id；被取代 run 在面板上显示为 superseded 且 MUST NOT 另发通知；新 run 结算时才通知。主 agent MUST NOT 等待或轮询新 run。示例（示意）：
  > ```
  > 已修订并重启。
  > 取代：wf-7c2a91（superseded，不再通知）
  > 新 run：wf-9d41c2
  > 完成会自动通知，无需轮询。
  > ```

  素材：SKILL.md §13、§16.4 + 亲历事实 8。

- **UI-436（MUST）amend 确认窗规则**。本会话启动的 run（经 `CreateWorkflow`、此前 amend 或工作流中心）被修改时**无窗**——运行中也一样；以下三种情况 MUST 出窗：用户手动停的 run、其他会话启动的 run、以及会把子代理切到另一 provider 的修改（这一选择属于用户）。素材：SKILL.md §16.4。

- **UI-437（MUST）跨会话限制**。其他会话启动且仍在运行的 run，从本会话发起的 amend/补洞 MUST 被拒绝（只有那个会话能操作它）；对它的只读快照与列表不受限。素材：SKILL.md §16.4、§13。

- **UI-438（MUST）仅改设置**。对仍在运行的 run：
  - 仅传 `run_id + max_concurrency` → 引擎**原地调参**：同一 run、不打停、不重跑；
  - 仅改其他设置（如 `subagent_model`）→ 仍打停并以新 run 重启；在途工作重跑，但同名子代理**未被改动的未完成 ask** 从中断处继续，而不是从头再来。

  素材：SKILL.md §16.4。

- **UI-439（MUST）script_unchanged**。以 `path` 提交 amend 而文件字节与该 run 实际运行的版本一致、且调用未改 `max_concurrency`/`subagent_model` 时，MUST 以 `script_unchanged` 拒绝：不打停任何东西、不创建任何东西，并提示「编辑未落盘」。示例（示意）：
  > ```
  > script_unchanged：文件字节与该 run 已运行的脚本一致，且本次未改 max_concurrency/subagent_model。
  > 未停止任何运行，未创建任何运行。请先编辑脚本文件再提交。
  > ```

  素材：SKILL.md §13、§16.4。

- **UI-440（SHOULD）缓存命中可感知**。amend 的缓存按「**同名子代理 + 按序字节一致的 ask**」匹配（引擎语义详见第 3 章 FR-324–326 与 §3.7.2）：命中的步骤零 token 结算，改动的部分及其下游才真正付费。宿主 SHOULD 在 amend 结果中说明缓存导入情况，主 agent 应据此写修订：子代理名字保持稳定、可调常量放在控制流而非 ask 文本。素材：SKILL.md §13、§16.4 + 亲历事实 9。

- **UI-441（MUST）resume 与 stop 原因枚举**。stopped 的 run 可用 resume 接口**原样续跑**。停止通知 MUST 携带 stop 原因（以下枚举之一）及对应处置指引：
  | stop 原因 | 含义 | 处置指引（通知中 MUST 给出） |
  | --- | --- | --- |
  | `user` | 用户自己停的 | 除非用户要求，别动它 |
  | `model` | 宿主主 agent 停的 | 由主 agent 决定 resume 或 amend |
  | `interrupted` | 宿主进程退出 | resume 它 |
  | `provider` | 确定性模型侧错误（登录过期、配额、套餐无此模型） | 附 error 块指明修复；与用户解决后 resume |

  枚举的权威定义见第 3 章 FR-360。

  示例（示意）：
  > ```
  > [停止] run wf-7c2a91 · stopped
  > <stop-reason>provider</stop-reason>
  > <error>模型登录已过期；重新登录后可 resume。</error>
  > ```

  素材：SKILL.md §13 + 亲历事实 8。

- **UI-442（MUST）errored 的指引**。errored = 脚本自身失败（未捕获抛出、超上限、artifact 源文件缺失等）。原样重放必然同样失败，故 resume MUST 拒绝 errored 的 run；通知与快照 MUST 指引：编辑该 run 的脚本文件，以 `path` 调 amend。素材：SKILL.md §13 + 亲历事实 8。

- **UI-443（MUST）脚本文件随 run**。每个 run MUST 记住其脚本文件：终态通知给出该路径，快照以 `scriptPath` 报告——修订永远是「编辑 + path」，脚本全文不必驻留主 agent 上下文（压缩丢文也不影响修订）。以内联 `script` 方式 amend 时，落盘为新草稿并在结果中指名，下一次修订回到 `path`。素材：SKILL.md §13、§16.4。

## 4.9 阶段八：完成通知与报告协议

- **UI-444（MUST）通知内容**。完成/失败通知 MUST 一次携带三组内容：
  1. 脚本最终 `return` 值（原样，未结算时除外）；
  2. **全部** reported items（含 errored/stopped 情形下已结算的，见 UI-448）；
  3. artifact 清单：每项含 id、类型、版本号、是否 primary、字节数。

  示例（示意）：
  > ```
  > [完成] run wf-7c2a91 · 「AI 编码 CLI 选型对比」 · completed
  > return：{ conclusion: "最终推荐：…", findings: […], verified: […], notCovered: […] }
  > reported items：3 条
  > artifacts：
  > - report   · markdown · v1 · primary · 14.2 KB
  > - progress · metrics  · v1 · （report 驱动的实时投影）
  > 完成通知已送达，无需轮询。
  > ```

  素材：SKILL.md §13、§16.1、§16.2 + 亲历事实 7。

- **UI-445（MUST）报告协议**。主 agent 向用户转述结果时 MUST 按四段协议呈现，顺序固定：**结论 → 逐条发现（每条带证据 + verified/unconfirmed 标签 + 严重度）→ 核实了什么 → 没覆盖什么**；primary artifact 置顶。verified/unconfirmed 的区分 MUST 原样保留——它是用户区分「查证过的」与「存疑的」的唯一依据；「存在却没跑的检查」不得写进「没覆盖」来充数。报告数据形状的权威定义见第 2 章 FR-267。素材：SKILL.md §10 + 亲历事实 10。

- **UI-446（MUST）primary 置顶**。run 声明了 primary artifact 时，完成卡片、运行面板与通知 MUST 以它领头；每 run 至多一个 primary，一经设定对后续版本保持。素材：SKILL.md §10、§16.2 + 亲历事实 10。

- **UI-447（MUST）文案原样呈现**。六类面向用户的文案（phase 名、子代理名、log 行、artifact 标题与 markdown、报告四字段、escalation 问题）由脚本以会话语言写出；宿主 UI MUST 原样呈现，MUST NOT 机器翻译或改写成机制腔（「扇出阶段初始化完成」「节点3」是反例）。素材：SKILL.md §9。

- **UI-448（MUST）失败也交付**。errored 与 stopped 的通知 MUST 同样送达已结算的 reported items（report 抢救原则：第 12 个任务失败不能丢掉前 11 个的成果；数组攒到最后 return 才交付是反模式，宿主通知协议不得依赖它）。素材：SKILL.md §10、patterns.md #8 + 亲历事实 10。

## 4.10 阶段九：终态处理

- **UI-449（MUST）终态机呈现**。每个 run 恰好结束于一个终态，面板与通知 MUST 使用统一枚举与下列固定语义（状态机的运行时权威定义见第 3 章 §3.7.4）：

  | 终态 | 含义 | 通知 | 允许的后续动作 |
  | --- | --- | --- | --- |
  | `completed` | 脚本 return | 完成通知（§4.9） | amend 增补阶段（§4.8） |
  | `errored` | 脚本自身失败 | 失败通知 + reported items | 仅 amend（resume 必拒，UI-442） |
  | `stopped` | 被停（含 provider 原因） | 停止通知 + stop 原因 + error 块 | resume 原样续跑（UI-441）或 amend |
  | `superseded` | 被 amend 取代 | **不发通知**（UI-435） | 无（只作历史记录） |

  素材：SKILL.md §13 + 亲历事实 8。

- **UI-450（SHOULD）保存建议**。run 完成后，若脚本明显可复用（换输入还能跑），主 agent SHOULD 以一句话散文建议保存（说明保存什么、为什么），然后停下等用户答复。宿主 MUST NOT 在未经用户同意时保存——保存会向用户仓库写文件；用户同意或主动要求后，保存交互 MUST 指明是新建还是覆盖同名，且保存的脚本先经同一编译器检查，诊断时**不写入任何文件**。素材：SKILL.md §16.5。

- **UI-451（MUST）终态后不再等待**。completed/superseded 之后主 agent MUST NOT 等待或轮询任何后续通知（superseded 永远不会有通知）；errored/stopped 的后续动作只经 amend/resume 显式发起。素材：SKILL.md §13、§16.4。

## 4.11 非功能需求

- **NFR-401（MUST）推送而非轮询**。run 的一切交付——完成、失败、停止、escalation、hole、stall——以通知推送；宿主与主 agent 的契约 MUST NOT 依赖轮询（「完成会自动通知，无需轮询」）。素材：SKILL.md §13。
- **NFR-402（MUST）挂起无超时**。escalation 与 hole 的等待 MUST NOT 设超时：直到被回答/补洞，或 run 被取消。素材：SKILL.md §14、§15。
- **NFR-403（MUST）会话语言**。用户可读文案按会话语言呈现，宿主 UI 原样保留，不做二次加工。素材：SKILL.md §9。
- **NFR-404（MUST）条目幂等**。journal 已记录的 reported items 在重放、resume、面板重建时 MUST NOT 重复显示；同一 artifact 的多个版本并存不互覆。素材：SKILL.md §16.2。
- **NFR-405（SHOULD）面板实时性**。条目随到随显、投影随 report 生长；硬性延迟数值素材未规定（开放问题 Q-3），实现 SHOULD 以秒级呈现为目标，降级时 MUST 给出明确的时间戳而非静默滞后。素材：SKILL.md §10（"shown as cards beside the run while it is still going"、投影 "grows live"）。
- **NFR-406（MUST）诊断可操作性**。每条编译诊断含 `{文件}:{行}:{列} {消息}`，足以让主 agent 用一次定位编辑完成修复；补洞诊断按 UI-429 的锚定规则归属文件。素材：SKILL.md §13、§16.7。
- **NFR-407（MUST）通知不重复不缺失**。同一事件至多一条通知（superseded 不发、stall 只发一次、完成只发一次）；完成/失败/停止/hole/escalation 五类事件 MUST NOT 静默丢失（通知未达时快照兜底必须可查，UI-425）。素材：SKILL.md §13、§14、§16.4。
- **NFR-408（MUST）形态无关**。§4.12 最小协议的信息集在 CLI 文本形态与桌面/图形形态下同等完备；宿主 MAY 自选呈现形态，MUST NOT 以形态为由裁剪信息集。这是本章「不依赖任何特定产品独有界面」的落点。

## 4.12 宿主 UI 最小协议（能力面汇总）

把 §4.2–§4.10 抽象成**任何 agent CLI/桌面产品**承载本引擎都必须提供的能力面。判定标准是信息集与操作集等价，不是视觉等价（NFR-408）：

| # | 能力 | 一句话定义 | 满足它的需求 |
| --- | --- | --- | --- |
| M1 | 显式触发入口 | 斜杠命令或自然语言点名 workflow；非显式不启动 | UI-401 |
| M2 | 创作工具门 | 方法论文档未加载即拒绝五个创作工具；saved 运行例外 | UI-402 |
| M3 | 草稿区 | 提交落盘并回传路径；机器所有；编辑不开窗 | FR-403、UI-404、UI-406、UI-408 |
| M4 | 结构化编译诊断 | `{文件}:{行}:{列} {消息}` + 草稿路径 + 「未运行任何东西」 | UI-405 |
| M5 | 确认窗 | phase 图 + world.run 命令集 + 脚本全文 | UI-409、UI-410、UI-411 |
| M6 | run 标识与后台执行 | 批准即后台启动；返回 run id + 脚本路径；完成推送通知 | UI-412、NFR-401 |
| M7 | 运行面板最小信息集 | phase 进度、子代理卡片、log 流、条目流（幂等）、artifact 卡片（CONTENT 即开 / PRESET 实时投影）、provider 等待徽标、挂起标记 | UI-413–UI-419、NFR-404 |
| M8 | escalation 通道 | 通知字段（含 dwfq- id）、应答接口（原文作为返回值）、不超时、单点挂起、快照兜底、三次上限 | UI-420–UI-425、FR-406 |
| M9 | hole 通道 | 通知字段（站点 id/T/插值 prompt/行号/前后 phase）、补洞提交、同 run 继续、fill_unchanged/not_waiting 拒绝、补洞确认窗 | UI-426–UI-432 |
| M10 | amend/resume 接口 | 一体化 amend、任意 run 可 amend、窗规则、script_unchanged、resume + stop 原因四枚举、跨会话限制、脚本随 run | UI-433–UI-443 |
| M11 | 完成通知协议 | return + 全部条目 + artifact 清单；四段报告协议；primary 置顶；失败也交付 | UI-444–UI-448 |
| M12 | run 查询接口 | 阻塞等待（本会话）/ 即时快照（任意 run，含 pendingQuestions 与 holes）/ 项目级列表 | FR-405 |

**注意**：仪表盘投影（chart/table/metrics/board）的**存在与数据正确性**属最小协议 M7——它由脚本声明、由 report 驱动，宿主必须呈现；而投影与卡片的**视觉样式**（主题、布局、配色、动效、渲染精度）属可选增强（OPT-402、OPT-403）。任何宿主不得用「样式未做」豁免 M7。

## 4.13 可选增强（OPT）

以下均为 MAY 级；宿主 MAY 实现任意子集。每条 MUST NOT 被任何 MUST 需求依赖，脚本与协议 MUST NOT 引用其存在：

- **OPT-401（MAY）图形化 phase 图增强**：当前节点高亮、逐 phase 时间轴回放、依赖箭头动画、节点的子代理密度标注。
- **OPT-402（MAY）卡片样式**：markdown 预览渲染、文件缩略图、artifact 版本切换器、卡片折叠态摘要。
- **OPT-403（MAY）仪表盘样式定制**：metrics 瓦片/表格/看板的主题、列序展示层配置（数据仍由 report 流决定）。
- **OPT-404（MAY）会话外通知渠道**：桌面推送、IM、邮件/webhook。MUST NOT 替代 M6 的会话内推送通知。
- **OPT-405（MAY）运行历史中心**：跨 run 列表筛选、两次 run 的缓存命中差异可视化、amend 谱系图（按 `run.resumedFrom` 串联）。
- **OPT-406（MAY）escalation/hole 富交互**：表单化应答、差异编辑器补洞、常见问题模板。
- **OPT-407（MAY）多 run 并行监视视图**：多个运行面板的聚合墙、按状态着色。

## 4.14 亲历事实 → 需求追溯表

| 亲历事实 | 落成的需求 |
| --- | --- |
| 1 触发：斜杠/自然语言点名；先加载方法论文档再设计拓扑、后提交 | UI-401、UI-402、UI-403、FR-401 |
| 2 提交载体；诊断格式+草稿路径+「未运行」；path 重提交；干净即确认 | UI-404、UI-405、UI-406、UI-407、UI-408、FR-403 |
| 3 确认窗：phase 图/命令集/脚本全文；批准后台启动返回 id+路径；无需轮询 | UI-409、UI-410、UI-411、UI-412 |
| 4 运行面板：phase 进度/子代理卡片/log 流/条目随到随显且重放不重复/artifact 两类 | UI-413–UI-417、NFR-404 |
| 5 escalation：通知字段（dwfq-）/单点挂起/不超时/答复原文为返回值 | UI-420、UI-421、UI-422、UI-423、UI-424、UI-425、FR-406、NFR-402 |
| 6 hole：通知字段（站点 id/T/prompt/行号/前后 phase）；补洞；同 run 继续；草稿改写为生效脚本 | UI-426–UI-432、NFR-402 |
| 7 完成通知：return + 全部条目 + artifact 清单（id/类型/版本/primary/字节） | UI-444 |
| 8 终态语义：completed/errored（拒 resume、指引 amend）/stopped（四枚举 stop 原因）/superseded（无通知） | UI-435、UI-441、UI-442、UI-449、UI-451 |
| 9 amend 一次调用三件事；缓存命中=同名子代理按序字节一致的 ask | UI-433、UI-434、UI-436–UI-440、UI-443 |
| 10 provider 自动重试；20 分钟一次 stall 提示；报告协议四段式；primary 置顶 | UI-418、UI-445、UI-446、UI-448、NFR-407 |

## 4.15 开放问题

以下各点素材（SKILL.md）未规定，实现前需产品决策；本章不作臆测：

- **Q-1** 用户**拒绝**确认窗后的语义：脚本是否保留为可再提交的草稿、是否记入运行历史、主 agent 如何被回告。素材只写到「批准后启动」。
- **Q-2** `ResumeWorkflowRun` 作用于 completed / superseded 时的确切报错行为。素材仅定义 stopped 可 resume、errored 必拒；completed 已交付、superseded 明确「不可 resume、无通知」，但误用时的界面文案未规定。
- **Q-3** 面板条目呈现与通知投递的硬性时限。素材只说「随到随显」「自动通知」；NFR-405 暂以 SHOULD + 软目标处理。
- **Q-4** 会话外通知渠道（移动推送等）是否作为产品能力。素材未规定；本章列为 OPT-404。
- **Q-5** question id 与 hole 站点 id 的完整格式约定：素材给出形态（`dwfq-…` 前缀、`hole#21b40fca` 十六进制），未定长度与字符集。
- **Q-6** 多 run 并行时通知是否聚合、跨 run 通知的排序规则。素材未规定。
- **Q-7** 确认窗对 saved 工作流的参数呈现（参数表单、args 校验失败的界面布局）。素材仅规定「任何来源都确认且展示实际脚本」与「参数在任何东西运行前校验」（FR-402），未规定编辑界面。
- **Q-8** escalation/hole 等待期间主 agent 侧的本地提醒形态（面板红点、未读计数等）。素材只定义通知与快照兜底（UI-425）。

# 第 5 章 方法论文档资产、适配层与验收标准

> 读者：负责实现本产品的 AI agent（vibecoding）。本章编号规则：功能需求 `FR-5xx`、界面需求 `UI-5xx`、非功能需求 `NFR-5xx`、验收标准 `AC-5xx`（前缀 5 表示本章，避免与其他章冲突）。MUST 为强制项，SHOULD 为强烈建议项。
>
> 术语约定（沿用第 1 章 §1.5 术语表，全文统一）：**引擎**＝编排运行时与工具层（含编译器、journal 与缓存）；**宿主**＝承载引擎的 agent 产品；**脚本**＝作者提交的 TypeScript 编排程序；**run**＝脚本的一次执行实例。素材中的 `zcode` 专有路径与变量名一律只在标注「参考实现」的括号内出现，不构成对其他宿主的要求。与宿主的接口形状见第 4 章（§4.12 最小宿主协议），本章只写引擎必须填进该协议的内容与语义。

---

## 5.1 方法论文档资产（提示层）

### 5.1.1 资产清单与职责

方法论文档不是附属说明书，而是产品自身的判断层：引擎执行脚本，但「脚本写得好不好、拓扑对不对、该不该相信一条发现」的判断标准全部位于这三个文档中。三者随引擎分发，构成提示层资产。

| 资产 | 内容 | 职责 | 主要消费者 |
| --- | --- | --- | --- |
| `SKILL.md`（编排方法论，§1–16） | 权威规格原文。§1–15 是判断层：路由与规模（§1）、拓扑设计（§2）、换人审读（§3）、类型化结果（§4）、世界读取与确定性门控（§5）、组件预演（§6）、流水线编排（§7）、phase 划分（§8）、用户视角写作（§9）、核实/报告/交付（§10）、完整示例索引（§11）、反模式表（§12）、提交后处理与终态（§13）、子代理升级（§14）、补洞（§15）；§16 是工具面契约：facade 声明（§16.2）、编译器与分析器强制规则（§16.3）、五个 authoring 工具的字段（§16.1、§16.4–§16.7） | authoring contract——写、改、续写脚本前必须已加载的唯一权威依据 | 宿主主 agent（设计拓扑、提交脚本）；引擎编译器据此实现检查 |
| `patterns.md`（拓扑目录，#1–#16） | 16 个编排形状：fan-out/fan-in、改动文件评审、planner↔reviewer 循环、独立/校准评委、有界发现、审批环（#5「Loop until approved with a real escape」）、分阶段交接（#6「Staged handoff with typed results」）、report 打捞、world.run 门控验证循环、逐项流水线、channel 流水线、计数关闭的反馈环、模型路由、尾洞生长、发现塑形阶段、补救洞 | 「已知形状、要写对」时按模式取用；片段非完整脚本 | 宿主主 agent |
| `examples.md`（完整脚本，#1–#7） | 7 个端到端脚本：对抗实现↔验证环、flaky 测试分诊、调用点迁移、门控证明环、改动文件评审+落地确认、逐事实验证流水线、尾洞逐步生长的仓库导览 | 「想看一条脚本完整弧线」时读；每篇含「为什么这样写」 | 宿主主 agent |

**FR-501（分发）**：引擎 MUST 将三份资产作为随引擎分发的文件发布，版本与引擎同源同发；每份资产 MUST 携带与其所属引擎版本对应的版本标识（无版本标识的资产无法参与 FR-503 的配对校验）。资产文件不得在运行期被脚本或用户修改后仍以「权威」身份参与门控。

**FR-502（加载时机）**：任何 authoring 工具（参考实现名：`CreateWorkflow`、`AmendWorkflow`、`FillWorkflowHole`、`SaveWorkflow`、`EvalWorkflowSnippet`；见 §16）在被调用前，本次会话 MUST 已完整加载 `SKILL.md`；引擎 MUST 在这五个工具上实现加载门控——未加载时拒绝执行并提示加载。触发路径（来自一次真实运行的完整行为）：

1. 用户以斜杠命令或自然语言点名 workflow（任意措辞，如「用工作流」「跑一个 workflow」）。
2. 宿主主 agent 先加载 authoring contract（即 `SKILL.md`）。
3. 主 agent 依据方法论设计子代理拓扑（独立还是共享上下文、每个阶段谁来做、门控用什么命令）。
4. 主 agent 再向引擎提交脚本。

例外：运行一个已保存工作流（`saved` 来源）是唯一不要求先加载方法论资产的调用（SKILL.md §16.1 明文）。`patterns.md` 与 `examples.md` 不参与硬门控，但 SHOULD 与 `SKILL.md` 同时可被主 agent 取用（SKILL.md 的「Going deeper」以路径引用它们）。

**FR-503（版本一致性）**：加载门控校验的资产 MUST 与当前引擎构建配对：若宿主提供的资产版本与引擎版本不匹配，引擎 MUST 拒绝 authoring 工具并给出「资产/引擎版本不符」的明确错误，而不是带错配规格放行；资产缺失版本标识时 MUST 按版本不符拒绝（同一错误面）。

**FR-504（引用而不复述）**：本 PRD 及实现代码 MUST 以资产章节号引用方法论（如「SKILL.md §7」「patterns.md #11」），不得把方法论正文复制进代码注释、prompt 常量或本文其他章节。理由见 5.1.2——这些规则是要被反复引用的判断标准，复制会造成双源漂移。

### 5.1.2 为什么它们是产品的一部分：五个质量判断层

引擎的编译器只保证脚本「合法」（类型正确、禁用 API 未出现、命令名是 literal）；脚本「好不好」由资产定义。五个判断层各自落到资产的具体章节，缺一层，产品就退化成「能跑的并行 LLM 调用」：

1. **拓扑设计**（SKILL.md §1–2、§7；patterns.md #1、#4、#10–#12）。独立问题给每个子代理新上下文并行跑；需要一致口径的问题（评分级、排序）共享一个子代理、按 FIFO 串行；子代理名字既是用户看到的卡片也是缓存身份（修订重跑按名匹配）；每个循环必须有轮次上限。共享上下文与 fan-out 的混淆（把 `agent()` 提到循环外）没有任何编译检查能发现——它是判断层规则。
2. **换人审读**（SKILL.md §3「fresh eyes」）。计划或草稿的作者看不见自己的缺口；独立读者必须是没见过过程的新 `agent()`；审读 ask 要「找会坏在哪」而不是「好不好」；给审读者与作者同样的证据；散文型交付物在 `return` 前交给只凭文本挑毛病的读者。**实证**：参考实现仓库中一次真实运行的脚本（草稿目录下「AI 编码 CLI 选型调研」）逐字包含「换人审读初稿」这一 phase——由从未参与写作的「独立审读员」只凭文本挑毛病，再由原作者按意见修订后发布，即 §3 的直接落地。
3. **确定性门控**（SKILL.md §5；patterns.md #9）。凡是一条命令能裁决的检查（构建、测试、证明检查器），MUST 作为代码运行并读退出码分支，而不是问一个子代理「测试过了吗」再相信它的说法；门控分两档——快档驱动循环轮次、最强档在最终 `return` 前真实跑至少一次；非零退出码是**值**不是异常。引擎只提供 `world.run` 机制，「先看仓库有什么检查、再选门」是资产教的判断。
4. **按流水线编排**（SKILL.md §7；patterns.md #10–#12）。多阶段默认流水线：每个条目一就绪就进入下一阶段，只有下一步真需要全部条目时才设 barrier（去重、统一尺度排序、综合）；barrier 处 MUST 有注释说明为什么等全部。两个 `Promise.all` 的版本会让第二阶段全部工人等最慢的第一个阶段工人，并发槽位闲置——编译器不拒绝这种写法，只有方法论拦得住它。
5. **报告协议**（SKILL.md §10）。最终 `return` 不是裸数组，而是四字段报告：`conclusion`（回答用户所问的两三句）、`findings`（每条带 `evidence`、`status: "verified" | "unconfirmed"`、`severity`）、`verified`（实际核查了什么、怎么核查）、`notCovered`（没查或查不了的，及原因）；用户保留的交付物以 artifact 发布，多个 artifact 时恰一个 `primary: true` 置顶；`report(item)` 随到随发——run 第十二个任务死掉时前十一个任务的工作仍然交付（打捞）。「`notCovered` 不放已存在但嫌慢没跑的检查」这条诚实规则只存在于资产中。

同一实证脚本同时落了第 1、2、5 层（按工具 fan-out、换人审读、`report` 随到随发 + 四字段报告 + 单一 primary artifact），且因调研类任务不存在机器可裁决的检查而未设 `world.run` 门控——这正是 §5「选择门控」而非「滥设门控」的判断。**结论**：三份资产是产品的质量判断层，与引擎同为交付物；PRD 引用其章节号，不复述其全文。

---

## 5.2 通用化适配层详表

引擎不绑定任何特定 LLM provider、shell 环境或宿主 UI。四个适配面把可变部分隔离在本节所列接口之后。

### 5.2.1 LLM provider 适配器

**FR-510（会话循环）**：provider 适配器 MUST 实现以下会话语义，对上层（脚本执行器）呈现为 facade 的 `agent()` / `ask`：

- 一次 `agent(name?, persona?)` 调用创建**一条持久会话**：上下文跨 `ask` 累积——第二个 ask 能看到第一个 ask 的完整往来（这是 SKILL.md §2「共享上下文=共享变量」的执行基础）。
- 一次 `ask(instructions)` 是该会话中的一个**回合序列**：适配器把 instructions 追加进会话，循环调用模型；模型发起工具调用（读文件、搜索、运行命令等，工具集由宿主定义，见开放问题 Q4）则执行并把结果回灌，直到模型以提交结构化结果收束该回合（无类型参数时以最终回复文本收束）。
- 同一 `agent` 值上的并发 `ask` MUST 排队（FIFO），一次只执行一个。
- persona（`system` 文本、模型、搜索预算）在 `agent()` 创建时固定。
- 每个回合的输入、输出与工具往返 MUST 逐条记入 journal（见 FR-531），作为重放与修订缓存的数据源。

输入→输出示例：

```text
const judge = agent("评委");                       // 创建会话（空）
const v1 = await judge.ask<Verdict>("裁决 A");      // 回合 1：模型可能读文件→提交 Verdict
const v2 = await judge.ask<Verdict>("裁决 B");      // 回合 2：模型带着回合 1 的全部上下文裁决
// v2 的会话里存在 v1 的问答——这就是「校准评委」（patterns.md #4）的机制
```

**FR-511（结构化输出策略：合成 submit_result 工具 + schema 校验 + 有界修复）**：带类型参数的 `ask<T>` MUST 按以下策略取得结构化结果，而不是靠解析自由文本：

1. **合成工具**：适配器在该回合向子代理会话注入一个合成的工具调用接口（参考实现观测名：`submit_result`），其参数 schema 由脚本内的 `T` 编译生成——`T` 必须是脚本内以普通 `interface` / `type` 声明的类型；**`T` 属性上的 JSDoc 注释 MUST 成为子代理实际读到的字段描述**（SKILL.md §4 称其为「整个面上最便宜的质量杠杆」）。
2. **收束约束**：子代理回合 MUST 以一次 `submit_result` 调用收束；适配器从该调用的参数中取得候选值。
3. **schema 校验**：候选值按 `T` 的 schema 校验（必需字段、字面量联合类型、嵌套结构）。校验通过 → 值作为 `ask` 的返回值交付并记入 journal。
4. **有界修复**：校验失败时，适配器 MUST 把校验错误（缺哪个字段、哪个字段不是合法取值）作为该工具调用的返回内容回给子代理，允许其在同一回合内修正重提交；修复尝试**有界**——超过界后该 ask 以校验失败告终（一个可被脚本 `catch` 的逻辑失败，与 patterns.md #8 的分类一致），不是无限循环。界的默认值与超界后的具体错误形状：见开放问题 Q1。
5. 无类型参数的 `ask` 不注入合成工具，返回子代理最终回复文本。

输入→输出示例：

```text
ask<Finding>（Finding 含 severity: "low"|"medium"|"high"）
→ 子代理读 JSDoc 后提交 { severity: "中等" }
→ 校验失败："severity 必须是 low | medium | high 之一，收到 \"中等\""
→ 该错误文本回给子代理（第 1 次修复机会）
→ 子代理重提交 { severity: "medium" } → 校验通过，ask 返回该值
```

**FR-512（搜索预算映射）**：适配器 MUST 把 `AgentPersona.budget.webSearch` 映射为该会话内每个 ask 的搜索调用计数与拒绝行为：默认 128，上限 1024，取值必须是整数 literal（编译期检查）；计数超预算后，搜索工具 MUST 对该子代理**拒绝**而非截断，子代理从已有信息收束——其结果中表达「搜索被预算截断」时，宿主主 agent 会被告知，用户可决定是否以更大预算 amend。宿主环境未提供任何搜索类工具时，预算映射 MUST 退化为 no-op：无对象可计数，MUST NOT 因此报错、拒绝或使 ask 失败。输入→输出示例：

```text
agent("侦察员", { budget: { webSearch: 512 } })
→ 第 1–512 次 WebSearch 正常执行
→ 第 513 次：工具返回拒绝（预算已尽），子代理转入收束；不抛异常、不中断 ask
```

**FR-513（模型路由）**：适配器 MUST 支持三个入口指定子代理模型，语义如下（SKILL.md §2 与 §16.1 的契约）：

- `model(id)` 声明 `ModelRef`：参数为字符串 literal（launch 时校验），形如 `"modelId"` 或 `"providerId/modelId"`，可附 `"$推理档位"`。
- `AgentPersona.model`（单个子代理）与 authoring 工具的 `subagent_model` 字段（整个 run 的默认）：接受 `ModelRef` 或模型 id 字符串；省略 = 会话模型。
- 裸模型名只在**会话自身的 provider**内解析；跨 provider 必须写全 `providerId/modelId`，而跨 provider 的选择 MUST 经用户确认（确认窗），引擎与宿主主 agent 均不得自行切换到用户未点名的其他 provider。
- 路由编排是脚本层模式（patterns.md #13）：一个轻模型路由子代理输出类型化档位 key，脚本代码把 key 映射到脚本开头声明的 `ModelRef` 表——路由器只能在被批准的模型集合内选择。修订重跑时，模型变更只影响该子代理的下一次活 ask，其已完成工作仍按名字与字节一致的 ask 从缓存导入。

引擎实现 MUST NOT 硬编码任何特定模型 id 或 provider：模型集合来自宿主配置与用户批准（NFR-510）。

### 5.2.2 shell/世界适配器

**FR-520（world.run）**：世界适配器 MUST 按 facade 声明（SKILL.md §16.2）实现 `world.run(cmd, args?, opts?)`：

- **固定 argv、无 shell**：不经过 shell 解释——无管道、无重定向、无变量展开；`cmd` 与 `args` 数组逐字传递。`cwd` 固定为 workspace 根。
- **命令名是编译期字符串 literal**：这是确认窗命令集审批（NFR-502）的执行前提——运行期值放 args 数组；动态命令名无法通过编译。
- **非零退出码是返回值**：进程正常结束（含非零退出）MUST resolve 出 `WorldRunResult { exitCode, stdout, stderr }`；promise reject 仅限 spawn 失败、超时（默认 300000ms，`timeoutMs` 可覆盖、无上限）与输出超 cap 三种「世界未能作答」情形。
- **输出策略**：`opts.output` 三态——`"full"`（默认，超 16 MiB 拒绝）、`"discard"`（两流皆空，供只读退出码的大输出套件）、`{ tail: n }`（保留末 n 字节，n ≤ 16 MiB）。输出策略不限制进程本身打印多少。
- **记录与重放**：每次调用的命令、args 与结果 MUST 记入 journal；resume 时已执行过的调用重用记录结果，不真正重跑。

输入→输出示例：

```text
world.run("npm", ["test"])                        // cmd 为 literal，进程退出码 1
→ resolve { exitCode: 1, stdout: "...", stderr: "3 failing" }   // 不是异常；脚本读 exitCode 分支
world.run(someVariable, ["test"])                 // cmd 不是 literal
→ 编译诊断（「命令名必须是编译期字符串 literal」），什么都不运行
```

**FR-521（只读视图）**：世界适配器 MUST 提供并记录以下只读视图（全部 reject 而非截断，且逐次记入 journal 供重放）：

| 视图 | 说明 | 上限（超限拒绝） |
| --- | --- | --- |
| `files.glob(pattern)` | workspace 相对路径，排序返回 | 2000 个文件 |
| `files.read(path)` | 单文件 UTF-8 文本 | 尺寸封顶 |
| `files.grep(pattern, glob?)` | ripgrep 兼容正则，逐匹配行返回 | 2000 行或 256 KB |
| `git.changedFiles(base?)` | 相对 HEAD 或 base 的改动路径 | — |
| `git.diff(base?, path?)` | 统一 diff，可按单路径收窄 | 512 KB |
| `git.status()` | 分支、staged/unstaged/untracked | — |
| `git.log(count?)` | 提交列表，默认 20 | 100 条 |

`git.*` 在非仓库或缺 git 时逐调用可捕获拒绝（脚本以 `try`/`catch` 给出 `files.glob` 回退是素材钦定惯用法，patterns.md #2）。

**FR-522（执行边界：脚本不写世界）**：引擎 MUST 保证脚本逻辑层没有写世界的任何通道，写只经两个被治理的出口：

1. **子代理写**：打开式编辑是子代理的工作——子代理拥有宿主定义的完整工具集，其约束写在 ask 与 persona 里（如「不要编辑任何文件」），由方法论资产（SKILL.md §2）指示作者声明。
2. **`world.run` 出口**：脚本能对世界做的唯一「执行」是被确认窗批准的命令集（NFR-502）；命令集在编译期闭合为 literal 集合，运行期不存在白名单外的命令。

脚本沙箱内 MUST NOT 存在 Node 或 web API（编译期规则全集见第 2 章 §2.11，本条为其适配层执行面）：`process`、`fetch`、`fs` 等直接类型检查失败；无 `import`/`export`；严格模式编译（`.find()`/`.match()`/`Map.get()`/可选属性必须先判空；索引访问无需判空）。禁止 `Date.now()` / `Math.random()` / `fetch` / `fs` 的理由是一致的：**可重放的 run 里不能含不确定源**。`channel`/`future`/`Channel.send`/`Channel.close` 是 facade 直接可调用对象（存储或别名调用触发诊断 9001）；`send` 在 `close()` 后抛可捕获的 `ChannelClosed`；停滞以失败告终而非超时——接收方等待不再有人可发送的 channel 时以 `ChannelDeadlock` 失败（点名各 channel），其余永不 settle 的 promise 以 `ScriptStalled` 失败。

### 5.2.3 宿主 UI 适配器（第 4 章最小协议的实现面）

第 4 章（§4.12）定义宿主与引擎之间的最小协议（信息集与操作集）；本节定义**引擎必须填进协议的内容与语义**（载荷形状），逐项对应一次真实运行中实际发生的行为。

**UI-501（确认窗载荷）**：编译干净后、run 启动前，引擎 MUST 产出确认载荷，宿主据此呈现，至少含：

1. **phase 图**：每个 phase 一个节点；依赖箭头由引擎对脚本的数据流分析**推断**（非脚本显式声明）；循环体因 phase 名相同而保持一个节点（SKILL.md §8）。
2. **将执行的命令集**：`world.run` 的命令名列表（脚本全部命令 literal 的去重集合）。
3. **脚本全文**：用户批准的是实际脚本本身（「确认窗永远站在脚本文件与 run 之间」）。
4. run 名称（用户语言）、并发上限、子代理模型选择（如设置）。

批准后 run 在后台启动，引擎返回 **run id 与脚本文件路径**，并附「完成会自动通知，无需轮询」告知（SKILL.md §13）。编译失败时**不进入确认**（见 AC-501）。

**UI-502（运行中面板数据流）**：run 存续期间，引擎 MUST 经协议持续推送：

- **phase 进度**：当前 phase 与 phase 时间线。
- **子代理卡片**：以 `agent()` 的名字为显示名——名字是给人看的（SKILL.md §9 要求用户语言的人性化名字，如「独立审读员」，而非 `reviewer_2`）。
- **log 流**：`log(...)` 叙述行按序推送。
- **report 条目**：`report(item)` 随到随显；条目已记入 journal，**重放（resume）时已显示过的条目不重复显示**。
- **artifact 卡片**，两族：*content* 族（`artifact.file` / `artifact.markdown`）发布后**立即可打开**（字节在发布时拷贝）；*preset* 族（`chart` / `table` / `metrics` / `board`）是 `report(item, id)` 驱动的**实时投影**——tagged 条目即一个点/行/格/卡，live 生长，且**跨重放存活**（resume 后按 journal 重建投影）。一次 `report` 同时进入运行结果流与投影。

**UI-503（escalation 通知载荷）**：子代理卡壳提问时，引擎 MUST 发出携带以下字段的实时通知（SKILL.md §14 的行为；运行时行为规格见第 3 章 §3.7.7）：run id、子代理名、问题与随附证据、全局唯一 question id（前缀 `dwfq-`，原文规定形态、PRD 有意通用化——见第 1 章「id 形态声明」）。语义约束：

- **仅该子代理在那一问上挂起**：其兄弟子代理、脚本控制流与 run 状态照常推进。
- **不超时**：直到被回答或 run 被取消，没有任何东西代替它超时。
- **答复原文成为该子代理工具调用的返回值**：宿主以该 question id 提交的答复文本，逐字作为挂起工具调用的结果，子代理从该点继续其回合。
- 每 ask 三次 escalation 上限：第四次以普通结果返回并指示子代理按自身最佳判断继续（防刷屏护栏）。

**UI-504（hole 通知载荷）**：run 到达未填 hole 时，引擎 MUST 发出携带以下字段的通知（SKILL.md §15 的行为；补洞运行时流程见第 3 章 §3.7.8）：site id（形如 `hole#十六进制`，原文规定形态、PRD 有意通用化——见第 1 章「id 形态声明」）、hole 名、类型契约 `T`、prompt（**含运行时插值后的实际值**——插值发生在运行期，通知里是求值结果）、草稿文件路径与 hole 所在行号、前后相邻 phase 的名字。

**UI-505（完成/终态通知载荷）**：run 到达终态时，引擎 MUST 通知（终态语义见第 3 章 §3.7.4，呈现见第 4 章 §4.9），载荷至少含：最终 `return` 值（completed 时）、全部 reported items、artifact 清单（每项含 id、类型、版本号、primary 标记、字节数）。errored 与 stopped 的 run 同样返回已 reported items（打捞语义，SKILL.md §10）。amend 的结果载荷还 MUST 指名被取代的 run（如有）与新 run id。

**UI-506（报告协议呈现）**：宿主呈现完成通知时，MUST 按报告协议顺序呈现：**结论 → 逐条发现（每条含证据 + verified/unconfirmed 标签 + 严重度）→ 核实了什么 → 没覆盖什么**；primary artifact 置顶。数据形状见第 2 章 FR-267，交互呈现见第 4 章 UI-445。

**UI-507（等待 provider 提示）**：run 因 provider 侧错误持续重试并卡住超过 20 分钟时，引擎 MUST 发**恰一次**「等待 provider」提示（SKILL.md §13）；恢复后继续，不再重复提示。该提示是信息性的——run 不需要用户作为。

### 5.2.4 存储布局

**FR-530（草稿目录）**：引擎 MUST 为每个项目维护一个草稿目录（参考实现路径：`.zcode/workflow-drafts/`），语义：

- 内联 `script` 提交**先落盘为草稿文件、再编译**；无论编译成败，响应 MUST 返回该文件路径（这是「修复=编辑草稿后以 path 重提交」的前提）。
- `FillWorkflowHole` 的内联 body 同样落盘为 fill 文件。
- 目录为**机器所有**（engine-owned）且被版本控制忽略；在其中编辑**不触发确认窗**——确认窗仍然站在文件与 run 之间：文件可以随便改，提交才是用户作答的对象（SKILL.md §13）。
- run 的生效脚本就是草稿文件内容：fill 成功后草稿被改写为含 body 的生效脚本，amend 读取并回写同一文件。

**FR-531（journal）**：引擎 MUST 为每个 run 维护顺序 journal，记录（i）每一次世界交互及其完整输入输出：每个 ask 的 instructions/结果、每次 `world.run` 的命令与结果、每次 `files.*`/`git.*` 读取与结果；（ii）生命周期事件：phase 进入、report 条目、artifact 发布、escalation 与 hole 的请求与应答。journal 是四个机制的唯一数据源：**重放**（resume 依序重用记录结果）、**修订缓存**（FR-511/§16.4 的按名匹配）、**report 去重**（重放不重复投递）、**产物投影重建**（preset 跨重放存活）。物理格式与位置：见开放问题 Q2。

**FR-532（产物存储）**：引擎 MUST 按发布维护产物存储：同一 id 的每次发布铸新版本（version 自增）并保留旧版；每版本存字节（content 族）或投影规范与 tagged 条目流（preset 族）、title/description、primary 标记、字节数。上限以第 2 章 FR-253（artifact caps）与 FR-262（report caps）为权威，超限使 run 失败而非丢弃调用。

**FR-533（脚本与保存工作流的文件身份）**：run MUST 记住其脚本文件路径（scriptPath），并经终态通知与运行快照（`GetWorkflowRun`）暴露——脚本永不需被主 agent 记在上下文里，compaction 丢了发送文本，磁盘上的文件没有动。已保存工作流存为合法 TypeScript 文件（YAML 元数据块 + 脚本正文；参考实现路径：项目级 `.zcode/workflows/<name>.dwf.ts` 随仓库提交、全局级 `~/.zcode/workflows/<name>.dwf.ts`），由同名再运行、发现列表（`ListSavedWorkflows`）消费，并按声明校验 args。

---

## 5.3 非功能需求

**NFR-501（安全：确认门控）**：任何 run 的启动 MUST 经用户在确认窗批准（UI-501）。豁免与强制确认场景的权威规则见第 3 章 FR-328/329（本会话自有 run 的 amend/fill 免窗；用户停止的 run、其他会话的 run、跨 provider 的 amend 强制确认），例外集按素材执行且不得扩大。**草稿目录编辑永不触发确认窗**，但没有任何路径能绕过「提交→确认→运行」的主门。

**NFR-502（安全：命令集白名单）**：确认窗展示的命令集合 MUST 等于脚本中全部 `world.run` 命令名 literal 的去重集合；编译期 literal 约束（FR-520）使「运行期引入白名单外命令」在结构上不可能——动态命令名是编译诊断而非运行时风险。引擎 MUST 保证执行器不接受任何非 literal 来源的命令名。

**NFR-503（安全：产物路径约束）**：`artifact.file(id, path)` 的 path MUST 解析于 workspace 内、指向存在的普通文件、大小不超 20 MiB（markdown 为内容上限 256 KB）；违反时 MUST 为**可捕获拒绝**（missing file / not a file / outside the workspace / over the cap），并把失败交回给脚本作为修复机会（SKILL.md §10 钦定的诚实处理：交给子代理补写后重新发布，而非吞错）。发布时字节拷贝入产物存储，此后源文件变动不影响已发布版本。

**NFR-504（安全：草稿目录机器所有）**：草稿目录由引擎写入与管理；宿主不得对其内容触发确认窗或把其呈现为用户文件。目录被版本控制忽略，因此草稿编辑不污染用户仓库状态。

**NFR-505（可靠性：重放）**：`ResumeWorkflowRun` 对 stopped run MUST 依 journal 原样重放；重放语义的权威定义见第 3 章 §3.7.1（FR-347–352）——已落定的 ask 与世界读重用记录结果、未完成的 `world.run` 真实重跑、reported items 不重复投递、hole 依生效脚本重新挂起。completed 与 errored 的 run MUST 拒绝 resume——前者无事可做，后者重放必然以同样方式再失败。

**NFR-506（可靠性：增量修订）**：`AmendWorkflow` MUST 在单次调用中完成「打停前代（如仍在跑）→ 导入已完成工作为缓存 → 以修订脚本重启」，不要求先 stop、不轮询。缓存键构成与失效时机的权威定义见第 3 章 FR-324–326 与 §3.7.2（同名子代理、按 ask 发出顺序字节一致匹配、零 token 结算；首个 live 写动作关闭缓存），本章不复述。字节未变的 `path` 提交 MUST 以 `script_unchanged` 拒绝（不停止任何东西、不创建任何东西）。

**NFR-507（可靠性：provider 错误分层）**：模型侧错误 MUST 分两层处理（瞬态＝无限自动重试并适配并发；确定性＝`stopped/provider` 并附 error 块指明修复），且**永不进入脚本视野**。分层行为规格见第 3 章 §3.7.3（FR-351–357），脚本侧书写规则见第 2 章 FR-276。脚本内为 provider 错误写的重试/捕获循环是死代码——引擎无需为其提供语义。

**NFR-508（性能：并发自适应）**：`max_concurrency` 只是并发上限（仅在用户要求时设置）；实际在飞会话数 MUST 由运行时按 provider 限流/过载信号自适应增减，对脚本完全透明。运行时 MUST NOT 把限流反应转嫁给脚本（不抛错、不要求脚本退避），也不得因瞬时限流提前放弃任何子代理。

**NFR-509（性能：提示节流）**：provider 重试期间的用户提示 MUST 节流为「卡住超 20 分钟恰一次」（UI-507）；除此之外，瞬时重试不产生任何用户可见输出。

**NFR-510（可移植性：不绑定特定模型）**：引擎 MUST 经 FR-510–FR-513 的 provider 适配器对接任意 LLM provider；MUST NOT 硬编码模型 id、provider 名或能力探测；可用模型集合一律来自宿主配置与用户批准。本 PRD 中出现的具体模型名（如方法论示例里的 id）一律是素材示例，不构成实现需求。

**NFR-511（可移植性：不绑定特定宿主）**：引擎与外界的全部交互 MUST 收敛于第 4 章最小协议：确认载荷、运行面板事件流、终态通知、escalation/hole 的问答与补洞应答、运行快照与枚举。任何宿主只要实现该协议与子代理工具集，即可承载引擎；引擎不得依赖宿主的会话实现细节。

**NFR-512（可移植性：资产中立）**：三份方法论资产 MUST 保持为纯提示文本，不含引擎代码、不含对特定宿主 UI 的引用；资产中的宿主侧变量（参考实现以 `${ZCODE_SKILL_DIR}` 指向资产目录）由宿主注入，资产正文不得引用其他宿主专有机制。

---

## 5.4 验收标准

每条给出可测的输入→输出断言。实现完成后逐条执行；任何一条无法以本产品实际行为复现，即验收失败。

**AC-501（编译诊断样例）**
输入：向 authoring 工具提交含以下行的内联脚本（`world.run` 命令名来自变量）：

```ts
const cmd = "npm";
const r = await world.run(cmd, ["test"]);
```

期望输出：
1. 编译失败，返回诊断列表，每条格式恰为 `{文件}:{行}:{列} {消息}`，其中至少一条锚定到上述调用，消息指明命令名必须是编译期字符串 literal、运行期值应放入 args 数组。
2. 响应给出草稿文件路径，并明确声明**未运行任何东西**。
3. 修复方式：编辑该草稿文件（把 `"npm"` 直接写入命令位）后，以 `path` 重新提交同一文件——**不是**重发内联全文；以 path 重提交且字节未变时得到 `script_unchanged` 拒绝。
4. 编译干净后**自动进入确认窗**（无需再次显式请求确认）。

**AC-502（确认窗内容清单）**
输入：一个含 3 个 phase、2 个不同 `world.run` 命令、1 处同名 phase 循环体的脚本，编译干净。
期望：批准前，确认窗内全部可见——
- 任务概览：run 名称、目的（若有）、来源、草稿路径与规模；
- 执行影响与权限：影响摘要、具体变更、风险与权限；
- 执行计划：每个 phase 的序号、名称/说明、子代理、命令、产物与前置阶段，可展开；
- 执行详情：运行配置、命令白名单（含字面量参数与阶段归属）与实际提交的脚本全文；
- 操作：取消 / 请求修改 / 批准运行三个入口；
- phase 图：4 个节点（循环体 phase 名相同只算 1 个）、箭头由数据流推断（如基准测量结果插值进优化 ask，则测得箭头）；
- 命令集：`world.run` 命令名列表，恰为 2 个 literal 的去重集合，不含任何未出现在脚本中的命令；
- 脚本全文与提交的文本一致；
- run 名称、并发上限、模型选择（如设置）。
批准后：返回 run id 与脚本文件路径，附「完成会自动通知，无需轮询」；主 agent 后续不轮询也能在完成时收到通知。请求修改：不启动运行、不创建运行，修改意见回到主 agent，编辑后重新进入确认。

**AC-503（缓存命中与失效样例）**
前置：一个已完成 run，含同名子代理 `reviewer-a`、`reviewer-b` 各一次 ask，instructions 均为字节串 S。
操作一：amend 该 run，仅把 `reviewer-b` 的 ask 文本改为 S′。
期望：`reviewer-a` 的 ask 按名+按序字节一致从缓存结算（零 token、不产生新会话），`reviewer-b` 活跑。
操作二：脚本顶部有 `const PASS = 96;` 且某 ask 文本内插了 `${PASS}`；amend 把 `PASS` 改为 94。
期望：该 ask 因文本变化未命中缓存而活跑，**其全部下游 ask 同样失效**——即使下游文本未变（上游结果经插值重放字节一致，但该 ask 重跑改变了控制流可能）。对照：同值不放在 ask 文本、只放在控制流（`if (review.score < PASS)`）时，amend 后此前轮次全部从缓存结算。
操作三：新 run 中第一个活子代理对 workspace 写入文件之后。
期望：此后旧缓存中的世界读结果与「曾读过/跑过世界的子代理」的已缓存 ask 全部转活跑；仅回答型 ask 继续结算。

**AC-504（补洞全流程）**
输入：脚本为「`phase("盘点仓库顶层目录")` → 一次 ask → `hole<Guide>("第1步：决定导览结构", "盘点：…")`」的种子脚本；运行至 hole。
期望逐项：
1. 通知载荷包含：site id 形如 `hole#十六进制`、hole 名（`第1步：决定导览结构`）、类型契约名（`Guide`）、prompt 含运行时插值后的实际盘点值、草稿路径与该 hole 的行号、前 phase（`盘点仓库顶层目录`）名（tail hole 无后 phase 时不含后项）。
2. 以 path 提交一段代码体（不含 `hole(...)` 调用、不含箭头、以返回 `Guide` 值或以新尾 hole 结尾）：成功后 **run id 与 journal 不变**，同一 run 继续执行；响应指名新增的 phase；草稿文件被改写为含 body 的生效脚本（后续 amend/SaveWorkflow 读到的就是它）。
3. 提交一个类型不符的 body：返回诊断，诊断锚定到 body 所在的 fill 文件（body 外的错误锚定 run 草稿）；**未 splice**，hole 仍在等待。
4. 以字节相同的文件重复提交：以 `fill_unchanged` 拒绝。
5. 以不处于等待中的 hole id 提交：以 `hole_not_waiting` 拒绝（已填/未到达/未知 id）。
6. body 内引用 run 启动时未声明的模型：诊断 9011；添加模型须走 amend。
7. 提交 body 后在循环中的同名 hole 位置再次到达：已填充的 body 以当轮绑定重跑（填一次、逐次到达逐次执行）。

**AC-505（amend 增量样例）**
前置：一个 errored run（脚本在第二 phase 抛出未捕获错误），其终态通知已给出 scriptPath。
操作：编辑该 scriptPath 文件修复错误（如修正一个越界访问），调用 amend 传入 run_id 与同一 path。
期望：
1. 旧 run 转为 `superseded`，**不发任何通知**；
2. 新 run 启动并返回新 run id，结果载荷指名被取代的 run 与新 run；
3. 第一 phase 的同名子代理 ask（字节未变）从缓存结算零 token，第二 phase 起活跑；
4. 不需要、也不应该先 stop 旧 run——同一调用完成停止与重启。
反例断言：path 指向的文件字节与旧 run 的生效脚本完全一致 → `script_unchanged` 拒绝，旧 run 原状、无新 run。对仍在运行的 run 发起同样的 amend → 旧 run 被停止并取代，行为同上（运行中修复是同一入口）。

**AC-506（状态机各态走查）**
逐态构造并断言：

| 终态 | 进入条件 | resume | amend | 通知 |
| --- | --- | --- | --- | --- |
| `completed` | 脚本执行到最终 `return` | 拒绝 | 可（增补阶段等） | 完成：return 值 + 全部 reported items + artifact 清单 |
| `errored` | 脚本自身失败（未捕获异常、超 cap、artifact 源文件缺失） | 拒绝（原样重放会同样失败） | 可；指引=编辑通知所给 scriptPath 后以 path amend | 失败：错误信息 + 已 reported items（打捞） |
| `stopped:user` | 用户停止 | 原样可恢复 | 可 | 停止通知 |
| `stopped:model` | 宿主主 agent 停止 | 原样可恢复 | 可 | 停止通知 |
| `stopped:interrupted` | 宿主进程退出 | 原样可恢复 | 可 | 停止通知 |
| `stopped:provider` | 确定性模型侧错误（登录过期、配额等） | 修复后可恢复；通知附 error 块指明修复 | 可 | 停止通知 + error 块 |
| `superseded` | 被 amend 取代 | 拒绝 | 不适用 | **不发通知** |

附加断言：run 因瞬时 provider 错误重试期间，状态仍为运行中（非 stopped），带「等待 provider」标记（超 20 分钟时按 UI-507 提示一次）；恢复后 run 继续且脚本未收到任何错误。

**AC-507（报告协议字段完整性）**
输入：一个产出 findings 的 completed run（`return` 为四字段报告形状）。
期望：
1. 完成通知中报告含且仅含四个顶层字段：`conclusion`（字符串）、`findings`（数组）、`verified`（字符串数组）、`notCovered`（字符串数组）；
2. 每条 finding 含 `where`（含行号的路径）、`what`、`evidence`、`status`（`"verified" | "unconfirmed"`）、`severity`（`"low" | "medium" | "high"`）五字段；
3. 宿主呈现顺序为：结论 → 逐条发现（证据 + 状态标签 + 严重度）→ 核实了什么 → 没覆盖什么；`primary: true` 的 artifact 置顶（每 run 恰一个 primary；再次发布同一 id 保持 primary 属性）；
4. 中途停掉一个 run：已 `report` 的条目全部出现在停止通知中（哪怕 `return` 未到达）；
5. resume 该 run 后：journal 中已投递的 report 条目不重复显示，新增条目正常出现。

**AC-508（escalation 走查）**
输入：一个 persona 含「若检查不可能通过，escalate 并如实说明」的子代理，其 ask 被构造为不可能满足的门控。
期望：
1. 运行中收到通知，含 run id、子代理名、问题与证据、question id（前缀 `dwfq-`）；
2. 该子代理仅在该问上挂起——同时运行的其余子代理、脚本其余分支照常推进，run 状态仍为运行中；
3. 以 question id 提交答复后：答复**原文**成为该子代理挂起工具调用的返回值，子代理从该点继续；
4. 不答复则无限期等待（直到 run 被取消），不出现任何超时或自动放行；
5. 同一 ask 内第四次 escalation 不再挂起：以普通结果返回并指示子代理自行判断继续；
6. 运行快照（`GetWorkflowRun`）的 `pendingQuestions` 列出未答问题及其 id（通知丢失时的兜底发现途径）。

**AC-509（provider 重试与等待提示）**
输入：构造一个对 ask 注入瞬时限流响应、之后恢复的 provider 桩。
期望：
1. 限流期间脚本不收到任何错误（重试在脚本视野外），子代理最终拿到结果，run 正常推进；
2. 若限流持续使 run 卡住超过 20 分钟：恰收到一次「等待 provider」提示，且不重复；
3. 恢复后 run 无缝继续，终态为 completed（若脚本逻辑本身无误）。
反例断言：改注确定性错误（配额到顶）→ run 转为 `stopped:provider`，通知附 error 块指明修复，resume 前脚本不作任何重试。

**AC-510（方法论资产门控）**
输入：全新会话，未加载任何方法论资产，直接调用任一 authoring 工具。
期望：工具拒绝执行，提示须先加载 authoring contract（`SKILL.md`）；加载后同一调用放行。另断言：以 `saved` 来源运行已保存工作流时，不要求加载（唯一例外）。

---

## 5.5 里程碑

### M0 — 动态运行时 MVP（直接执行脚本 + journal 重放）

**范围**：
- 提交与编译基线：内联 `script` 与 `path` 两种来源；草稿目录落盘（FR-530）；严格模式类型检查；禁用 API（`process`/`fetch`/`fs`/`Date.now()`/`Math.random()` 等）；`world.run` 命令名 literal 检查；诊断格式 `{文件}:{行}:{列} {消息}` 与「未运行任何东西」承诺（AC-501）。
- 确认窗最小实现：phase 图、命令集、脚本全文（UI-501）；批准后后台启动、返回 run id 与脚本路径。
- LLM provider 适配器：持久会话循环（FR-510）、合成 `submit_result` + schema 校验 + 有界修复（FR-511）、搜索预算映射（FR-512）、模型指定与跨 provider 确认（FR-513）。
- 世界适配器：`world.run`（FR-520）、只读视图与上限拒绝（FR-521）、脚本无写通道的执行边界（FR-522）。
- journal 与重放：世界交互与生命周期事件记录（FR-531）；stopped run 的原样 resume 重放（NFR-505）；report 条目记录与重放去重。
- 子代理编排基线：fan-out 并发、FIFO 排队、名字唯一性、匿名子代理。
- 实时交互：escalation 通知/应答/三次上限（UI-503、AC-508）、hole 通知/填充/生效脚本改写（UI-504、AC-504）、phase 进度与 log 流推送。
- 终态语义全套：completed / errored / stopped 四因 / superseded 的状态机与通知（AC-506）；report 打捞（errored/stopped 仍返回已 reported items）。
- 报告协议：四字段返回形状检查到「能透传」的程度，呈现顺序（UI-506、AC-507 第 1–2、4 项）。
- provider 韧性：瞬时/确定性错误分层、无限重试、20 分钟等待提示（NFR-507、AC-509）。

**明确排除**（后续里程碑交付，M0 不做也不得部分实现）：
- 完整静态编译器的编译期约束分析（phase 覆盖全脚本、每 phase 至少一个 ask/`world.run`、artifact id literal 与唯一 kind、preset 顶层声明、hole 位置规则、数据流追踪诊断）——M0 只做上述列出的语法/类型级检查；
- `AmendWorkflow` 增量修订与缓存（M1）；
- `EvalWorkflowSnippet` 组件预演（M1）；
- preset 仪表盘（`chart`/`table`/`metrics`/`board`）与 artifact 卡片系统（M2）；content 族 artifact（`file`/`markdown`）在 M0 可先以「产物清单出现在完成通知」的最小形态交付；
- 已保存工作流（`SaveWorkflow`/按名运行/args 校验/`ListSavedWorkflows`）（M2）；
- 运行中面板的完整形态（子代理卡片、report 条目随到随显、artifact 实时投影）（M2）。

### M1 — 静态编译器与编译期约束

**范围**：
- 完整 analyzer（SKILL.md §16.3 全量）：phase 覆盖检查（每个阶段头部有 marker、每 phase 至少一个 ask 或 `world.run`、同名合并、marker 词法归属）；`world.run` 命令名 literal；artifact id literal（≤64 字符 `[A-Za-z0-9_.-]`）、一个 id 一个 kind、恰一个 `primary`、preset 声明位置；hole 规则全查（显式类型参数、名字 ≤128 字符且在 holes 与 phase 名中唯一、内联 await、不在数组方法回调内、body 不读其后声明——诊断 9012）；子代理名 literal 重复的编译期拒绝（计算名留待运行期失败）；facade 直接可调用检查（诊断 9001）；模型声明检查（诊断 9011）。
- 数据流追踪：依赖图恢复用于确认窗 phase 箭头推断（UI-501）与「结果藏进容器/间接层」的诊断。
- `EvalWorkflowSnippet`（行为规格见第 3 章 §3.6）：同步编译并运行片段，沙箱与世界读执行路径与真实 run 相同（journal 隔离、`agent()`/`report()`/`artifact.*`/`hole()`/`phase` 不存在并类型检查失败、含 `world.run` 的片段先确认、256 KB 返回上限）。
- `AmendWorkflow` 增量修订：按名匹配 + 按序字节一致 ask 结算、缓存关闭时机、`script_unchanged`、运行中 amend、设置级 amend（仅改并发/模型的原地调参）、免窗规则（NFR-506、AC-503、AC-505）。
- 缓存语义的端到端验证：AC-503 全部三个操作在此里程碑验收。

**明确排除**：
- preset 仪表盘投影与 artifact 卡片（M2）；
- 已保存工作流（M2）；
- 运行中面板完整形态（M2）；
- 跨会话 amend（其他会话发起的 run 的修订在 M1 仅支持拒绝并指引到属主会话；hub 级管理归 M2）。

### M2 — 完整宿主 UI 与仪表盘

**范围**：
- 运行中面板完整形态：phase 进度、子代理卡片（人性化名字）、log 流、report 条目随到随显且重放不重复（UI-502、AC-507 第 5 项）。
- artifact 卡片系统：content 族发布即开（file/markdown）；preset 族四类投影（chart/table/metrics/board）由 `report(item, id)` 驱动实时生长、跨重放存活；发布拒绝的可捕获错误面（路径越界/超 cap）与修复回路展示。
- 报告协议呈现：结论→逐条发现→核实→未覆盖顺序、primary 置顶、verified/unconfirmed 标签与严重度徽标（UI-506）。
- 已保存工作流：保存（元数据块 + 脚本正文落盘、按声明校验 args）、按名运行、发现列表、项目/全局两级作用域（FR-533）；保存动作永不主动发起、仅用户同意后执行。
- 运行管理与观测：`GetWorkflowRun` 快照（scriptPath、pendingQuestions、等待中的 holes）、`ListWorkflowRuns` 枚举（含其他会话的 run）、workflows hub 入口、跨会话 run 的 amend/fill 确认窗。
- 产物存储完整版：版本链、primary 标记持久化、清单载荷（id/类型/版本号/primary/字节数）（FR-532、AC-507 第 3 项）。

**明确排除**：
- 跨机器/跨设备的 run 迁移与产物同步（不在本产品范围）；
- 引擎语义变更（一切行为语义已在 M0/M1 定型，M2 只做协议实现面与呈现）；
- 对方法论资产正文的任何改写（资产随引擎版本发布，见 FR-501）。

---

## 5.6 开放问题

以下为素材原文未给出、而实现又必需做出决定的项。全部标注为开放问题，**不编造规格**；实现者应在与 PRD 负责人确认后落定。

- **Q1（submit_result 有界修复的界）**：FR-511 规定修复有界，但素材未给出修复尝试次数上限与超界后返回给脚本的具体错误形状。需要决定：默认界（候选：1–3 次）、是否可按 ask 配置、超界错误的类型名与消息约定。schema 生成的支持类型子集同属未定（已列入第 2 章 OQ-10），两者需一并拍板。
- **Q2（journal 物理格式与位置）**：素材只约束 journal 的语义（顺序、完整输入输出、跨 fill 存续、支撑重放/缓存/去重/投影重建）。存储格式（行式 JSONL、SQLite 等）、落盘位置与轮转策略未定。
- **Q3（产物字节存储的物理位置与生命周期）**：发布时字节拷贝（NFR-503）已定，但拷贝到何处、run 结束后保留多久、是否随项目清理，素材未述。
- **Q4（子代理工具集清单）**：素材规定「每个子代理拥有相同的工作工具，能做什么由 ask 声明」，但工具集本身的清单属宿主面——若第 4 章已定义则以该章为准，否则为开放问题（引擎侧需要的是「工具集经宿主注入、对适配器透明」这一约束，已写入 NFR-511）。
- **Q5（并发自适应算法）**：NFR-508 只约束行为（对脚本透明、响应限流/过载信号、尊重 max_concurrency 上限）；具体退避、探测与恢复算法未定。
- **Q6（等待提示阈值可配置性）**：20 分钟为素材观测值；是否作为宿主可配置参数，未定。
- **Q7（互引章节核对——已解决）**：第 1–5 章已定稿并拼装为本 PRD（1 产品概览与概念模型 / 2 编排 API（facade）规格 / 3 五大工具契约与运行时行为 / 4 端到端交互与 UI 规格 / 5 方法论文档资产、适配层与验收标准）；本章互引已按最终章号核对修正（最小宿主协议＝第 4 章 §4.12），此项不再开放。

