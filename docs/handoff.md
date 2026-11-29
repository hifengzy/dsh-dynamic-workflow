# 项目交接

## 当前状态

- 2026-11-30 完成项目初始化：接入 HDD 工作流，主文档复用合稿 PRD（第 1–5 章已定稿）；Handoff、决策日志、结构化计划与开发计划画布已建立。
- 开发计划已按 PRD §5.5 里程碑 M0/M1/M2 与 §5.4 验收标准拆分为 27 个任务、45 条依赖连线，当前焦点在「规格与准备」。
- 仓库内尚无源码、构建配置、测试与 Git 记录；工程实现未开始。
- 机械校验：`node docs/.workflow/plan.mjs build` 与 `check` 均通过（27 个任务 · 45 条连线 · docs/plan.html）。

## 下一步

1. 完成规格前置决策：合并主文档五处开放问题清单形成决策表并逐项拍板 <!-- task:spec-decisions -->。
2. 确认技术栈与工程骨架，初始化 Git 仓库与首提交 <!-- task:spec-toolchain -->。
3. 启动 M0 首个任务「提交与编译基线」<!-- task:m0-compile-baseline -->，按画布顺序推进 M0 其余任务，并在 M0 验收 <!-- task:m0-acceptance --> 留证。

## 待确认与人工介入

- 开放问题集中记录在主文档 §1.8、§2.13、§3.11、§4.15、§5.6，需产品负责人逐项拍板后才能锁定 M0 编码口径（见任务 spec-decisions）。
- 引擎实现语言与运行环境未在 PRD 中规定；默认假设 TypeScript + Node.js，需确认（见任务 spec-toolchain）。
- 当前目录不是 Git 仓库；是否 `git init` 与建立首个提交待确认（见任务 spec-toolchain）。
- 任务状态与依赖在 [结构化计划](plan.json) 维护，详细交互见 [画布](plan.html)。
