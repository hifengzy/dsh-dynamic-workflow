# MVP 覆盖表：PRD 需求 → 第一版实现状态

> 图例：**✔** 已实现并有验证证据；**◐** 部分实现（写明差异）；**✗** 第一版未做（属 M1/M2 或明确的后续项）。
> 验证证据：`test/engine.test.mjs`（引擎级）、`test/host.test.mjs`（DSH 胶合层）与实机冒烟（见 `handoff.md`）。
> 开放问题的拍板结果见 [decisions-mvp.md](decisions-mvp.md)。

## 第 1 章 概念与设计公理

| 需求 | 状态 | 说明 |
| --- | --- | --- |
| FR-1.1 提交→编译→确认→后台运行→完成通知 | ✔ | `/workflow` + 8 个工具；落定经 job 完成通知，无需轮询 |
| FR-1.2 `agent()`/`ask` 是唯一模型入口 | ✔ | facade 全集内无其他模型原语 |
| FR-1.3 strict + 禁不确定源 | ✔ | `Date.now`/`Math.random`/`process`/`fetch` 编译诊断 + vm 内桩 |
| FR-1.4 并发与自适应 | ◐ | 并发 semaphore + `ACTIVATION_LIMIT_REACHED` 重试；provider 自适应依赖宿主 `llm-retry` |
| FR-1.5 amend 缓存导入 | ✔ | 同名子代理 + 按序字节一致 ask 零成本重放；`script_unchanged`、原地调参见 FR-317–326 |
| FR-1.6 provider 瞬态/确定性错误分层 | ◐ | 瞬态重试由宿主负责；确定性错误未分类为 `stopped/provider` |
| FR-1.7 `ask<T>` schema + JSDoc 字段描述 | ✔ | TS 类型 → JSON Schema，JSDoc 进 `description` |
| FR-1.8 子代理不得发起工作流 | ◐ | 子代理创建后 `tools.restrict({deny:['workflow','create_workflow']})` 尽力而为 |
| FR-1.9 仅 `ContextLimit` 可捕获 | ◐ | `ContextLimit` 已导出；ask 失败统一可捕获，未区分 provider 错误 |
| FR-1.10 `world.run` 语义 | ✔ | 固定 argv、退出码为值、结果入 journal |
| FR-1.11 结构编译期封闭 | ✔ | phase/命令/artifact id 进确认载荷 |
| FR-1.12 静态数据流追踪 | ✔ | 变量→产出 phase 映射 + 使用点归属；分支内变量按行号近似（D21） |
| FR-1.13 journal | ✔ | `.dsh-workflows/runs/<id>/journal.jsonl` |
| FR-1.14 报告协议 | ◐ | 通知携带 return + 条目 + artifact 清单；四段式呈现由作者合约与主 agent 负责 |
| FR-1.15 escalation | ✔ | 子代理工具 `escalate_workflow_question`；单点挂起、无超时、答复逐字、每 ask 三次上限；快照 `pendingQuestions` 兜底 |
| FR-1.16 persona 冻结 | ✔ | 创建时冻结并叠加进每次 ask 的提示 |
| FR-1.17 run 拥有权/确认豁免 | ✔ | `ownerSession` 落盘；本会话自有 run 免窗（FR-328），他会话运行中拒绝（FR-330），他会话已停/已完成与用户手动停的 run 强制确认（FR-329，D25） |
| FR-1.18 作者合约门控 | ✔ | `authoringGate` 可关；`saved` 源不存在故无豁免分支 |
| FR-1.19 补洞同 run、草稿改写生效脚本 | ✔ | run id/journal 不变，重启重放 |
| FR-1.20 终态四值 | ✔ | 另有 `stopReason` 四值 |
| FR-1.21 脚本路径随 run | ◐ | 快照与通知给出 `scriptPath`；`script_unchanged` 属 amend |
| FR-1.22 run id 唯一 + `resumedFrom` | ✔ | amend 铸新 id 并记录 `resumedFrom`；resume 保持原 id |
| FR-1.23 子代理 FIFO | ✔ | 每 agent 一条 promise 链 |
| FR-1.24 搜索预算 | ◐ | 预算透传给宿主；宿主无搜索工具时自然 no-op |
| FR-1.25 世界读缓存失效 | ◐ | 实现为「修订 run 首次真实 `world.run` 后不再复用导入的旧记录」——比 PRD 的逐 ask 判据更严，偏保守 |

## 第 2 章 facade 与编译器

| 需求 | 状态 | 说明 |
| --- | --- | --- |
| FR-201 每次 `agent()` 新会话 | ✔ | 每次 ask 一个新 activation，上下文经 transcript 重放 |
| FR-202 名字唯一 | ✔ | 字面量重复编译期拒绝；运行期重复使 run 失败 |
| FR-203 名字双身份（卡片名/缓存键） | ◐ | 卡片名与 journal 键；修订缓存未启用 |
| FR-204 persona 冻结 | ✔ | |
| FR-205 per-subagent model | ✔ | `provider/model$level` 解析后透传 |
| FR-206 webSearch 预算 | ◐ | 校验 0–1024 并透传 |
| FR-207 FIFO | ✔ | |
| FR-208 `ask<T>` 签名 | ✔ | |
| FR-209 类型化结果与 schema | ✔ | 支持基本类型、字面量联合、数组、嵌套 interface、可选字段；不支持类型报 9016 |
| FR-210 JSDoc 即字段描述 | ✔ | |
| FR-211 无类型参数返回文本 | ✔ | |
| FR-212 ask 失败可捕获 | ✔ | |
| FR-213 escalation 随行于 ask | ✔ | 见 FR-1.15；脚本无法开关，匿名子代理同样可升级 |
| FR-214 结果宽度（SHOULD） | ◐ | 仅合约层建议 |
| FR-215–218 phase 语义 | ◐ | 字面量/独立语句/扇出禁用/同名合并 ✔；词法归属由静态分析完成；FR-218「每阶段至少一 ask/world.run」**有意不强制**（D22：不改变输出、会逼出凑数调用并误伤交付阶段） |
| FR-219–226 hole | ◐ | 三种形式、9012 规则、prompt 插值、同 run 继续 ✔；9011 模型白名单 ✗ |
| FR-227–232 world.run | ✔ | 含 timeoutMs 与 output 三态 |
| FR-233–242 files/git | ✔ | caps 拒绝而非截断 |
| FR-243–248 channel/future | ◐ | 原语与 9001 诊断 ✔；死锁检测是 15s 启发式 |
| FR-249–262 artifact | ◐ | content 族完整；preset 只落声明与连线记录，无渲染 |
| FR-263–265 log/run/args | ✔ | |
| FR-266–268 return 与模型面/用户面分工 | ◐ | return 原样进通知；分工靠合约 |
| FR-269–277 编译器规则 | ◐ | 多数已实现（9001/9002/9003/9004/9005/9006/9007/9008/9009/9010/9011/9012/9013/9014/9015）；`declare` 禁、import/export 禁 ✔ |
| NFR-201 声明单一来源 | ✔ | `assets/facade.d.ts` |
| NFR-202 词法 phase 标注 | ✗ | 运行时「最近标记」近似 |
| NFR-203 可重放与投影存活 | ✔ | journal 重放 + report 序号去重 |

## 第 3 章 工具契约与运行时

| 需求 | 状态 | 说明 |
| --- | --- | --- |
| FR-301/302 合约门控与触发 | ✔ | `load_workflow_authoring` + `/workflow` |
| FR-303 来源互斥 | ✔ | `script`/`path` 恰好一个 |
| FR-304 内联先落盘 | ✔ | `.dsh-workflows/drafts/` |
| FR-305/306 诊断无副作用与格式 | ✔ | 测试覆盖行号 |
| FR-307/308 修复路径、草稿编辑无窗 | ✔ | |
| UI-301 确认窗内容 | ✔ | 问题卡片（dialog）或对话载荷（chat） |
| FR-309 批准即后台 | ✔ | job + 通知 |
| FR-310–316 CreateWorkflow | ◐ | `saved` 源、`ListModels` 未实现 |
| FR-317–330 AmendWorkflow | ◐ | 打停+导入+重启、新 id、superseded 无通知、`script_unchanged`、原地调参、诊断无副作用、跨会话强制确认均已实现；跨 provider 的强制确认与「在飞 ask 从中断处续起」未做 |
| FR-331–337 FillWorkflowHole | ◐ | 体内诊断锚到 fill 文件；fill_unchanged 未做 |
| FR-338–342 SaveWorkflow | ✔ | 元数据块 + 脚本正文；保存前编译；同名覆盖；`script_path` 丢弃旧元数据；args 声明与默认值闭环 |
| FR-343–346 EvalWorkflowSnippet | ✔ | 子集 facade（无 agent/report/artifact/hole/phase）、同步返回、不落盘；`world.run` 需用户同意；256KB 返回上限与墙钟上限 |
| FR-347–350 journal/重放/持久性 | ✔ | JSONL，先写后交付 |
| FR-351–354 provider/stall/ContextLimit | ◐ | 依赖宿主重试；stall 提示未做 |
| FR-355–361 状态机与停止原因 | ◐ | 四态四因 ✔；In-flight ask 续起未做 |
| FR-358 查询工具 | ◐ | `get_workflow_run`、`list_workflow_runs` ✔；阻塞等待、ListSavedWorkflows、ListModels ✗ |
| UI-303/304/305 面板与终局载荷 | ✔ | job 输出 + 快照 + 通知；输入框下方运行面板（阶段时间轴、责任人 chip、artifact、仪表盘、log）与右侧阶段详情页提供实时视图；artifact 卡片可开、终局载荷含 return/条目/artifact 清单 |
| FR-362–368 escalation | ✔ | 通知字段、单点挂起、无超时、逐字答复、三次上限、快照兜底、停止作废均已实现；「persona 要求卡壳就升级」是作者合约 §8 的判断层内容，不属引擎可强制项 |

## 第 4 章 交互

| 需求 | 状态 | 说明 |
| --- | --- | --- |
| UI-401 显式触发 | ✔ | Web：`/` 菜单原生行（图标 + 工作流 + workflow + 短说明）；非 Web：`/workflow` Host 命令；自定义命令名保留 Host 行 |
| UI-402 合约门 | ✔ | |
| UI-403 保存库优先 | ✔ | `list_saved_workflows` 供主 agent 在重写前先查；工作流以会话语言描述 |
| UI-404–408 提交/诊断/修复/确认 | ✔ | |
| UI-409–412、UI-452–459 确认窗 | ✔ | 五层结构化弹窗：任务概览、影响与权限、执行计划（阶段说明/并行/子代理/命令/产物/前置，可展开）、执行详情（配置/命令白名单/产物/脚本）、三操作（取消/请求修改/批准运行）；影响按命令语义保守推导；富 UI 缺失时退回 Markdown 与问题卡片。实机 composer 抢占待重启 App 后复验 |
| UI-413–419 运行面板 | ◐ | 输入框下方「工作流」药丸（空闲/运行中/已完成，可停止；无外边框，浮层复用原生 MenuSurface 与主题 token）：**阶段时间轴**（节点四态：已完成/进行中/待开始/已中断；责任人 chip；右侧 `已完成责任人/总数`；顶部 `已完成阶段/总阶段` 与进度条）、点击阶段在右侧栏新开独立详情标签页（子代理、字段网格条目、产物、本阶段日志）、artifact 清单（打开＝右侧栏原生预览、复制路径）、折叠 log；原始条目 JSON 段已移除，未归入阶段条目以只读卡片兜底；preset 仪表盘已绘制 metrics/table/board/chart（UI-444/448 ✔）；provider 等待在浮层顶部以状态点提示。实机点击验收待重启 App 后复验 |
| FR-405 查询三类 | ◐ | 快照 + 列表 ✔；阻塞等待 ✗ |
| UI-420–425 escalation | ✔ | 通知含 run id/子代理名/问题/证据/`dwfq-` id，follow-up 消息送达；单点挂起、无超时、逐字答复、快照兜底（`pendingQuestions`）均实机验证 |
| UI-426–432 hole 通道 | ◐ | 通知字段 ✔、补洞 ✔、同 run ✔；确认窗规则与模型提示 ✗ |
| UI-433–440 amend | ✗ | |
| UI-441–443 resume/errored 指引/脚本随 run | ✔ | |
| UI-444–448 完成通知与报告协议 | ◐ | 三组载荷 ✔；四段式呈现由主 agent 依合约完成 |
| UI-449–451 终态处理 | ✔ | |

## 第 5 章 资产、适配层、验收

| 需求 | 状态 | 说明 |
| --- | --- | --- |
| FR-501 资产分发与版本标识 | ✔ | `assets/AUTHORING.md` 带合约版本 |
| FR-502 加载门控 | ✔ | |
| FR-503 版本一致性 | ✔ | 版本不符时 `load_workflow_authoring` 报错 |
| FR-504 引用而不复述 | ✔ | 合约自洽，PRD 只引用编号 |
| FR-510 会话循环 | ◐ | 每次 ask 新 activation + transcript 重放（非长会话） |
| FR-511 结构化输出 | ✔ | `outputSchema`；有界修复由宿主实现 |
| FR-512 搜索预算映射 | ◐ | 透传 |
| FR-513 模型路由 | ◐ | 声明与透传；跨 provider 确认窗 ✗ |
| FR-520/521/522 world 适配层 | ✔ | |
| UI-501 确认载荷 | ✔ | |
| UI-502 面板数据流 | ◐ | job 输出 + 快照 |
| UI-503 escalation | ✔ | 载荷字段齐全，follow-up 通知送达 owning 会话；问题卡片不参与（脚本级决策归主 agent） |
| UI-504 hole 载荷 | ✔ | site id/名/T/prompt/草稿行/前后 phase |
| UI-505/506 终态载荷与呈现 | ◐ | 载荷 ✔，呈现规则靠合约 |
| UI-507 等待 provider 提示 | ✗ | |
| FR-530 草稿目录 | ✔ | 自忽略目录 |
| FR-531 journal | ✔ | |
| FR-532 产物存储 | ◐ | content 字节与版本 ✔；preset 只记录 |
| FR-533 脚本路径与保存工作流 | ✔ | 脚本路径随 run；保存工作流带元数据、按名运行与发现列表 |
| NFR-501/502/503/504 安全 | ✔ | 确认门控、命令白名单、产物路径、机器所有草稿目录 |
| NFR-505/506 重放与增量修订 | ◐ | 重放 ✔；amend ✗ |
| NFR-507/508/509 provider | ◐ | 宿主级 |
| NFR-510/511/512 可移植性 | ◐ | 不硬编码模型；适配层以 `HostAdapter` 收敛；资产中立 ✔ |

## 验收标准

| 编号 | 状态 | 证据 |
| --- | --- | --- |
| AC-501 编译诊断样例 | ✔ | `test/engine.test.mjs`（行号与消息）+ 实机冒烟 |
| AC-502 确认窗内容清单 | ✔ | 节点/命令/全文/名称/并发 ✔；箭头由数据流推断（D21）；实机 `dwfcfm-769c609f9f39` 全项符合 |
| AC-503 缓存命中与失效 | ✔ | 单测覆盖操作一（改一条 ask，另一条命中）与操作三（首次 live `world.run` 后转现场）；实机 amend 复现「只重跑被改写的 ask」（journal 中 2 条 `from` 导入、1 条现场）。操作二由同一 hash 机制覆盖 |
| AC-504 补洞全流程 | ◐ | 1/2/3/7 项 ✔（单测）；4/5/6 项 ✗ |
| AC-505 amend 增量样例 | ✔ | 单测 + 实机：旧 run `superseded` 不发通知、新 run 带 `resumedFrom`、未变 ask 命中缓存；`script_unchanged` 与运行中 amend 有单测。errored→amend 未单独立例 |
| AC-506 状态机各态 | ◐ | completed/errored/stopped(user,model,interrupted) ✔；provider 分类 ✗ |
| AC-507 报告协议字段完整性 | ◐ | 1/2/4/5 项由通知载荷与去重支撑；呈现顺序靠主 agent |
| AC-508 escalation 走查 | ✔ | 实机：子代理提问 → 通知（`dwfq-ba53cc1d`）→ 快照列出 → 答复「用 A 标准」→ run `completed` 且 `return.answer` 逐字一致、pendingQuestions 清空。第 4 项由「无超时 + 仅停止时作废」实现并有用例；第 5 项（第四次以普通结果返回）有单测 |
| AC-509 provider 重试与等待提示 | ✗ | 宿主级 |
| AC-510 方法论资产门控 | ✔ | `test/host.test.mjs` |

## 插件形态验收（本项目目标要求 1–4）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 可在 DSH 插件管理里开启/关闭 | ✔ | `plugin_manager` install/remove、行 disable/enable 均 `applied`；关闭后命令与工具随 Cordis 上下文注销（`test/host.test.mjs` 覆盖注册面） |
| `/` 菜单出现「工作流」原生行并可触发 | ◐ | 旧 Host 行已由用户会话实测；新客户端已加载并注册（原生行默认可见；点选/裸 Enter 先进入输入模式），face/参数 claim/directive 对拍/旧行回退由 `test/client.test.mjs` 覆盖；待重开 `/` 菜单核对视觉 |
| 插件详情页设置项/开关 | ◐ | 详情页一级页内联设置区（位于「包含的组件」上方）+ 7 个 volatile 设置项，用原生 `SettingsForm`/`Switch`/`SegmentedControl` 渲染；保存写入 profile `cordis.patch.yml`。`plugins.row.config` 已移除，「动态工作流」行不可点击。`npm test` 90/90 + 真实 `client.js` 预览通过；待重启 App 后在真实插件页复验视觉与保存。 |
| 子功能开关落到设置 | ✔ | `authoringGate`、`confirmation`、`maxConcurrency`、`subagentModel`、`notifyOnSettle` 均实时读取；`menuEntry` 与 `commandName` 重载后生效 |
