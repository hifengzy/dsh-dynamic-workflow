/**
 * The single source for the authoring directive the slash command queues.
 *
 * Two callers share this text: the Host slash command used by non-Web hosts,
 * and the Web client's native menu entry (the Client package cannot import a
 * Host module, so `client.js` carries a line-for-line copy that
 * `test/client.test.mjs` checks against this file).
 */

/** Stable identity the Web client uses to recognize the Host command. */
export const WORKFLOW_DEFINITION_ID = 'dsh-dynamic-workflow'

/** Default slash spelling and the only name the native Web row provides. */
export const WORKFLOW_COMMAND_NAME = 'workflow'

/** Short menu-summary shown by the Host command (non-Web hosts). */
export const WORKFLOW_COMMAND_DESCRIPTION = '用脚本编排子代理'

/** Where the command row comes from when a Web carrier is present. */
export type CommandMenuMode = 'auto' | 'client' | 'host'

/** One resolved command-entry choice. */
export interface CommandEntryDecision {
  /** True when this Host must register the slash command itself. */
  readonly registerHostCommand: boolean
  /** True when the Web client should render the native command row. */
  readonly clientEntry: boolean
  /** Why the choice fell this way, for a startup log line. */
  readonly reason:
    | 'web-client'
    | 'host'
    | 'forced-client'
    | 'forced-host'
    | 'custom-name'
    | 'no-web-client'
}

/**
 * Decide whether the Host slash command or the Web client row owns the entry.
 *
 * The Client contribution can only supply the native icon/label row; it cannot
 * coexist with a same-name Host command (the client catalog rejects the
 * collision). A custom `commandName` therefore keeps the Host command, and a
 * Web carrier is required for the client row.
 *
 * @param input - effective settings and whether this Host carries a Web UI.
 * @returns the registration decision.
 */
export function decideCommandEntry(input: {
  readonly menuEntry: CommandMenuMode
  readonly commandName: string
  readonly webHost: boolean
}): CommandEntryDecision {
  if (input.menuEntry === 'host') {
    return { registerHostCommand: true, clientEntry: false, reason: 'forced-host' }
  }

  const defaultName = input.commandName === WORKFLOW_COMMAND_NAME
  if (!defaultName) {
    // The native row is fixed to /workflow; keep the configured spelling alive
    // through the Host command instead of silently ignoring it.
    return { registerHostCommand: true, clientEntry: false, reason: 'custom-name' }
  }
  if (!input.webHost) {
    // No Web client exists to render the row, even when the setting asks for it.
    return { registerHostCommand: true, clientEntry: false, reason: 'no-web-client' }
  }
  if (input.menuEntry === 'client') {
    return { registerHostCommand: false, clientEntry: true, reason: 'forced-client' }
  }
  return { registerHostCommand: false, clientEntry: true, reason: 'web-client' }
}

/**
 * The user message that puts the main agent into authoring mode.
 * @param request - whatever followed the slash command, possibly empty.
 * @returns the directive text.
 */
export function directive(request: string): string {
  const goal = request.trim() === '' ? '（用户没有写需求；先用一句话问清要做什么，再继续。）' : request.trim()
  return [
    '用户通过 `/workflow` 触发了动态工作流。',
    '',
    `需求：${goal}`,
    '',
    '按以下顺序执行：',
    '1. 调用 `load_workflow_authoring` 加载作者合约。未加载时创作工具会拒绝执行。',
    '2. 依据合约 §2 设计子代理拓扑：彼此独立的条目并行（`map` 内 `agent()`），需要统一口径的打分/排序共享同一子代理；名字用会话语言、run 内唯一；凡能由命令裁决的检查用 `world.run` 读退出码。为每个 `phase()` 写一句话说明，并给 `create_workflow` 传 `purpose`。',
    '3. 用 `create_workflow` 提交脚本。第一次可内联 `script`；若返回编译诊断，编辑草稿文件后以 `path` 重新提交，不要重发全文。',
    '4. 编译干净后把确认载荷（任务概览、影响与权限、阶段计划、命令与脚本）给用户看，得到明确同意后才让运行开始；宿主提供问题卡片时会直接问你。用户选择「请求修改」时，按返回的修改意见编辑草稿后重新提交，不要启动运行。',
    '5. 运行在后台，完成会自动通知；不要轮询。运行中需要生长脚本时用 `fill_workflow_hole`，需要看现场时用 `get_workflow_run`。',
  ].join('\n')
}
