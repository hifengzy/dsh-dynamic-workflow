/**
 * Plugin entry: the /workflow entry point, the authoring tools, and the engine.
 *
 * The plugin registers only what this Host profile can serve: the command
 * surface and the tool surface. Everything user-visible about the run is
 * pushed through the job completion notice or a follow-up message, so the
 * model never has to poll.
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Config as ConfigShape } from './config.js'
import { setting } from './config.js'
import { AskRegistry } from './engine/escalation.js'
import { WorkflowService } from './engine/service.js'
import type { HostAdapter } from './engine/service.js'
import type { AgentLike, HarnessContext } from './harness.js'
import { askSubagent, notifyOwner, progressSinks, renderNotice, service as getService } from './harness.js'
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

function directive(request: string): string {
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
  const service = new WorkflowService(adapter)
  harness.effect(() => () => service.dispose())

  // This plugin owns its settings page; do not let the Host generate a second one.
  const settings = getService<{ configure(policy: { auto: boolean }, fiber?: unknown): void }>(harness, 'settings')
  try {
    settings?.configure({ auto: false }, (harness as unknown as { fiber?: unknown }).fiber)
  } catch {
    // Older Hosts without the setting policy keep the auto behaviour.
  }

  registerWorkflowTools(harness, config, service, escalations, {
    loaded: (agentId) => loadedContracts.has(agentId),
    mark: (agentId) => loadedContracts.add(agentId),
  })

  const command = setting(config.commandName, 'workflow').replace(/[^a-z0-9_-]/g, '') || 'workflow'
  harness.commands.register({
    name: command,
    description:
      '动态工作流 · Dynamic workflow — 用 TypeScript 脚本编排子代理：编译诊断、确认窗、后台运行与完成通知。描述需求即可开始。',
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
}
