# 项目协作约定

## 项目概况

- 项目名：通用动态工作流引擎（目录 `dynamic-workflow`）。
- 产品定位：为任意 agent 宿主提供「用确定性程序编排非确定性模型会话」的动态工作流能力——脚本用 TypeScript 编写编排，模型会话只出现在叶子节点。
- 当前阶段：PRD（第 1–5 章）已定稿；第一版 DSH 插件 MVP 已实现并安装到 desktop profile（详见 [Handoff](docs/handoff.md) 与 [覆盖表](docs/mvp-coverage.md)）。
- 主文档：[docs/PRD-通用动态工作流引擎.md](docs/PRD-通用动态工作流引擎.md) 是唯一权威规格，需求编号为 `FR-*` / `UI-*` / `NFR-*` / `AC-*`，实现、评审与验收按编号引用。
- 历史资料：`docs/prd-sections/` 是合稿前的分章草稿，其需求编号约定与定稿不一致；与主文档冲突时以主文档为准，仅作回溯参考。
- 协作入口：[docs/workflow.md](docs/workflow.md) 记录 Handoff、项目主文档、决策日志、结构化计划与开发计划画布的实际路径和接手顺序。

## 当前工程事实

- 交付形态：DSH bundle `dsh-dynamic-workflow`（`package.json` 的 `dsh.bundle.patch` + `dsh.client`）。源码 `src/`（TypeScript），构建产物 `dist/` 入库；`npm run build` 构建，`npm test` 跑引擎与宿主胶合层测试。
- 命令入口：Web 用 Client 原生行（工作流图标 + `工作流` + `workflow` + 短说明），非 Web 用 Host `/workflow`；`menuEntry`（auto/client/host）控制，自定义 `commandName` 保留 Host 行（D28）。
- 运行时依赖：`typescript`（编译用户脚本）、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery`；插件以本地目录 `link:` 安装，因此 `node_modules/` 与 `dist/` 必须先就绪。
- 关键资产：`assets/facade.d.ts` 是编译器与文档共用的唯一 facade 声明（NFR-201）；`assets/AUTHORING.md` 是作者合约（带合约版本，`load_workflow_authoring` 加载）。
- 脚本规格：TypeScript `strict`（关闭 `noUncheckedIndexedAccess`），禁用 `Date.now()` / `Math.random()` / `new Date()` / `fetch` / `fs` / `process` 等不确定或越权原语（主文档第 2 章）。
- 运行数据：`<workspace>/.dsh-workflows/`（自忽略目录）：`drafts/`、`runs/<id>/journal.jsonl`、`runs/<id>/artifacts/`。
- 决策与边界：见 [docs/decisions-mvp.md](docs/decisions-mvp.md)；PRD 需求覆盖状态见 [docs/mvp-coverage.md](docs/mvp-coverage.md)。
- Git 已初始化，远程 `hifengzy/dsh-dynamic-workflow`，主分支 **`main`**（禁用 `master`）；按「提交前检查 `git status`」执行，`dist/` 随源码一并提交。

## 项目工作流

- 首次执行项目初始化或开发任务时，若本项目尚未接入 HDD，使用 `hdd-workflow` 探测并初始化。优先复用已有项目文档，核对工作流入口并运行校验。
- 已接入 HDD 时，按项目工作流入口接手。先读 Handoff，再按需查看主文档、决策日志和计划。
- 一次性咨询和只读任务保持只读。

<!-- init-workflow:begin -->
## 项目交接与计划画布

接手时先查看 [项目工作流](docs/workflow.md)，按其中的实际路径读取 Handoff，再查相关需求、计划和验证证据。
出现实质进展时，按项目工作流更新受影响的文档，并运行其中的机械校验。
<!-- init-workflow:end -->
