import z from '@deepseek-ai/schemastery'

/**
 * A live setting value.
 *
 * DSH keeps editable plugin settings as volatile Config fields: the resolved
 * config carries a wrapper whose `get()` reads the current settings document,
 * and the Plugins page edits exactly those fields. Ordinary (non-volatile)
 * config fields still reach `apply`, but no page can edit them.
 */
export interface VolatileValue<T> {
  get(): T
}

export interface Config {
  commandName: VolatileValue<string>
  menuEntry: VolatileValue<'auto' | 'client' | 'host'>
  confirmation: VolatileValue<'dialog' | 'chat' | 'auto'>
  maxConcurrency: VolatileValue<number>
  subagentModel: VolatileValue<string>
  notifyOnSettle: VolatileValue<boolean>
  authoringGate: VolatileValue<boolean>
}

/**
 * Settings shown on this plugin's page in the Plugins view, above its
 * `包含的组件` rows. Every field is volatile, so that page can edit it and reads
 * stay live; `commandName` and `menuEntry` are only consumed when the plugin
 * starts, so they take effect after the plugin row is re-enabled.
 */
export const Config = z.object({
  commandName: z.string().default('workflow').description('Slash command name (lowercase letters, digits, _ or -). Applies after the plugin restarts.').volatile(),
  menuEntry: z
    .union([z.const('auto'), z.const('client'), z.const('host')])
    .default('auto')
    .description('auto: a Web carrier renders the native row, other hosts keep the slash command; client: prefer the native Web row; host: always register the slash command. Applies after the plugin restarts.')
    .volatile(),
  confirmation: z
    .union([z.const('dialog'), z.const('chat'), z.const('auto')])
    .default('dialog')
    .description('dialog: ask in a question card when the host offers one; chat: return a pending confirmation for the agent to ask; auto: start immediately (debugging only).')
    .volatile(),
  maxConcurrency: z.number().min(1).max(8).default(5).description('Maximum number of subagent sessions in flight at once.').volatile(),
  subagentModel: z.string().default('').description('Default subagent model ("provider/model" or a bare id); empty inherits the session model.').volatile(),
  notifyOnSettle: z.boolean().default(true).description('Announce a settled run through the job completion notice.').volatile(),
  authoringGate: z.boolean().default(true).description('Refuse the authoring tools until load_workflow_authoring ran in this session.').volatile(),
}) as unknown as z<Config>

/** Read a live setting, falling back to a default if the wrapper is missing. */
export function setting<T>(value: VolatileValue<T> | T | undefined, fallback: T): T {
  if (value === undefined) return fallback
  if (typeof value === 'object' && value !== null && typeof (value as VolatileValue<T>).get === 'function') {
    return (value as VolatileValue<T>).get()
  }
  return value as T
}

export const DEFAULTS = {
  workspaceRoot: '.dsh-workflows',
  runIdPrefix: 'dwfrun-',
  maxConcurrrencyCeiling: 8,
} as const
