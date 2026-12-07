# 验收记录（AC-501 … AC-510）

- 规格：[PRD §5.4](PRD-通用动态工作流引擎.md#54-验收标准)。本文件记录每条的执行结果、证据与复验步骤；覆盖状态以 [mvp-coverage.md](mvp-coverage.md) 为准。
- 环境：macOS，DeepSeek Harness 0.2.2（Web GUI），插件以 `link:` 装入 desktop profile；单元/宿主测试 `node --test test/*.test.mjs`。
- 最近一次全量：**87/87 通过**（2026-12-07；`npm run typecheck` 同时通过）。

## 总表

| 标准 | 结果 | 证据 | 复验步骤 |
| --- | --- | --- | --- |
| AC-501 编译诊断样例 | 通过（单测） | `reports diagnostics with user-facing line numbers and the draft file`；`amending with identical path bytes is rejected as script_unchanged`；`authoring gate, compile diagnostics, confirmation and background run` | `npm test` |
| AC-502 确认窗内容清单 | 通过（单测 + 视觉预览；实机富弹窗待复验） | 单测：`compiles a facade-valid script…`、`phase edges come from data flow…`、`phase descriptions, parallel hints and command/artifact sites feed the confirmation card`、`the dialog carries the structured card and turns change requests into feedback`、`confirmation composer parses only its own structured question`、`confirmation dialog renders the structured plan and its actions`。视觉：真实 `client.js` 在 Chromium 900×1000 暗色 token 下渲染首屏/展开阶段/命令页签/脚本页签/请求修改态。历史实机（2026-12-01，`dwfcfm-769c609f9f39` → `dwfrun-26d30f9f13d8`）：4 节点、数据流箭头、命令集 `echo, pwd`、并发 5、artifact `report(markdown, primary), metrics1(metrics)`、脚本全文。 | 重启 App 后用 `/workflow` 提交小脚本 → 看五层弹窗与请求修改回流 |
| AC-503 缓存命中与失效 | 部分（单测） | 操作一：`amend imports unchanged asks…`；操作二：`a changed ask invalidates every ask after it, even with identical text` + 对照 `an amend that leaves every ask unchanged replays them all from cache`；关闭时机：`the imported cache closes after a live world.run in the revision` | 操作三（子代理写工作区）未实现，见 D26 |
| AC-504 补洞全流程 | 部分（单测） | `a run stops at an unfilled hole and reports the site`、`fill_workflow_hole grows the script, keeps the run id and replays settled asks`、`a compiled body failure keeps the hole waiting`、`resubmitting the same hole body is refused as fill_unchanged`、`a fill body that reads a binding declared after the hole is refused (9012)`、`a fill body that introduces a new model is refused (9011)` | 1–6 有证据；7（循环内同名 hole 逐轮执行）未断言 |
| AC-505 amend 增量 | 通过（单测） | `amend imports unchanged asks…`、`amend diagnostics leave the predecessor untouched`、`a settings-only amend retunes a live run in place`、`amending an errored run fixes it under a new run id and supersedes the failure`、`amending a running run stops and supersedes it in one call`、`amending with identical path bytes is rejected as script_unchanged` | `npm test` |
| AC-506 状态机各态 | 部分（单测） | completed/errored/stopped:user/superseded/stopped:provider 有测试；`stopped:model`、`stopped:interrupted` 未单独构造 | 逐态构造脚本 + stop/重启进程 |
| AC-507 报告协议 | 通过（单测 + 实机复验） | 单测：四段顺序 + primary 置顶、非报告返回兜底。实机复验（2026-12-01，`dwfcfm-c866a38595f8` → `dwfrun-9ea26a7cc395`）：通知依次出现 `结论：` / `发现（1 条）：` / `核实了什么：` / `没覆盖什么：`，artifacts 段 `report`（primary）排在 `notes` 之前。第 4/5 项（停止通知打捞、resume 去重）由 reported items 块与 journal 去重间接覆盖，未单独断言 | 重启后跑报告脚本，或看 `docs/acceptance.md` 记录 |
| AC-508 escalation 走查 | 通过（单测 + 实机） | `a subagent question suspends only its ask and the answer is returned verbatim`、`the fourth escalation returns an ordinary result instead of waiting`、`stopping the run voids its open question`；实机 `dwfrun-0ed425ae5ab2` / `dwfq-ba53cc1d` | `resolve_workflow_question` 实测 |
| AC-509 provider 重试与等待提示 | 部分（单测） | `transient provider failures retry outside the script and the run completes`、`a deterministic provider failure stops the run with a fix block`、`a long provider retry raises exactly one stall notice`、`ContextLimit is the one provider failure a script can catch` | 未用真实 provider 桩跑限流 |
| AC-510 方法论资产门控 | 通过（单测 + 实机） | `authoring gate, compile diagnostics, confirmation and background run`；早期实机「作者合约未加载」复现 | 新会话直接调 `create_workflow` |

## 逐条说明

### AC-501
编译诊断格式 `{文件}:{行}:{列} {消息}` 由编译器行偏移校正保证；响应含草稿路径与「未运行任何东西」。path 字节未变 → `script_unchanged`。编译干净 → 自动进入确认（`create_workflow` 返回 `awaiting_confirmation`）。

### AC-502
确认载荷字段：`phases`（同名合并、`loop`、可选 `description`、`parallel`）、`edges`（数据流推断，见 D21）、`commands` + `commandSites`（literal 去重与站点参数）、`artifacts` + `artifactSites`、`script`（提交原文）、`runName`、`purpose`、`source`、`maxConcurrency`、`subagentModel`。结构化卡片（`buildConfirmationCard`）据此生成任务概览、影响与权限、执行计划、执行详情与三操作；问题 detail 同时带可读 Markdown 与隐藏的 link-reference base64 标记（HTML 注释形式仅为旧数据兼容）；降级问题卡片不显示机器标记。富弹窗在 `conversation.composer` chain 抢占，标记缺失时退回 Markdown/问题卡片。

### AC-503
① 同名 ask 字节未变 → 缓存；改一条 → 只活跑改动的那条（`from` 计数）；② 改一条 ask 后**其全部下游 ask 转活跑**，未改 ask 的修订仍全命中（D26 两条测试）；③ 修订后的首个 live `world.run` 关闭缓存（D15）。**操作三未实现**：子代理的工具调用不暴露给插件，无法可靠判定「写过工作区」。

### AC-504
1/2/3/4 有测试（4 为 `fill_unchanged`）；5（`hole_not_waiting`）由 service 返回错误、未单独断言；6（9011）与 9012 的「体不读后声明」已实现并有测试；7（循环内同名 hole 逐轮执行）未断言。

### AC-506
| 态 | 证据 |
| --- | --- |
| completed | 多数用例终态 |
| errored | `a completed run is readable…` 之外的 errored 用例 + amend 修复路径 |
| stopped:user | `stopping the run voids its open question` |
| stopped:model / interrupted | 未构造 |
| stopped:provider | `a deterministic provider failure stops the run with a fix block` |
| superseded | amend 用例断言 predecessor 变 superseded |

### AC-507
四段呈现与 primary 置顶有单测；2026-12-01 首次实机冒烟（`dwfrun-26d30f9f13d8`）因宿主加载旧构建仍输出 JSON；**重启后复验**（`dwfrun-9ea26a7cc395`）四段齐全、顺序正确、primary 置顶，见上表。「停止时已 report 条目全进通知」由 notice 的 reported items 块承载，未单独断言；resume 去重由 journal 的 `report` 计数在 `replay` 用例中间接覆盖。

### AC-508
第 1–5 项有单测；第 6 项（`pendingQuestions` 兜底）由 `get_workflow_run` 快照字段承载，实机 escalation run 的快照含待答问题。

### AC-509
瞬态两次后成功、确定性 → stopped:provider、20 分钟提示恰一次、ContextLimit 可捕获，均有单测（假 provider 错误）。未接真实 provider 桩。

### AC-510
authoring 门控在 `apply` 注册的工具里统一检查；`saved` 来源运行的红线（唯一例外）**尚未实现**——当前 `create_workflow { saved }` 同样要求先加载合约（与 AC-510 的例外不符）。

## 待验收（无法在本机自动完成的项）

1. **AC-503 操作二/三**：需要在脚本里构造 `PASS` 插值与「子代理写文件」再 amend，逐条看缓存命中数。
2. **AC-506 的 stopped:model / interrupted**：需要宿主主 agent 停止与进程退出两个真实条件。
3. **AC-509 限流**：需要真实 provider 桩或可注入的限流响应。
4. **跨 provider 的 amend 强制确认**（FR-329.3）：需要两个 provider 的模型配置。
5. **provider 等待徽标的视觉确认**：需真实限流时看面板。
