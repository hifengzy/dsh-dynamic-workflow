# dsh-dynamic-workflow · DeepSeek Harness 动态工作流

[![npm version](https://img.shields.io/npm/v/dsh-dynamic-workflow.svg)](https://www.npmjs.com/package/dsh-dynamic-workflow)
[![npm downloads](https://img.shields.io/npm/dm/dsh-dynamic-workflow.svg)](https://www.npmjs.com/package/dsh-dynamic-workflow)
[![license](https://img.shields.io/npm/l/dsh-dynamic-workflow.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.2-4c7dff.svg)](https://deepseek.com)
[![engine](https://img.shields.io/badge/engine-node%3Avm%20sandbox-2e9e5b.svg)](docs/decisions-mvp.md)
[![tests](https://img.shields.io/badge/tests-85%20passing-2e9e5b.svg)](docs/acceptance.md)

**中文** · [English](README.en.md)

一个 DeepSeek Harness 插件：把用 TypeScript 写的确定性编排脚本编译成可在真实子代理会话上运行的工作流——编译诊断、确认窗（phase 图 + `world.run` 命令集 + 脚本全文）、后台运行与完成通知、可重放 journal，以及运行中可补的类型化洞（hole）。

```
/workflow 调研这三个 CLI 的取舍，用命令核实版本，最后给我一份对比报告
```

在 Web 客户端里，`/` 菜单使用与 DSH 原生命令一致的面：工作流图形图标、中文标题「工作流」、英文别名 `workflow`，以及右对齐的短说明。没有 Web 客户端的宿主仍注册同一个 `/workflow` Host 命令。

## 界面截图

|  |  |
|:---:|:---:|
| [![斜杠命令菜单里的工作流行](assets/screenshots/slash-command.png)](assets/screenshots/slash-command.png) | [![工作流确认卡](assets/screenshots/workflow-confirmation.png)](assets/screenshots/workflow-confirmation.png) |
| **斜杠命令** — / 菜单里的「工作流 · workflow」行 | **确认门控** — 阶段计划、命令与产物 |
| [![运行中的工作流面板](assets/screenshots/run-panel.png)](assets/screenshots/run-panel.png) | [![插件设置卡片](assets/screenshots/plugin-settings.png)](assets/screenshots/plugin-settings.png) |
| **运行面板** — 阶段时间轴、责任人 | **插件设置** — 命令入口、确认方式、并发、模型与通知 |

---

## 为什么要工作流引擎

让 agent 自己规划步骤很灵活，但不负责：计划活在上下文里，两次运行顺序会变，「测试过了」只是一句话而不是退出码；重跑一次就要重付一次推理，跑到一半崩掉前功尽弃。

工作流把**控制流从模型搬进程序**：脚本是确定性 TypeScript，模型只出现在叶子节点。运行前你批准一张图，运行中每一次模型调用与命令都进 journal，于是 run 可以被重放、续跑和修订。

| | 纯对话 / 提示链 | 动态工作流 |
|---|---|---|
| 步骤顺序 | 在上下文里逐轮决定 | 由脚本固定，批准前可见 |
| 「构建过了吗」 | 模型可能声称 | `world.run` 退出码决定分支 |
| 对 20 个对象扇出 | 串行多轮，上下文膨胀 | 并发子代理，一个命名 phase |
| 修一处后重跑 | 全部重付 | 未变的 ask 从 journal 重放（零 token） |
| 跑到一半崩了 | 从头再来 | `resume` 重放已落定部分继续 |
| 成本与时间 | 边跑边发现 | 批准前就看到 phase 图与命令集 |
| 审计 | 聊天记录 | journal + 产物版本 + 报告协议 |

你实际得到的是：**可重复的多步工作 + 确定性门控 + 并行叶子 + 人工批准 + 一张收据**。

## 具体能得到什么

- **批准的是计划，不是事后才发现计划。** 确认窗按「任务概览 → 执行影响与权限 → 执行计划 → 执行详情 → 操作」组织：阶段说明、负责子代理、依赖、命令与产物一眼可见，脚本全文按需展开；你点批准之前什么都不会发生，「请求修改」会把意见回传主 agent 且不创建运行。
- **确定性核验。** 命令名必须是编译期字符串字面量（白名单因此可审计）；退出码是脚本分支的值，模型无法「说」过失败的测试。
- **便宜的迭代。** `amend_workflow` 打停前代、把已落定的 ask 导入为缓存、以新 run id 重启：改一条提示，只为那一条付费。`eval_workflow_snippet` 在同一个沙箱里跑片段，不产生任何运行。
- **不冻住 run 的人工介入。** 卡住的子代理可以 escalation 提问，其余分支照常推进；脚本里的洞只暂停那一条分支，你补完代码，同一个 run 继续。
- **实时面板与真正的报告。** 阶段时间轴（节点状态、责任人 chip、`已完成/总数`）、点阶段在右侧栏打开独立详情页（条目以字段网格呈现，不再读 JSON）、log 流、可在右侧栏预览的产物、由 `report()` 驱动的 metrics/table/board/chart 仪表盘；完成通知按报告协议呈现：结论 → 逐条发现（证据 + 严重度）→ 核实了什么 → 没覆盖什么，primary 产物置顶。
- **provider 故障不进脚本。** 瞬时限流无限重试；确定性错误让 run 以 `stopped:provider` 停下并附修复指引；只有上下文超限是脚本可捕获的。
- **可复用工作流。** 脚本存到 `workflows/<name>.dwf.ts`（随仓库提交）或 `~/.dsh/workflows/`（本机全局），之后按名带参运行，参数先校验。

## 什么场景更合适

适合**步骤形状已知且会重复**的工作，哪怕输入每次不同：

- 对一组对象做审计/评审（文件、PR、页面、服务）：共享评审员 + 汇总；
- 发布、迁移前的门控：过不过由命令退出码决定；
- 多来源调研，最后合成一张可比的表；
- 需要监督、暂停、续跑、必要时找人的长任务。

不适合：一次性的创意写作、无法事先说清步骤的开放式探索、价值就是一个模型回答的任务——那些场景直接对话更便宜。

## 三个示例

**1. 评审一个 PR 的改动文件**——每个文件一个评审员、共享结论、确定性测试、一份报告。

```ts
interface Verdict { file: string; issues: string[]; severity: "low" | "high" }

phase("列出改动");
const changed = await files.glob("src/**/*.ts");

phase("逐个评审");
const reviewer = agent("评审员", "只报告真实缺陷，指出证据行号。");
const verdicts = await Promise.all(changed.slice(0, 8).map((file) =>
  reviewer.ask<Verdict>(`评审 ${file}，输出 JSON：{file, issues, severity}`),
));

phase("跑测试");
const tests = await world.run("npm", ["test"], { output: { tail: 40 } });

phase("出报告");
report({ files: verdicts.length, failed: tests.exitCode !== 0 }, "summary");
artifact.table("summary", { columns: [{ field: "file" }, { field: "severity" }] });
return {
  conclusion: tests.exitCode === 0 ? "测试通过，评审发现见下。" : "测试失败，先修再评。",
  findings: verdicts.flatMap((v) => v.issues.map((issue) => ({
    where: v.file, what: issue, evidence: "子代理评审",
    status: "unconfirmed" as const, severity: v.severity,
  }))),
  verified: [`npm test 退出码 ${tests.exitCode}`],
  notCovered: ["未做运行时压测"],
};
```

**2. 发布就绪门控**——命令决定，模型解释。

```ts
phase("构建与测试");
const build = await world.run("npm", ["run", "build"], { output: { tail: 40 } });
const tests = await world.run("npm", ["test"], { output: { tail: 40 } });

phase("总结阻塞项");
const analyst = agent("发布分析员");
const summary = await analyst.ask(
  `构建退出码 ${build.exitCode}，测试退出码 ${tests.exitCode}；用两句话总结是否可以发布。`,
);
return { canRelease: build.exitCode === 0 && tests.exitCode === 0, summary };
```

**3. 三个选项调研成一张表**——独立取证、一个裁决员、一块实时仪表盘。

```ts
interface Finding { option: string; fact: string; source: string }

phase("分别取证");
const researchers = ["A", "B", "C"].map((name) => ({ name, agent: agent(`研究员·${name}`) }));
const facts = await Promise.all(researchers.map(({ name, agent: a }) =>
  a.ask<Finding>(`调研选项 ${name}：给出一个可核实的事实与来源。`),
));

phase("汇总");
const judge = agent("裁决员");
const rows = await judge.ask<Finding[]>(`合并成表格：${JSON.stringify(facts)}`);

phase("发布");
rows.forEach((row) => report(row, "matrix"));
artifact.table("matrix", { key: "option", columns: [{ field: "option" }, { field: "fact" }, { field: "source" }] });
return { conclusion: `已对比 ${rows.length} 个选项。`, findings: [], verified: ["三个独立子代理"], notCovered: ["未做真实基准测试"] };
```

## 安装

**从 npm 安装**（包内含 `dist/`、`client.js`、`assets/`、`locale/`、`docs/`）：

```sh
# 在 DeepSeek Harness 中，通过插件管理工具：
plugin_manager install_bundle target=dsh-dynamic-workflow
plugin_manager set_plugin      target=include:dynamic-workflow enabled=true
```

或**从源码**安装（插件页「添加插件」选择本目录，或 `install_bundle` 传绝对路径）。profile 用 `link:` 链接目录，所以先执行 `npm install && npm run build`。

客户端半边改动需要重启 App；宿主半边改动通过关/开插件行重载。热重载会清空会话的作者合约门控——需要重新调用 `load_workflow_authoring`。

## 使用

1. `/workflow 调研这三个 CLI 的取舍`（或直接说「用工作流」）。
2. agent 加载作者合约、设计拓扑、调用 `create_workflow`。
3. 有诊断？编辑它指名的草稿文件，用 `path` 重提。
4. 在确认卡片上批准。运行在后台启动，完成时自动通知——无需轮询。
5. `get_workflow_run` 看快照，`fill_workflow_hole` 补洞生长，`resume_workflow_run` / `stop_workflow_run` / `amend_workflow` 管理生命周期。
6. escalation 会以问题形式到达，用 `resolve_workflow_question` 回答。
7. 可复用脚本用 `save_workflow` / `list_saved_workflows` 保存与发现。

| 工具 | 用途 |
|---|---|
| `load_workflow_authoring` | 加载作者合约（创作前必需） |
| `create_workflow` | 编译、确认、后台运行 |
| `confirm_workflow` | 批准或取消待确认的运行 |
| `amend_workflow` | 打停前代、导入缓存、以新 run id 重启 |
| `eval_workflow_snippet` | 同步试车台；不落盘；`world.run` 需同意 |
| `save_workflow` / `list_saved_workflows` | 保存与发现可复用脚本 |
| `get_workflow_run` / `list_workflow_runs` | 快照 / 枚举（含其他会话） |
| `fill_workflow_hole` | 在洞处生长脚本，同一 run 继续 |
| `resume_workflow_run` / `stop_workflow_run` | 停止态生命周期 |
| `escalate_workflow_question` / `resolve_workflow_question` | 运行中子代理提问与回答 |

设置项在插件**详情页**、`包含的组件` 上方，用 DSH 原生设置卡片展示：`menuEntry`（`auto` / `client` / `host`）、`commandName`、`confirmation`（`dialog`/`chat`/`auto`）、`maxConcurrency`、`subagentModel`、`notifyOnSettle`、`authoringGate`。`包含的组件` 里的「动态工作流」保持普通组件行，不再打开二级配置页。`menuEntry: auto` 在 Web 客户端启用原生行，其他宿主保留 Host 命令；自定义 `commandName` 会保留 Host 行（原生行固定为 `/workflow`）。

## 工作原理

- 脚本以 TypeScript `strict` 对单一 facade（`assets/facade.d.ts`）编译，并经过静态规则（`9001`–`9016`：禁用 API、非确定性、字面量约束、洞、preset、产物）。
- 执行在 `node:vm` 沙箱中进行，没有 `fs`/`fetch`/`process`；可用 `files`、`git`、`world.run`、`agent`、`channel`/`future`、`artifact`、`report`、`log`、`hole`、`phase`。
- 每次 ask、命令与世界读取都落进 JSONL journal：`resume` 重放它，`amend` 把它当作修订缓存导入，report 条目与仪表盘跨重放存活。
- 运行面板读的是与原生任务列表同源的 job 流，不新增插件私有协议：输入框下方一颗药丸，点开是阶段时间轴、责任人 chip、产物、仪表盘与折叠 log；点击阶段在右侧栏新开独立详情标签页。

## 文档

- [交付清单](docs/delivery.md) — 安装、五分钟验收、已知限制。
- [验收记录](docs/acceptance.md) — AC-501…AC-510 与证据。
- [PRD](docs/PRD-通用动态工作流引擎.md) — 权威规格（`FR-*`、`UI-*`、`NFR-*`）。
- [决策](docs/decisions-mvp.md) — D1…D27，含有意偏差。
- [作者合约](assets/AUTHORING.md) — 脚本能依赖什么。

## 环境要求

- DeepSeek Harness 0.2.2+（Web 版；面板是客户端半边）。
- Node.js 22+。

## 许可

MIT © hifengzy
