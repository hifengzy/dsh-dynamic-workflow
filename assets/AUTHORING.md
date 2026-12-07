# 动态工作流：作者合约（Authoring contract）

> 合约版本：0.4.0（与引擎同版本发布；版本不符时创作工具会拒绝执行，见 FR-503）
>
> 本文件随引擎同源分发，是「写脚本之前必须先加载」的唯一权威依据（对应 PRD FR-301 / FR-501）。
> 引擎用编号引用本文件：`AUTHORING §n`。加载动作本身由工具 `load_workflow_authoring` 完成。

## §1 什么时候该用工作流

只在用户**显式点名**时用：`/workflow <需求>`，或自然语言里把 workflow／工作流点名为手段。

- 用户说「帮我调研这三个 CLI」→ 不用工作流，直接做。
- 用户说「**用工作流**帮我调研这三个 CLI」→ 用工作流；此后只讨论脚本怎么设计，不再讨论要不要用。

适合：任务能拆成**彼此独立的叶子**、需要并发与汇总、需要「用命令判定而不是问模型」的门控、或需要一份可审计的报告。
不适合：单点问答、一两步委托、必须靠人实时决策的对话。

## §2 设计拓扑（决定脚本长什么样）

1. **独立 vs 校准**：各自独立的条目 → 每个条目一个子代理并行（在 `map` 里 `agent(...)`）；需要统一口径的打分／排序 → 一个子代理按 FIFO 串行问（`const judge = agent("评委")` 之后多次 `ask`）。
2. **名字就是身份**：非空名字同时是面板上的卡片名与修订缓存的键。用用户语言命名（「调研员·Claude Code」「独立审读员」），不要 `reviewer_2`／`节点3`；名字在 run 内唯一，字面量重复是编译错误。
   - 每个 `phase("名", "一句话说明")` 的说明会显示在确认窗的执行计划里；说明写「这一阶段要达成什么」，不写实现细节。
   - 调用 `create_workflow` 时用 `purpose` 传一句「这次运行为什么存在」；saved 工作流缺省用其 `description`。
3. **换人审读**：计划或草稿写完后，交给一个全程没见过过程的**新**子代理挑刺；问「会坏在哪」而不是「好不好」。
4. **门控用命令**：凡是构建、测试、证明检查器能裁决的，用 `world.run` 跑并把退出码当值分支；不要问子代理「测试过了吗」再相信它。命令名必须是字面量，路径与旗标放进 args 数组。
5. **有界**：每个循环必须有轮次上限。
6. **先 grep 后扇出**：`files.grep` 定位再派子代理；caps 是**拒绝**而非截断，宽 glob 会直接失败。

## §3 facade 速查（完整声明见包内 `assets/facade.d.ts`）

| 成员 | 作用 | 关键约束 |
| --- | --- | --- |
| `agent(name?, persona?)` | 创建子代理（新会话） | 名字 run 内唯一；persona 创建时冻结 |
| `.ask<T>(text)` | 一次叶子任务，返回 `Node<T>` | 带 `T` 时按脚本内 `interface` 校验；JSDoc 即字段描述 |
| `phase("…", "…")` | 阶段标注，确认窗的节点与说明 | 名称与可选说明都是非空字面量、独立语句；每个 phase 建议至少一个 ask/world.run（当前**不**强制，见决策 D22） |
| `hole<T>("…", prompt)` | 运行中向作者要一段代码 | 显式 `T`、名字唯一、被 await、不在扇出回调内 |
| `world.run(cmd, args, opts)` | 真实命令门控 | 命令名必须是字面量；非零退出码是**值**；默认超时 300s |
| `files.glob/read/grep` | 只读工作区视图 | 结果被记录并在重放时复用；超 cap 拒绝 |
| `git.changedFiles/diff/status/log` | 只读 git 视图 | 非仓库时可捕获拒绝；用 `try/catch` 回退到 files |
| `report(item, tag?)` | 随运行发布的中间结果 | JSON 可序列化；`tag` 指向已声明的 preset |
| `artifact.file/markdown` | 发布用户保留的产物 | 异步、可 catch 拒绝、发布即生效、同一 id 递增版本 |
| `artifact.chart/table/metrics/board` | 声明仪表盘（report 驱动） | 顶层声明一次；一个 id 一种 kind |
| `log("…")` | 面向用户的叙述行 | 无副作用、不进数据面 |
| `channel` / `future` | 流式并发原语 | 生产侧必须在 `finally` 里 `close()`，否则 `ChannelDeadlock` |
| `args` / `run.id` / `run.resumedFrom` | 入参与运行身份 | `run.id` 不得进 ask 文本、persona、world 参数（它们是缓存键） |

## §4 写作规则（违反即编译诊断）

- 禁 `import` / `export` / `declare`；结果类型用普通 `interface` / `type`。
- 禁 `process`、`fetch`、`fs`、`Date.now()`、`Math.random()`、`new Date()`：可重放的 run 不能有不确定源。
- `world.run` 命令名、`phase` 名、`hole` 名、artifact id、`report` tag、`model()` 实参必须是**编译期字符串字面量**。
- `channel` / `future` / `.send` / `.close` 必须直接调用，不得存入变量（诊断 9001）。
- 每个 phase 建议含一次 `ask`、`world.run`，或一次交付动作（`artifact.*` / 集中 `report`）——**交付阶段**（如「出报告」）是合法的，不必为此凑一次模型调用。只做 `log`/`return`/零散叙述的 phase 建议折进相邻 stage；开头的 setup 不单独开 phase。当前编译器**不**强制该建议（决策 D22）。
- 至多一个 artifact 带 `primary: true`。
- 诊断格式 `{文件}:{行}:{列} {消息}`；收到诊断后**编辑该草稿文件**，再以 `path` 重新提交，不要重发内联全文。

## §5 报告形状

最终 `return` 用四字段报告（模型面）；用户保留的产物走 `artifact.*`（用户面）。

```ts
interface Finding {
  /** 工作区相对路径，带行号时写成 "src/a.ts:42"。 */
  where: string
  /** 一句话：哪里有问题，或发现了什么。 */
  what: string
  /** 证据：读过的行，或证明它的命令与输出。 */
  evidence: string
  /** 独立子代理或确定性检查确认过 = verified。 */
  status: "verified" | "unconfirmed"
  /** 只有数据丢失、崩溃或错误结果才用 high。 */
  severity: "low" | "medium" | "high"
}
interface WorkflowReport {
  /** 两三句话回答用户问的问题。 */
  conclusion: string
  findings: Finding[]
  /** 这次实际核查了什么、怎么核查的。 */
  verified: string[]
  /** 没看哪里、为什么——「没找到」与「没去找」的区别。 */
  notCovered: string[]
}
```

## §6 工具面

| 工具 | 用途 |
| --- | --- |
| `load_workflow_authoring` | 加载本合约（未加载时其余创作工具拒绝执行） |
| `create_workflow` | 提交脚本（`script` 或 `path`），带 `name` 与一句话 `purpose`；编译 → 确认 → 后台运行 |
| `amend_workflow` | 修订既有 run：打停前代 → 导入已完成工作 → 新 run id 重启；同名子代理按序字节一致的 ask 零成本重放 |
| `confirm_workflow` | 对话式确认：批准或取消一个待确认的运行 |
| `get_workflow_run` | 即时快照：状态、phase、日志、条目、产物、待填洞 |
| `list_workflow_runs` | 本项目全部运行 |
| `fill_workflow_hole` | 为等待中的洞补一段代码体，同一 run 继续 |
| `resume_workflow_run` | 原样重放恢复一个 stopped 的 run |
| `stop_workflow_run` | 停止运行 |
| `escalate_workflow_question` | **子代理专用**：卡住时向 run 的主人提一个阻塞问题；答复原文就是工具返回值，不设超时，每 ask 至多 3 次 |
| `resolve_workflow_question` | **主 agent 用**：按 `question_id` 回答子代理的提问 |
| `eval_workflow_snippet` | 同步试车台：只编译并运行一小段（`args`/`run`/`log`/`files`/`git`/`world.run`/`channel`/`future`，**没有** `agent`/`report`/`artifact`/`hole`/`phase`），不落盘、不产生运行；含 `world.run` 需先征得用户同意 |
| `save_workflow` | 把脚本连元数据存成可复用工作流（**只在用户要求或同意时**调用；先编译，诊断则不写文件） |
| `list_saved_workflows` | 发现已保存工作流（项目级优先于全局级） |

**流程**：`/workflow` → 加载本合约 → 设计拓扑 → `create_workflow` → 编译诊断循环（编辑草稿 + `path` 重提）→ 确认窗 → 后台运行 → 运行中补洞／完成通知 → 需要改脚本时 `amend_workflow`。

写作时先用 `eval_workflow_snippet` 试车固定逻辑（一个 glob 真返回什么、门控谓词的解析、命令 stderr 的形状），再写进脚本；它不产生运行、不留记录。用户在跑完之后说「这个以后还要用」时，再 `save_workflow`（项目级随仓库提交，全局级本机可用），之后可用 `create_workflow({ saved: { name, args } })` 按名重跑。

修订的缓存规则（决定了 amend 便宜还是贵）：
- 键 = **同名子代理 + 按序字节一致的 ask 文本**；改动一条 ask 会让它及其下游重跑，未改的继续命中。
- 阈值、轮数上限这类可调常量**放进控制流**（`if (score < PASS)`），不要插值进 ask 文本——插进去就会冲掉该 ask 的缓存。
- 修订 run 里第一次**真实** `world.run`（或子代理写工作区）之后，导入的旧世界读与旧 ask 不再复用，转现场执行——它们描述的是已经不存在的世界。
- `path` 提交且字节未变、又没改设置时会被拒为 `script_unchanged`：那是编辑没落盘。
- 只改 `max_concurrency` 且 run 仍在跑时是**原地调参**：同一个 run，不打停、不重跑。

## §7 反模式

- 把 `agent()` 提到循环外再 `map`，以为会并行：实际是 FIFO 串行队列。只有需要「校准」时才这样做，并且要说明理由。
- 用 `Promise.all` 给两个阶段设 barrier 而下一步并不需要全部结果：并发槽位被最慢的一项占住。只在真正需要全量时 join，并写注释说明原因。
- 把发现攒进数组等 `return`：run 中途失败就全丢。落地即 `report`。
- 在 ask 文本里插值可调常量（阈值、轮数）：改它会让该 ask 与全部下游缓存失效，改放在控制流里。
- 让子代理「自己判断测试是否通过」：用 `world.run` 的退出码。

## §8 escalation：子代理卡住时怎么办

子代理在任何 ask 里都可以调用 `escalate_workflow_question` 提一个**阻塞问题**——这是脚本设计不掉的逃生门：缺的事实、只有发起人能做的取舍、按现脚本不可能通过的门控。

- **只挂起那一问**：兄弟子代理、脚本其余分支、run 状态照常推进；run 仍是「运行中」。
- **不设超时**：一直等到被回答，或 run 被停止。
- **答复逐字返回**：宿主用 `resolve_workflow_question` 提交的文本，就是该子代理这次工具调用的返回值。
- **每 ask 至多 3 次**：第 4 次不再通知宿主，而是返回一条「按你自己的最佳判断继续」的普通结果——所以不要把同一个问题反复升级。
- **persona 写清升级条件**：例如「若检查按现约束不可能通过，升级并如实说明，而不是编造通过」。卡住时升级是廉价动作；造假与硬磨到轮次上限才是失败的。
- **脚本错了就 amend**：如果问题暴露的是脚本本身（门控不可能过、路由错了），任何答复都修不好它——编辑脚本走 `amend_workflow`；挂起的那条 ask 恰好落在缓存边界之外，它前面的工作零成本导入。
