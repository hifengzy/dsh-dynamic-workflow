# 交付清单（v0.1.0）

- 形态：DeepSeek Harness bundle 插件 `dsh-dynamic-workflow`（Host 半 + Web Client 半 + 设置页）。
- 规格：[PRD](PRD-通用动态工作流引擎.md)；验收：[acceptance.md](acceptance.md)；覆盖：[mvp-coverage.md](mvp-coverage.md)；决策：[decisions-mvp.md](decisions-mvp.md)。
- 最近一次交付检查（2026-12-01）：`npx tsc --noEmit` 通过；`npm test` **55/55**；`npm pack --dry-run` 61 个文件 / 395 kB；工作树干净；profile 中 `include:dynamic-workflow` 已启用。

## 1. 安装与启用

```bash
# 从 npm 安装（公开包，首次发布会经过 npm 的新包审核）
plugin_manager install_bundle  target=dsh-dynamic-workflow
plugin_manager set_plugin      target=include:dynamic-workflow  enabled=true

# 或从本地目录安装（profile 依赖写成 link:）
plugin_manager install_bundle  target=/Users/fengzy/workspace/github/dynamic-workflow
plugin_manager set_plugin      target=include:dynamic-workflow  enabled=true
```

- 入口 id：`include:dynamic-workflow`；包名：`dsh-dynamic-workflow`（2026-12-02 由 `dsh-plugin-dynamic-workflow` 更名；GitHub 仓库 `hifengzy/dsh-dynamic-workflow`，主分支 `main`，tag `v0.1.0`）。
- 卸载：`set_plugin enabled=false` 或 `remove_bundle`；`~/.dsh/workflows/` 下的全局保存工作流不会被删除。
- 客户端 bundle 改动后需要**重启 App**（本 profile 的 HMR 通道 `9230` 在非 dev 模式不可用）；Host 侧改动可用 `set_plugin` 关/开。

## 2. 五分钟验收

1. 会话输入 `/workflow`（或 `/` 菜单里的「工作流」原生行）→ 主 agent 进入创作态。
2. 让它写一个小工作流并提交 → 弹出「动态工作流确认」弹窗：任务概览、执行影响与权限、阶段计划（说明/子代理/命令/产物/依赖，可展开）、命令与权限页签、脚本全文页签；底部为取消 / 请求修改 / 批准运行。
3. 选「批准运行」→ 顶栏出现后台任务，输入框下方出现 `● 工作流 · <phase>` 药丸；点开看阶段时间轴与责任人 chip；点阶段在右侧栏开独立详情页（条目字段网格、子代理、产物、日志），另含 artifact（可打开）、仪表盘、折叠 log。
4. 完成通知按报告协议呈现（结论 → 发现 → 核实 → 未覆盖），primary artifact 置顶。

## 3. 功能清单

| 面 | 内容 |
| --- | --- |
| 命令 | Web：`/` 菜单原生行（图标 + 工作流 + workflow + 短说明）；非 Web：`/workflow` Host 命令；命令名可在设置里改（自定义名称保留 Host 行，重启后生效） |
| 工具 | `load_workflow_authoring`、`create_workflow`、`confirm_workflow`、`amend_workflow`、`eval_workflow_snippet`、`save_workflow`、`list_saved_workflows`、`get_workflow_run`、`list_workflow_runs`、`fill_workflow_hole`、`resume_workflow_run`、`stop_workflow_run`、`escalate_workflow_question`、`resolve_workflow_question` |
| 引擎 | TypeScript strict 编译 + 静态规则 9001–9016、`node:vm` 沙箱、JSONL journal 重放、修订缓存、洞（hole）、通道/未来、provider 韧性、artifact 版本、preset 仪表盘 |
| 面板 | 输入框下方药丸（空闲/运行中/等待 provider/已完成，可停止）+ 展开面板（阶段时间轴、责任人 chip、进度条、artifact 打开/复制路径、metrics/table/board/chart、折叠 log）+ 右侧阶段详情标签页（字段网格条目、子代理、产物、本阶段日志） |
| 设置 | 命令菜单来源、命令名、确认方式（问题卡片/对话）、并发上限、子代理模型、完成通知开关、作者合约门控 |
| 数据 | `<workspace>/.dsh-workflows/`（自忽略：drafts/runs/journal/artifacts）；`workflows/<name>.dwf.ts`（项目级保存）；`~/.dsh/workflows/`（全局保存） |

## 4. 验收结果

见 [acceptance.md](acceptance.md)。摘要：

- **通过**：AC-501、AC-502、AC-504(1–4)、AC-505、AC-507、AC-508、AC-510。
- **部分**：AC-503（操作二/三未逐条）、AC-506（`stopped:model`/`interrupted` 未构造）、AC-509（未接真实 provider 桩）。
- **待验收（外部条件）**：真实限流下的等待徽标、跨 provider 的 amend 强制确认、AC-506 的两种停止原因。
- 实机证据：`dwfrun-9ea26a7cc395`（报告协议）、`dwfrun-b3364b67a431`（面板数据）、`dwfrun-0ed425ae5ab2`（escalation）、`dwfrun-b33fc3711f27`（amend 缓存）。

## 5. 交付范围确认

- 2026-12-01，用户确认：上述「部分/待外部条件」项**接受为 v0.1.0 的已知限制**；交付范围即第 3 节功能清单。
- 遗留项（不在 v0.1.0 承诺内）：AC-503 操作二/三、AC-506 的 `stopped:model`/`interrupted`、AC-509 真实限流、跨 provider 的 amend 确认、provider 等待徽标的视觉确认。

## 6. 已知限制

1. provider 重试未实现「随重试自适应降低并发扇出」（NFR-508 的次要行为）。
2. FR-218「每阶段至少一 ask/world.run」不强制（D22：不改变输出、会逼出凑数调用、误伤交付阶段）。
3. artifact 预览走右侧栏原生预览，没有面板内嵌预览。
4. 修订缓存以「首个 live `world.run`」关闭（比 PRD 按 ask 更保守，D15）。
5. 跨 provider 的 amend 确认（FR-329.3）未实现。
6. 面板没有 provider 等待徽标的视觉确认（数据面已就绪）。

## 7. 版本与依赖

- 插件 0.1.0；对 `@deepseek-ai/dsh-tools` / `dsh-llm` 0.2.2-rc.5 编译；运行于 DSH 0.2.2（Web）。
- 运行时依赖：`typescript`（用户脚本编译）、`yaml`（保存库元数据）、`@deepseek-ai/schemastery`。
- 数据兼容：journal 与 `state.json` 带版本字段；破坏性变更须升 minor 并写迁移说明。
