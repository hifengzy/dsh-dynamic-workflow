# 第 2 章 编排 API（facade）规格

> 本章是产品「动态工作流引擎」对**脚本作者**暴露的全部 API 的行为规格，以及脚本必须满足的编译器与静态检查规则。权威素材为 authoring skill 原文（`SKILL.md`）之 §16.2「The facade」与 §16.3「Rules the compiler and the analyzer enforce」，补充素材为 `patterns.md`、`examples.md` 与一份真实运行留下的示例脚本（参考实现路径 `.zcode/workflow-drafts/AI-编码-CLI-选型调研.dwf.ts`，走查见第 3 章 3.8）。文中「zcode」仅在标注**参考实现**路径/格式时出现，不构成对其他宿主的依赖。

## 2.0 本章范围与互引约定

**本章覆盖：**

- facade 全部 API 成员的逐个行为规格：`agent()` / `ask` / `model()` / `phase()` / `hole()` / `world.run` / `files.*` / `git.*` / `channel` / `future` / `artifact.*` / `report` / `log` / `run` / `args`（2.2–2.10）；
- 编译器与静态检查规则：把 §16.3 全部规则编号成 FR（2.11）；
- 附录 A：§16.2 的 facade TypeScript 声明**全文逐字照录**，作为实现基线。

**本章不覆盖（互引）：** 五个 authoring 工具（`CreateWorkflow` / `AmendWorkflow` / `FillWorkflowHole` / `SaveWorkflow` / `EvalWorkflowSnippet`）的字段表、错误语义与确认规则，journal 与重放、缓存键与失效、生命周期状态机、诊断格式与修复路径、provider 重试与 stall，见第 3 章；确认窗、运行面板、通知与报告协议的**呈现**规格见第 4 章；拓扑设计、换人审读、门控选型等写作方法论及各适配层（含 ask 结构化输出的实现策略）见第 5 章；概念模型、术语与设计公理见第 1 章。若总纲章节号调整，以章名为准。

**术语（沿用第 3 章 3.0）：** 「引擎」= 编译器 + 运行时 + journal + 缓存；「宿主」= 驱动引擎的 agent 会话及其 UI；「脚本」= 提交给引擎的 TypeScript 程序；「运行（run）」= 脚本的一次后台执行实例；「子代理」= 脚本经 `agent()` 创建的模型会话。

需求编号规则：`FR-2xx` 功能需求、`NFR-2xx` 非功能需求。每条以 MUST（必须）/ SHOULD（应当）措辞。呈现类交互（确认窗、面板、通知样式）统一归第 4 章 `UI-4xx`，本章不设 UI 编号。规格原文未规定而实现又必需的点，列入 2.13「开放问题」，不擅自编造。

**亲历交互事实落点对照**（一次真实运行完整提炼的行为，逐条指明本章落点或归属章节）：

| # | 亲历事实 | 本章落点 | 交互/呈现归属 |
| --- | --- | --- | --- |
| 1 | 点名 workflow → 宿主先加载 authoring contract 再设计拓扑、提交脚本 | 机制不在本章 | 第 3 章 FR-301/302；方法论见第 5 章 |
| 2 | 内联/路径提交；编译失败返回诊断列表（`{文件}:{行}:{列} {消息}`）+ 草稿路径 +「未运行任何东西」；以 `path` 修复重提 | FR-277（修复路径）；机制保证 FR-269–273 | 第 3 章 FR-303–308 |
| 3 | 确认窗展示 phase 图、`world.run` 命令集、脚本全文；批准后后台启动并返回 run id | FR-216/217（phase 图可推断）、FR-227（命令集封闭） | 第 3 章 UI-301/FR-309；呈现见第 4 章 |
| 4 | 运行面板：子代理卡片显示人性化名字；log 叙述流；report 条目随到随显、重放不重复；file/markdown 发布即可打开；preset 是 report 驱动的实时投影并跨重放存活 | FR-203（卡片名）、FR-263（log）、FR-262（记录语义）、FR-254/259（投影语义）、NFR-203 | 呈现见第 4 章 |
| 5 | escalation 通知带 run id、子代理名、问题与证据、全局唯一 question id（前缀 `dwfq-`）；仅该子代理那一问挂起、其余照跑、不超时；答复原文成为该子代理工具调用的返回值 | FR-213（ask 运行语义） | 第 3 章 FR-365；呈现见第 4 章 |
| 6 | hole 通知带 site id（`hole#<十六进制>`）、洞名、类型契约 `T`、含运行时插值值的 prompt、草稿路径与行号、前后 phase 名；补洞成功后同一 run 继续（run id 与 journal 不变），草稿改写为生效脚本 | FR-221/222/225 | 第 3 章 UI-302/FR-335 |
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
- **FR-206 webSearch 预算** `AgentPersona.budget.webSearch` 定义**每次 ask** 允许的 `WebSearch` 调用数：MUST 为整数字面量，缺省 128，至多 1024。预算耗尽后，引擎 MUST 让 `WebSearch` 拒绝该子代理的后续搜索并令其**就地完成**（用已搜到的内容收尾）；该 ask 的结果 MUST 能反映「搜索被预算截断」。宿主 SHOULD 把预算触顶告知用户，并在用户要求更多时以 `AmendWorkflow` 提高预算（示例：`agent("scout", { budget: { webSearch: 512 } })`）。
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
  - 通知字段（run id、子代理名、问题与证据、全局唯一 question id，参考实现前缀 `dwfq-`）与宿主应答交互见第 3 章 FR-365 与第 4 章；`GetWorkflowRun` 的 `pendingQuestions` 快照见第 3 章。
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
- **FR-225 补洞生效语义** 补洞成功后引擎 MUST 令**同一 run 继续**：run id 与 journal 不变；运行草稿 MUST 被就地改写为**生效脚本**（运行脚本 + 拼入的体），此后 resume 重放、amend 修订、`SaveWorkflow` 保存的都是这份生效脚本。机制见第 3 章 FR-335。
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

- **FR-263 `log(message: string): void`** 向用户发出进度叙述（返回 void、无副作用、不进任何数据面）。典型位置（方法论）：扇出定容后、每轮循环开头（如 `` log(`派出 ${tools.length} 名调研员`) ``）。片段场景中 log 行按序回传（第 3 章 FR-346）。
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
