import z from '@deepseek-ai/schemastery'

export interface Config {
  enabled: boolean
  commandName: string
  confirmation: 'dialog' | 'chat' | 'auto'
  maxConcurrency: number
  subagentModel: string
  notifyOnSettle: boolean
  authoringGate: boolean
  draftRetentionDays: number
}

/**
 * Settings shown for this plugin. `.volatile()` fields are the ones DSH may
 * project into a settings form; the rest still work as ordinary layer config.
 */
export const Config = z.object({
  enabled: z.boolean().default(true).description('Register the /workflow command and the workflow tools.').volatile(),
  commandName: z.string().default('workflow').description('Slash command name (lowercase letters, digits, _ or -).').volatile(),
  confirmation: z
    .union([z.const('dialog'), z.const('chat'), z.const('auto')])
    .default('dialog')
    .description('dialog: ask in a question card when the host offers one; chat: return a pending confirmation for the agent to ask; auto: start immediately (debugging only).')
    .volatile(),
  maxConcurrency: z.number().min(1).max(8).default(5).description('Maximum number of subagent sessions in flight at once.').volatile(),
  subagentModel: z.string().default('').description('Default subagent model ("provider/model" or a bare id); empty inherits the session model.').volatile(),
  notifyOnSettle: z.boolean().default(true).description('Announce a settled run through the job completion notice.').volatile(),
  authoringGate: z
    .boolean()
    .default(true)
    .description('Refuse the authoring tools until load_workflow_authoring ran in this session.')
    .volatile(),
  draftRetentionDays: z.number().min(0).max(365).default(14).description('Drafts and run records older than this are pruned on start (0 keeps everything).'),
})

export const DEFAULTS = {
  workspaceRoot: '.dsh-workflows',
  runIdPrefix: 'dwfrun-',
  maxConcurrrencyCeiling: 8,
} as const

// Schemastery's Schema<Config> is structurally stricter than the inferred shape;
// the cast keeps one source for the settings while `apply` sees the plain shape.
export const ConfigSchema = Config as unknown as z<Config>
