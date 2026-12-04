/**
 * The DSH seam: everything the engine needs from the Host lives here.
 *
 * Narrow structural types are used instead of importing every DSH package at
 * runtime, so the same engine also runs under plain Node in the tests.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { AskRequest, AskResponse } from './engine/runtime.js'
import type { AskRegistry } from './engine/escalation.js'
import type { RunNotice } from './engine/types.js'
import { classifyProviderFailure, fixForCode, ProviderStopError, providerRetryDelay } from './engine/provider.js'

const here = dirname(fileURLToPath(import.meta.url))
const ASSET_ROOT = join(here, '..', 'assets')

export interface AgentLike {
  id: string
  session: { id: string }
  status?: string
  followup(message: unknown): void
  inject(message: unknown): void
}

export interface QuestionItem {
  id: string
  question: string
  detail?: string
  header?: string
  options?: Array<{ label: string; description?: string }>
  multiSelect?: boolean
}

export interface SubagentRuntime {
  startActivation(spec: Record<string, unknown>): Promise<{
    childId: string
    name: string
    result: Promise<{ output: Array<{ type: string; text?: string }>; structured?: unknown; stopReason?: string; diagnostic?: string }>
    dispose(): Promise<void>
  }>
}

export interface JobHandleLike {
  append(text: string, opts?: unknown): void
  updateProgress(line: string): void
}

export interface JobsRuntime {
  start(spec: Record<string, unknown>): string
}

export interface HarnessContext {
  tools: { register(definition: unknown): () => void; get(name: string, scope?: unknown): unknown }
  commands: { register(definition: unknown): () => void }
  /**
   * Cordis throws when a plugin reads a service it did not inject — even to
   * test it for `undefined`. Optional services are therefore always reached
   * through `get()`, which answers `undefined` instead.
   */
  get(key: string): unknown
  effect(callback: () => (() => void) | void): void
}

export function service<T>(ctx: HarnessContext, name: string): T | undefined {
  try {
    return (ctx.get(name) as T | undefined) ?? undefined
  } catch {
    return undefined
  }
}

/** Per-run conversation memory for the transcript-replay subagent strategy. */
const transcripts = new Map<string, string>()

export function transcriptFor(runId: string): string {
  return transcripts.get(runId) ?? ''
}

export function appendTranscript(runId: string, turn: string): void {
  const previous = transcripts.get(runId) ?? ''
  const next = previous === '' ? turn : `${previous}\n${turn}`
  // Keep the transcript bounded: the MVP replays conversation history in the
  // prompt instead of holding one live child session per subagent.
  transcripts.set(runId, next.length > 24_000 ? next.slice(next.length - 24_000) : next)
}

export async function ensureWorkspace(ctx: HarnessContext, agent: AgentLike, signal: AbortSignal): Promise<string> {
  const workingDirectory = service<{ ensure(agent: unknown, signal?: AbortSignal): Promise<string> }>(ctx, 'workingDirectory')
  if (workingDirectory !== undefined) return await workingDirectory.ensure(agent, signal)
  return process.cwd()
}

export function authoringText(): string {
  const text = readFileSync(join(ASSET_ROOT, 'AUTHORING.md'), 'utf8')
  const assetVersion = /合约版本：([^\s（]+)/.exec(text)?.[1]
  const engineVersion = readPackageVersion()
  // FR-503: a mismatched contract may not pass the gate with the wrong spec.
  if (assetVersion !== undefined && engineVersion !== undefined && assetVersion !== engineVersion) {
    throw new Error(`资产/引擎版本不符：合约 ${assetVersion}，引擎 ${engineVersion}；请重新安装同一版本的插件。`)
  }
  return text
}

function readPackageVersion(): string | undefined {
  try {
    const manifest = JSON.parse(readFileSync(join(ASSET_ROOT, '..', 'package.json'), 'utf8')) as { version?: string }
    return manifest.version
  } catch {
    return undefined
  }
}

/**
 * One ask = one subagent activation. Context continuity across asks on the same
 * agent is provided by replaying the prior exchanges into the prompt; structured
 * output comes from the host's `outputSchema` support.
 */
type Activation = Awaited<ReturnType<SubagentRuntime['startActivation']>>
type ActivationResult = Awaited<Activation['result']>

export async function askSubagent(
  ctx: HarnessContext,
  owner: AgentLike,
  request: AskRequest,
  runId: string,
  escalations: AskRegistry,
): Promise<AskResponse> {
  const subagents = service<SubagentRuntime>(ctx, 'subagents')
  if (subagents === undefined) throw new Error('宿主未提供 subagents 服务，无法创建子代理')
  const transcript = transcriptFor(runId)
  const prompt = [
    request.persona !== undefined && request.persona.trim() !== '' ? `## 你的人格与判断标准\n${request.persona.trim()}\n` : '',
    transcript !== '' ? `## 本次 run 中你已经历的往来（同一子代理的上下文）\n${transcript}\n` : '',
    '## 本次任务',
    request.instructions,
  ]
    .filter((part) => part !== '')
    .join('\n')

  const agentOptions = parseModelSpec(request.model)
  const spec: Record<string, unknown> = {
    provider: 'spawn',
    label: `dwf:${request.agentName ?? 'anonymous'}`,
    prompt: [{ type: 'text', text: prompt }],
    parent: owner,
    signal: request.signal,
    delivery: 'caller',
  }
  if (agentOptions !== undefined) spec.agentOptions = agentOptions
  if (request.schema !== undefined) spec.outputSchema = request.schema

  // ---- provider resilience: the script never sees model-side failures ----
  let waiting = false
  let attempt = 0
  const notifyProvider = (state: 'waiting' | 'resumed', detail?: string): void => {
    if (state === 'waiting') {
      if (waiting) return
      waiting = true
    } else {
      if (!waiting) return
      waiting = false
    }
    try {
      request.onProvider?.(state, detail)
    } catch {
      // A progress sink must never break the ask.
    }
  }
  const startWithHostCap = async (): Promise<Awaited<ReturnType<SubagentRuntime['startActivation']>>> => {
    try {
      return await subagents.startActivation(spec)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/ACTIVATION_LIMIT_REACHED/i.test(message)) throw error
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return await subagents.startActivation(spec)
    }
  }

  let activation = await startWithHostCap()
  let outcome: { result?: ActivationResult } = {}
  let unbind: () => void = () => undefined
  const restrictChild = (childId: string): void => {
    // A subagent may not start its own workflow (FR-1.8): mask the global tool.
    try {
      const child = (ctx.get('agents') as { get?(id: string): { ctx?: { tools?: { restrict(rule: unknown): () => void } } } } | undefined)?.get?.(childId)
      child?.ctx?.tools?.restrict({ deny: ['workflow', 'create_workflow'] })
    } catch {
      // Restriction is defense in depth; a missing agent view is not fatal.
    }
  }
  for (;;) {
    restrictChild(activation.childId)
    // Binding happens before awaiting the result, so the window is the model's
    // own first turn; a retry rebinds the new child.
    unbind = escalations.bind(activation.childId, {
      runId,
      ...(request.agentName !== undefined ? { agentName: request.agentName } : {}),
      signal: request.signal,
      questions: 0,
    })
    try {
      outcome = { result: await activation.result }
      notifyProvider('resumed')
      break
    } catch (error) {
      unbind()
      void activation.dispose().catch(() => undefined)
      if (request.signal.aborted) throw error
      const classified = classifyProviderFailure(error)
      if (classified.class === 'transient') {
        notifyProvider('waiting', classified.detail)
        await new Promise((resolve) => setTimeout(resolve, providerRetryDelay(attempt++)))
        activation = await startWithHostCap()
        continue
      }
      if (classified.class === 'deterministic') {
        throw new ProviderStopError(classified.code, fixForCode(classified.code), classified.detail)
      }
      if (classified.class === 'context') {
        const limit = new Error(`ask 超出模型上下文：${classified.detail || '请拆小 ask'}`)
        limit.name = 'ContextLimit'
        throw limit
      }
      throw error
    }
  }
  const result = outcome.result as ActivationResult
  try {
    const text = result.output
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text as string)
      .join('\n')
      .trim()
    if (result.stopReason !== undefined && result.stopReason !== 'completed') {
      throw new Error(`子代理以 ${result.stopReason} 结束${result.diagnostic !== undefined ? `：${result.diagnostic}` : ''}`)
    }
    appendTranscript(runId, `### 问（${request.agentName ?? '匿名'}）\n${request.instructions}\n### 答\n${text}`)
    if (request.schema !== undefined) {
      if (result.structured !== undefined) return { text, structured: result.structured }
      const parsed = tryParseJson(text)
      if (parsed !== undefined) return { text, structured: parsed }
      throw new Error('子代理没有返回结构化结果，且回复无法解析为 JSON')
    }
    return { text }
  } finally {
    unbind()
    await activation.dispose().catch(() => undefined)
  }
}

/** "providerId/modelId" or "modelId", optionally with a `$reasoningLevel` suffix. */
export function parseModelSpec(spec: string | undefined): { provider?: string; model?: string; reasoningEffort?: string } | undefined {
  if (spec === undefined || spec.trim() === '') return undefined
  const [head, level] = spec.split('$')
  const parts = head.split('/')
  const options: { provider?: string; model?: string; reasoningEffort?: string } = {}
  if (parts.length >= 2) {
    options.provider = parts[0]
    options.model = parts.slice(1).join('/')
  } else {
    options.model = head
  }
  if (level !== undefined && level.trim() !== '') options.reasoningEffort = level.trim()
  return options
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim()
  const candidates = [trimmed]
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed)
  if (fenced !== null) candidates.push(fenced[1].trim())
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      continue
    }
  }
  return undefined
}

export interface ConfirmationOption {
  label: string
  description?: string
}

export interface ConfirmationCard {
  question: string
  detail: string
  /** Offered actions; the default is approve/cancel. */
  options?: ConfirmationOption[]
  /** Labels the answer must carry; defaults suit the generic approve/cancel card. */
  approveLabel?: string
  rejectLabel?: string
  reviseLabel?: string
  /** Accept a free-text answer as change-request feedback. */
  allowFeedback?: boolean
}

export type ConfirmationDecision =
  | { outcome: 'approve' }
  | { outcome: 'reject' }
  | { outcome: 'revise'; feedback?: string }
  | { outcome: 'unavailable' }

/** Ask the user to approve a run in the host's own question card. */
export async function askConfirmation(
  ctx: HarnessContext,
  agent: AgentLike,
  signal: AbortSignal,
  card: ConfirmationCard,
): Promise<ConfirmationDecision> {
  const questions = service<{ ask(request: Record<string, unknown>): Promise<{ answers: Array<{ id: string; selected: string[]; custom?: string }> }> }>(ctx, 'userQuestions')
  if (questions === undefined) return { outcome: 'unavailable' }
  const approveLabel = card.approveLabel ?? '批准运行'
  const rejectLabel = card.rejectLabel ?? '取消'
  const reviseLabel = card.reviseLabel
  const options = card.options ?? [
    { label: approveLabel, description: '在后台运行，完成会自动通知。' },
    { label: rejectLabel, description: '不创建任何运行；草稿保留。' },
  ]
  try {
    const answer = await questions.ask({
      questions: [
        {
          id: 'confirm-workflow',
          header: '动态工作流确认',
          question: card.question,
          detail: card.detail,
          options,
          multiSelect: false,
        },
      ],
      agent,
      signal,
    })
    const item = answer.answers.find((entry) => entry.id === 'confirm-workflow')
    const selected = item?.selected ?? []
    const custom = item?.custom?.trim() ?? ''
    if (selected.includes(approveLabel)) return { outcome: 'approve' }
    if (reviseLabel !== undefined && selected.includes(reviseLabel)) {
      return { outcome: 'revise', ...(custom !== '' ? { feedback: custom } : {}) }
    }
    if (selected.includes(rejectLabel)) return { outcome: 'reject' }
    // A free-text answer is a change request only when the card supports one.
    // On a plain consent card it means the requested action was not approved.
    if (custom !== '' && card.allowFeedback === true) return { outcome: 'revise', feedback: custom }
    return { outcome: 'unavailable' }
  } catch {
    return { outcome: 'unavailable' }
  }
}

/** Live progress sinks: a run's phase/log lines reach its background job ring. */
export const progressSinks = new Map<string, (kind: 'log' | 'phase' | 'report', text: string) => void>()

/** Register a settled run as a background job so DSH announces completion. */
export function startWorkflowJob(
  ctx: HarnessContext,
  options: {
    label: string
    ownerId: string
    runId: string
    waitForSettle: () => Promise<RunNotice>
    onCancel: () => void
    render: (notice: RunNotice) => string
  },
): { jobId?: string } {
  const jobs = service<JobsRuntime>(ctx, 'jobs')
  if (jobs === undefined) return {}
  try {
    const jobId = jobs.start({
      kind: 'workflow',
      label: `工作流 · ${options.label}`,
      owner: options.ownerId,
      run(job: JobHandleLike) {
        progressSinks.set(options.runId, (kind, text) => {
          try {
            if (kind === 'phase') job.updateProgress(text)
            else job.append(`${kind === 'report' ? '条目 ' : ''}${text}\n`)
          } catch {
            // A settled job drops appends; that must never fail the run.
          }
        })
        const done = options.waitForSettle().then((notice) => ({
          // A superseded run was replaced by a revision; its job ends killed, not completed.
          status: notice.status === 'errored'
            ? ('failed' as const)
            : notice.status === 'superseded'
              ? ('killed' as const)
              : ('completed' as const),
          detail: notice.status,
          result: options.render(notice),
        }))
        return {
          cancel: () => {
            progressSinks.delete(options.runId)
            options.onCancel()
          },
          done,
        }
      },
    })
    return { jobId }
  } catch {
    return {}
  }
}

/** The recommended report shape (FR-267): conclusion → findings → verified → notCovered. */
interface WorkflowFinding {
  where: string
  what: string
  evidence: string
  status: 'verified' | 'unconfirmed'
  severity: 'low' | 'medium' | 'high'
}
interface WorkflowReport {
  conclusion: string
  findings: WorkflowFinding[]
  verified: string[]
  notCovered: string[]
}

function isWorkflowReport(value: unknown): value is WorkflowReport {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const report = value as Record<string, unknown>
  return typeof report.conclusion === 'string' && Array.isArray(report.findings)
    && Array.isArray(report.verified) && Array.isArray(report.notCovered)
    && report.findings.every((finding) => finding !== null && typeof finding === 'object')
}

/** UI-506: the report protocol order, with each finding's evidence and tags. */
function renderReport(report: WorkflowReport): string[] {
  const lines: string[] = []
  lines.push('结论：')
  lines.push(report.conclusion.trim() === '' ? '（未填写）' : report.conclusion.trim())
  lines.push(`发现（${report.findings.length} 条）：`)
  report.findings.slice(0, 50).forEach((finding, index) => {
    const status = finding.status === 'verified' ? 'verified' : 'unconfirmed'
    const severity = finding.severity === 'high' || finding.severity === 'medium' || finding.severity === 'low' ? finding.severity : 'low'
    lines.push(`${index + 1}. [${severity}] [${status}] ${String(finding.where ?? '')} — ${String(finding.what ?? '')}`)
    lines.push(`   证据：${String(finding.evidence ?? '')}`)
  })
  lines.push('核实了什么：')
  if (report.verified.length === 0) lines.push('- （未填写）')
  for (const item of report.verified.slice(0, 30)) lines.push(`- ${String(item)}`)
  lines.push('没覆盖什么：')
  if (report.notCovered.length === 0) lines.push('- （未填写）')
  for (const item of report.notCovered.slice(0, 30)) lines.push(`- ${String(item)}`)
  return lines
}

/** Represent a notice as bounded text for the model and for the job result. */
export function renderNotice(notice: RunNotice): string {
  const lines: string[] = []
  lines.push(`[动态工作流 ${notice.status}] run ${notice.runId} · ${notice.name}`)
  if (notice.stopReason !== undefined) lines.push(`<stop-reason>${notice.stopReason}</stop-reason>`)
  if (notice.error !== undefined) lines.push(`<error>${notice.error}</error>`)
  lines.push(`脚本：${notice.scriptPath}`)
  if (typeof notice.result !== 'undefined') {
    if (isWorkflowReport(notice.result)) {
      // The report protocol leads; the raw object stays in the snapshot.
      lines.push(...renderReport(notice.result))
    } else {
      lines.push(`return：\n${safeJson(notice.result, 12_000)}`)
    }
  }
  lines.push(`reported items：${notice.reportedItems.length} 条`)
  if (notice.reportedItems.length > 0) {
    lines.push('已落定条目：')
    for (const item of notice.reportedItems.slice(-20)) lines.push(`- ${safeJson(item, 800)}`)
  }
  if (notice.presets.length > 0) {
    lines.push('仪表盘（report 驱动的实时投影）：')
    for (const preset of notice.presets) lines.push(`- ${preset.id} · ${preset.kind}`)
  }
  if (notice.artifacts.length > 0) {
    lines.push('artifacts（primary 置顶）：')
    // Exactly one primary leads the block (UI-506); order is stable otherwise.
    const ordered = [...notice.artifacts].sort((a, b) => Number(b.primary === true) - Number(a.primary === true))
    for (const artifact of ordered) {
      lines.push(
        `- ${artifact.id} · ${artifact.kind} · v${artifact.version}${artifact.primary ? ' · primary' : ''} · ${formatBytes(artifact.bytes)}${artifact.path !== undefined ? ` · ${artifact.path}` : ''}`,
      )
    }
  }
  if (notice.status === 'errored') lines.push(`修法：编辑 ${notice.scriptPath} 修复后，再提交（amend 属第二版），或先看 get_workflow_run 快照。`)
  if (notice.status === 'stopped') lines.push('可用 resume_workflow_run 原样续跑。')
  if (notice.status === 'superseded') lines.push('该 run 已被 amend 取代，不再单独通知；请查看新 run。')
  lines.push('完成通知已送达，无需轮询。')
  return lines.join('\n').slice(0, 60_000)
}

export function notifyOwner(owner: AgentLike, text: string): void {
  try {
    const message = createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    })
    if (owner.status === 'idle') owner.followup(message)
    else owner.inject(message)
  } catch {
    // Delivery is best effort; the run record still holds everything.
  }
}

function safeJson(value: unknown, cap: number): string {
  try {
    const text = JSON.stringify(value, null, 1) ?? 'undefined'
    return text.length > cap ? text.slice(0, cap) + '\n…（已截断）' : text
  } catch {
    return String(value)
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
