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
- **新决定**：第一版以 DeepSeek Harness 的单一 Host bundle（`dsh-plugin-dynamic-workflow`）交付，TypeScript + `tsc` 构建、`dist/` 入库；`/workflow` 斜杠命令进入创作态；确认窗默认走宿主问题卡片（`ctx.userQuestions`），不可用时退回对话式 `confirm_workflow`；脚本在 `node:vm` 内执行；journal 为每 run 一份 JSONL；运行作为 DSH 后台 job，落定以 job 完成通知送达。逐项决策与理由见 [decisions-mvp.md](decisions-mvp.md)（D1–D14）。
- **原因**：宿主已提供子代理、命令、问题卡片、jobs 与设置 schema，重复实现这些机制没有收益；把「第一版可安装、可实机测试」作为硬约束，优先交付完整闭环（编译→确认→真实子代理运行→通知→补洞→重放），把 amend 缓存、Eval、保存库、仪表盘渲染、escalation 明确排到第二版。
- **影响**：PRD 中与 amend/escalation/saved/Eval 相关的 MUST 需求在第一版为 `✗` 或 `◐`，状态见 [mvp-coverage.md](mvp-coverage.md)；后续里程碑按覆盖表逐项补齐并回归。
- **相关**：任务 `spec-decisions`、`spec-toolchain`、`m0-compile-baseline`；验证 `npm test`（14 项）与实机冒烟（见 Handoff）。
