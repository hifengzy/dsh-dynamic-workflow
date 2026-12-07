/**
 * Plugin entry: the /workflow entry point, the authoring tools, and the engine.
 *
 * The plugin registers only what this Host profile can serve: the command
 * surface (or defers it to the Web client's native row) and the tool surface.
 * Everything user-visible about the run is
 * pushed through the job completion notice or a follow-up message, so the
 * model never has to poll.
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Config as ConfigShape } from './config.js'
import { setting } from './config.js'
import {
  decideCommandEntry,
  directive,
  WORKFLOW_COMMAND_DESCRIPTION,
  WORKFLOW_COMMAND_NAME,
  WORKFLOW_DEFINITION_ID,
} from './directive.js'
import { AskRegistry } from './engine/escalation.js'
import { WorkflowService } from './engine/service.js'
import type { HostAdapter } from './engine/service.js'
import type { AgentLike, HarnessContext } from './harness.js'
import { askSubagent, notifyOwner, progressSinks, renderNotice, service } from './harness.js'
import { registerWorkflowTools } from './tools.js'

export const name = 'dynamic-workflow'

/** Services required for activation; optional ones are read through `ctx.get()`. */
export const inject = ['tools', 'commands', 'workingDirectory', 'subagents']

export { Config } from './config.js'

interface CommandInvocation {
  agent: AgentLike
  rawInput: string
  signal: AbortSignal
}

export function apply(ctx: Context, config: ConfigShape): void {
  const harness = ctx as unknown as HarnessContext
  const loadedContracts = new Set<string>()

  // Live settings: these are volatile Config fields, so a saved change in the
  // Plugins page applies to the next call without restarting the plugin.
  const adapter: HostAdapter = {
    ask: (owner, request) => askSubagent(harness, owner as AgentLike, request, request.runId, escalations),
    notifyQuestion: (owner, question) => {
      const lines = [
        `[escalation] run ${question.runId} · 子代理「${question.agentName ?? '匿名'}」`,
        `问题：${question.question}`,
      ]
      if (question.evidence !== undefined) lines.push(`证据：${question.evidence}`)
      lines.push(`question_id：${question.questionId}`)
      lines.push(
        '用 resolve_workflow_question(question_id, text) 回答；答复原文会成为该子代理本次工具调用的返回值。不回答就一直等待（不设超时），或 stop_workflow_run 取消。',
      )
      notifyOwner(owner as AgentLike, lines.join('\n'))
    },
    notifyText: (owner, text) => {
      notifyOwner(owner as AgentLike, text)
    },
    notify: (owner, notice) => {
      // A background job already announces settlement; a direct follow-up would
      // duplicate it.
      if (progressSinks.has(notice.runId)) return
      if (!setting(config.notifyOnSettle, true)) return
      notifyOwner(owner as AgentLike, renderNotice(notice))
    },
    progress: (runId, kind, text) => {
      progressSinks.get(runId)?.(kind, text)
    },
  }

  /** Which run/ask each child agent is serving, so escalation can find its run. */
  const escalations = new AskRegistry()
  const workflowService = new WorkflowService(adapter)
  harness.effect(() => () => workflowService.dispose())

  // This plugin owns its settings page; do not let the Host generate a second one.
  const settings = service<{ configure(policy: { auto: boolean }, fiber?: unknown): void }>(harness, 'settings')
  try {
    settings?.configure({ auto: false }, (harness as unknown as { fiber?: unknown }).fiber)
  } catch {
    // Older Hosts without the setting policy keep the auto behaviour.
  }

  registerWorkflowTools(harness, config, workflowService, escalations, {
    loaded: (agentId) => loadedContracts.has(agentId),
    mark: (agentId) => loadedContracts.add(agentId),
  })

  // A Host reload can compose the client graph before the new browser bundle
  // is picked up. Publishing the current artifact revision lets the client HMR
  // transport swap the plugin in pages that are already open.
  publishClientBundle(harness)

  const commandName = setting(config.commandName, WORKFLOW_COMMAND_NAME).replace(/[^a-z0-9_-]/g, '') || WORKFLOW_COMMAND_NAME
  const menuEntry = setting(config.menuEntry, 'auto')
  const webHost = service<unknown>(harness, 'webServer') !== undefined
  const entry = decideCommandEntry({ menuEntry, commandName, webHost })

  if (entry.clientEntry) {
    // The Web client renders the native row (icon + 工作流 + workflow) and
    // queues the same directive itself. Registering the Host command too would
    // collide with that client contribution.
    console.info(
      `[dynamic-workflow] Web client owns /${commandName} (${entry.reason}); no Host command registered`,
    )
  } else {
    const dispose = harness.commands.register({
      definitionId: WORKFLOW_DEFINITION_ID,
      name: commandName,
      description: WORKFLOW_COMMAND_DESCRIPTION,
      input: { hint: '<需求>' },
      async handler(invocation: CommandInvocation) {
        if (invocation.agent === undefined) return { kind: 'error', text: '这个命令需要一个会话才能启动工作流。' }
        const message = createUserMessage({
          content: [{ type: 'text', text: directive(invocation.rawInput ?? '') }],
          source: { kind: 'user' },
        })
        invocation.agent.followup(message)
        return { kind: 'success', text: '已进入动态工作流创作态：先加载作者合约，再设计拓扑并提交脚本。' }
      },
    })
    console.info(`[dynamic-workflow] /${commandName} registered on the Host (${entry.reason})`)

    // A Web carrier may compose after this plugin started. Once it exists, the
    // client row is available and the Host command must step aside.
    if (menuEntry !== 'host' && commandName === WORKFLOW_COMMAND_NAME) {
      whenService(harness, 'webServer', () => {
        dispose()
        console.info('[dynamic-workflow] Web carrier appeared; the Host command now defers to the client row')
      })
    }
  }
}

/** Browser package whose bundle this Host half ships. */
const CLIENT_PACKAGE_NAME = 'dsh-dynamic-workflow'

/**
 * Publish the current browser bundle revision to the client module registry.
 *
 * The registry composes rows while this plugin starts; the macrotask lets that
 * reconciliation finish before the revision is captured. Hosts without the
 * client module registry (non-Web profiles) simply skip this.
 */
function publishClientBundle(ctx: HarnessContext): void {
  const clientModules = service<{ rebuilt(id: string): string | undefined }>(ctx, 'clientModules')
  if (clientModules === undefined) return
  const timer = setTimeout(() => {
    try {
      const rev = clientModules.rebuilt(CLIENT_PACKAGE_NAME)
      if (rev !== undefined) console.info(`[dynamic-workflow] client bundle ${rev} published`)
    } catch (error) {
      console.warn('[dynamic-workflow] client bundle publish failed', error)
    }
  }, 0)
  ctx.effect(() => () => { clearTimeout(timer) })
}

/**
 * Run one callback when an optional Host service appears.
 *
 * The structural {@link HarnessContext} intentionally exposes only the
 * services the engine needs; newer Hosts carry Cordis's `inject` and older
 * fakes do not. Property access itself can throw under Cordis's injection
 * guard, so the lookup stays inside the try.
 */
function whenService(ctx: HarnessContext, key: string, callback: () => void): void {
  try {
    const inject = (ctx as unknown as { inject?: (deps: string[], cb: () => void) => unknown }).inject
    if (typeof inject === 'function') inject.call(ctx, [key], callback)
  } catch {
    // A Host without inject keeps the startup decision.
  }
}
