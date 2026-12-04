/**
 * Workflow service: owns runs, drafts, confirmations and the background
 * execution of scripts.
 *
 * The service is host-agnostic: everything that touches DSH (spawning a
 * subagent, publishing bytes, notifying an owner session) goes through the
 * adapter interface. That keeps the engine testable with plain Node.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { compileScript, spliceHole } from './compiler.js'
import { checkHoleBody, checkHoleModels } from './hole-body.js'
import { Journal } from './journal.js'
import { executeScript, holeId } from './runtime.js'
import type { AskRequest, AskResponse, RunEvent } from './runtime.js'
import {
  ARTIFACT_FILE_CAP,
  ARTIFACT_MARKDOWN_CAP,
  ROOT_DIR,
  RunFiles,
  newConfirmationId,
  newRunId,
  ensureRoot,
  listRunIds,
  snapshotOf,
  writeDraft,
} from './store.js'
import type { RunStateFile } from './store.js'
import type {
  ArtifactDecl,
  ArtifactSummary,
  ConfirmationPayload,
  Diagnostic,
  PendingHole,
  PendingQuestion,
  RunNotice,
  RunSnapshot,
  RunStatus,
  ScriptManifest,
  StopReason,
} from './types.js'
import { resolveInside, toWorkspacePath } from './world.js'

/** The session id behind an owner agent (hosts expose `session.id`). */
export function ownerSessionId(owner: unknown): string | undefined {
  const session = (owner as { session?: { id?: unknown } } | undefined)?.session
  const id = session?.id
  return typeof id === 'string' ? id : undefined
}

export interface HostAdapter {
  ask(owner: unknown, request: AskRequest): Promise<AskResponse>
  notify(owner: unknown, notice: RunNotice): void
  /** Push one escalation to the owning session (FR-362). */
  notifyQuestion?(owner: unknown, question: PendingQuestion): void
  /** Push one plain-text notice (the provider stall hint, FR-353). */
  notifyText?(owner: unknown, text: string): void
  /** Optional live progress channel (job output / panel); no-op when absent. */
  progress?(runId: string, kind: 'log' | 'phase' | 'report', text: string): void
}

export interface PrepareInput {
  owner: unknown
  workspace: string
  name?: string
  /** One sentence the author supplied about what the run is for. */
  purpose?: string
  /** Where the script came from; shown in the confirmation card. */
  source?: 'inline' | 'path' | 'saved'
  script?: string
  path?: string
  args?: Record<string, unknown>
  maxConcurrency?: number
  subagentModel?: string
}

export type PrepareResult =
  | { status: 'compile_failed'; diagnostics: Diagnostic[]; draftPath: string; message: string }
  | { status: 'awaiting_confirmation'; payload: ConfirmationPayload; draftPath: string }

export type AmendResult =
  | { status: 'amended'; runId: string; superseded: string; name: string; scriptPath: string; imported: number; message: string }
  | { status: 'retuned'; runId: string; maxConcurrency: number; message: string }
  | { status: 'compile_failed'; diagnostics: Diagnostic[]; draftPath: string; message: string }
  | { status: 'script_unchanged'; message: string }

export interface ConfirmResult {
  status: 'started'
  runId: string
  name: string
  scriptPath: string
  jobId?: string
  phaseCount: number
  commands: string[]
  message: string
}

interface LiveExecution {
  abort: AbortController
  done: Promise<void>
}

interface RunRecord {
  workspace: string
  files: RunFiles
  state: RunStateFile
  journal: Journal
  owner: unknown
  execution?: LiveExecution
  logs: string[]
  reports: unknown[]
  artifacts: ArtifactSummary[]
  presets: Map<string, { kind: ArtifactDecl['kind']; spec: unknown }>
  pendingHoles: PendingHole[]
  agents: Map<string, 'idle' | 'busy' | 'done'>
  currentPhase?: string
  result?: unknown
  cacheHits: number
  cacheMisses: number
  settledNotice?: RunNotice
  /** Live concurrency cap, shared with the running script (FR-322). */
  concurrency: { value: number }
  /** Set by AmendWorkflow before stopping a running predecessor. */
  supersedeRequested?: boolean
  /** Active provider retry (FR-351/353); cleared on recovery or settlement. */
  providerWaiting?: { since: number; detail?: string }
  /** One-shot stall timer: the 20-minute notice fires at most once per retry. */
  stallTimer?: ReturnType<typeof setTimeout>
  /** Deterministic provider failure carried into the settle notice (FR-352). */
  errorBlock?: { code: string; message: string; fix: string }
  /** Last fill body attempted per hole id, so an identical retry is refused. */
  fillAttempts?: Map<string, string>
}

interface PendingConfirmation {
  payload: ConfirmationPayload
  record: Omit<RunRecord, 'execution' | 'concurrency'>
  expiresAt: number
}

const CONFIRMATION_TTL_MS = 30 * 60 * 1000

export class WorkflowService {
  private readonly runs = new Map<string, RunRecord>()
  private readonly confirmations = new Map<string, PendingConfirmation>()
  private readonly adapters = new Map<string, LiveExecution>()
  private readonly settleWaiters = new Map<string, Array<(notice: RunNotice) => void>>()
  private readonly questions = new Map<string, PendingQuestion & { resolve(text: string): void; reject(error: Error): void }>()
  private readonly settled = new Map<string, RunNotice>()
  private readonly progressAttached = new Set<string>()
  private readonly progressBacklog = new Map<string, Array<{ kind: 'log' | 'phase' | 'report'; text: string }>>()

  constructor(private readonly host: HostAdapter) {}

  /** Drop a run's live handle without touching its files (plugin unload). */
  dispose(): void {
    for (const record of this.runs.values()) {
      record.execution?.abort.abort()
      if (record.state.status === 'running') {
        record.state.status = 'stopped'
        record.state.stopReason = 'interrupted'
        record.state.finishedAt = new Date().toISOString()
        void record.files.writeState(record.state)
      }
    }
    this.runs.clear()
    this.confirmations.clear()
  }

  // -------------------------------------------------------------------------
  // CreateWorkflow
  // -------------------------------------------------------------------------
  async prepare(input: PrepareInput): Promise<PrepareResult> {
    if ((input.script === undefined) === (input.path === undefined)) {
      throw new Error('script 与 path 必须恰好传一个')
    }
    const name = (input.name ?? '').trim() === '' ? 'workflow' : String(input.name).trim()
    const workspace = input.workspace
    await ensureRoot(workspace)

    let draftPath: string
    let source: string
    if (input.script !== undefined) {
      source = input.script
      draftPath = await writeDraft(workspace, name, source)
    } else {
      const absolute = resolveInside(workspace, String(input.path))
      if (!existsSync(absolute)) throw new Error(`找不到脚本文件：${input.path}`)
      source = await readFile(absolute, 'utf8')
      draftPath = absolute.startsWith(workspace) ? absolute.slice(workspace.length + 1) : absolute
      // A path submission becomes this run's draft identity as-is.
      draftPath = absolute.slice(workspace.length + 1)
    }

    const compiled = compileScript(source, { file: draftPath })
    if (!compiled.ok) {
      return {
        status: 'compile_failed',
        diagnostics: compiled.diagnostics,
        draftPath,
        message:
          '编译失败，**未运行任何东西**。修复方式：编辑上面列出的草稿文件，然后以 path 重新提交同一文件；不要重发内联全文。',
      }
    }

    const runId = newRunId()
    const files = new RunFiles(workspace, runId)
    await files.ensure()
    await files.writeEffectiveScript(source)
    const confirmedAt = new Date()
    const payload: ConfirmationPayload = {
      confirmationId: newConfirmationId(),
      status: 'awaiting_confirmation',
      runName: name,
      draftPath,
      script: source,
      manifest: compiled.manifest,
      expiresAt: new Date(confirmedAt.getTime() + CONFIRMATION_TTL_MS).toISOString(),
    }
    if (input.purpose !== undefined && input.purpose.trim() !== '') payload.purpose = input.purpose.trim()
    if (input.source !== undefined) payload.source = input.source
    if (input.maxConcurrency !== undefined) payload.maxConcurrency = input.maxConcurrency
    if (input.subagentModel !== undefined) payload.subagentModel = input.subagentModel

    const maxConcurrency = normalizeConcurrency(input.maxConcurrency)
    const state: RunStateFile = {
      runId,
      name,
      status: 'running',
      scriptPath: draftPath,
      startedAt: confirmedAt.toISOString(),
      maxConcurrency,
      args: input.args ?? {},
      scriptText: source,
      compiledJs: compiled.js,
      schemas: compiled.schemas,
      manifest: compiled.manifest,
    }
    if (input.subagentModel !== undefined) state.subagentModel = input.subagentModel
    const ownerSession = ownerSessionId(input.owner)
    if (ownerSession !== undefined) state.ownerSession = ownerSession

    const record: Omit<RunRecord, 'execution'> = {
      workspace,
      files,
      state,
      journal: files.journal(),
      owner: input.owner,
      logs: [],
      reports: [],
      artifacts: [],
      presets: new Map(),
      pendingHoles: [],
      agents: new Map(),
      cacheHits: 0,
      cacheMisses: 0,
      concurrency: { value: maxConcurrency },
    }
    this.confirmations.set(payload.confirmationId, {
      payload,
      record,
      expiresAt: confirmedAt.getTime() + CONFIRMATION_TTL_MS,
    })
    return { status: 'awaiting_confirmation', payload, draftPath }
  }

  /** Approve a prepared run and start it in the background. */
  async approve(confirmationId: string): Promise<ConfirmResult> {
    const pending = this.confirmations.get(confirmationId)
    if (pending === undefined) throw new Error(`确认已失效或已被使用：${confirmationId}`)
    this.confirmations.delete(confirmationId)
    const record: RunRecord = {
      ...pending.record,
      concurrency: { value: pending.record.state.maxConcurrency },
    }
    await record.files.writeState(record.state)
    this.runs.set(record.state.runId, record)
    void this.launch(record)
    return {
      status: 'started',
      runId: record.state.runId,
      name: record.state.name,
      scriptPath: record.state.scriptPath,
      phaseCount: record.state.manifest.phases.length,
      commands: record.state.manifest.commands,
      message: '已批准，运行已在后台启动。完成会自动通知，无需轮询。',
    }
  }

  reject(confirmationId: string): { status: 'rejected'; message: string } {
    const pending = this.confirmations.get(confirmationId)
    if (pending === undefined) return { status: 'rejected', message: '该确认已失效或已处理；未创建任何运行。' }
    this.confirmations.delete(confirmationId)
    return {
      status: 'rejected',
      message: `已取消，未创建任何运行。草稿保留在 ${pending.payload.draftPath}，可编辑后重新提交。`,
    }
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------
  private async launch(record: RunRecord): Promise<void> {
    const abort = new AbortController()
    record.journal.resetConsumption()
    const done = (async () => {
      const outcome = await executeScript({
        runId: record.state.runId,
        ...(record.state.resumedFrom !== undefined ? { resumedFrom: record.state.resumedFrom } : {}),
        workspace: record.workspace,
        scriptPath: record.state.scriptPath,
        source: record.state.compiledJs,
        schemas: record.state.schemas,
        manifest: record.state.manifest,
        journal: record.journal,
        signal: abort.signal,
        args: record.state.args,
        maxConcurrency: record.state.maxConcurrency,
        concurrencyRef: record.concurrency,
        onHoleWait: (hole) => {
          if (!record.pendingHoles.some((h) => h.holeId === hole.holeId)) record.pendingHoles.push(hole)
        },
        host: {
          ask: async (request) => this.host.ask(record.owner, request),
          publishArtifact: async (request) => this.publish(record, request),
          emit: (event) => this.emit(record, event),
        },
      })

      if (record.supersedeRequested === true) {
        // A revision replaced this run: superseded is terminal and silent (FR-323).
        record.state.status = 'superseded'
        delete record.state.stopReason
      } else if (outcome.stopped) {
        if (record.state.status === 'running') {
          record.state.status = 'stopped'
          record.state.stopReason = record.state.stopReason ?? 'user'
        }
      } else if (outcome.providerStop !== undefined) {
        record.state.status = 'stopped'
        record.state.stopReason = 'provider'
        record.errorBlock = outcome.providerStop
        record.state.error = `provider ${outcome.providerStop.code}：${outcome.providerStop.message}\n修法：${outcome.providerStop.fix}`
        this.emitProgress(record.state.runId, 'log', '[provider] stopped')
      } else if (outcome.holeWait !== undefined) {
        // Still running: the branch waits for FillWorkflowHole. Nothing settles.
        record.state.status = 'running'
      } else if (outcome.error !== undefined) {
        record.state.status = 'errored'
        record.state.error = outcome.error
      } else {
        record.state.status = 'completed'
        record.result = outcome.result
      }

      if (record.state.status !== 'running') {
        this.progressAttached.delete(record.state.runId)
        this.progressBacklog.delete(record.state.runId)
        if (record.stallTimer !== undefined) clearTimeout(record.stallTimer)
        record.stallTimer = undefined
        record.providerWaiting = undefined
        this.cancelQuestions(record.state.runId, 'run 已结束，问题作废')
        record.state.finishedAt = new Date().toISOString()
        await record.files.writeState(record.state)
        const notice = this.buildNotice(record)
        record.settledNotice = notice
        this.settled.set(record.state.runId, notice)
        for (const waiter of this.settleWaiters.get(record.state.runId) ?? []) waiter(notice)
        this.settleWaiters.delete(record.state.runId)
        // superseded runs never announce themselves (FR-323); a job that waited
        // on them still resolves, its notice carries the superseded detail.
        if (record.state.status !== 'superseded') this.host.notify(record.owner, notice)
      }
    })()

    record.execution = { abort, done }
    this.adapters.set(record.state.runId, record.execution)
    await done
    this.adapters.delete(record.state.runId)
    record.execution = undefined
  }

  private emit(record: RunRecord, event: RunEvent): void {
    switch (event.type) {
      case 'log':
        record.logs.push(event.line)
        this.host.progress?.(record.state.runId, 'log', event.line)
        break
      case 'phase':
        record.currentPhase = event.name
        for (const [name, state] of record.agents) if (state === 'busy') record.agents.set(name, 'idle')
        // The pill reads this as its progress label; the tagged line lets the
        // timeline rebuild which agents belong to which phase after a reload.
        this.emitProgress(record.state.runId, 'log', `[phase] ${event.name}`)
        this.host.progress?.(record.state.runId, 'phase', event.name)
        break
      case 'report':
        record.reports.push(event.item)
        this.emitProgress(
          record.state.runId,
          'log',
          `[report] ${event.artifactId !== undefined ? event.artifactId : '-'} ${safeStringify(event.item)}`,
        )
        break
      case 'agent':
        record.agents.set(event.name, event.state === 'busy' ? 'busy' : event.state === 'done' ? 'done' : 'idle')
        // Tagged lines let the panel rebuild subagent cards without a new wire.
        this.emitProgress(record.state.runId, 'log', `[agent] ${event.name} ${event.state}`)
        break
      case 'artifact': {
        const index = record.artifacts.findIndex((a) => a.id === event.summary.id)
        if (index >= 0) record.artifacts[index] = event.summary
        else record.artifacts.push(event.summary)
        this.emitProgress(
          record.state.runId,
          'log',
          `[artifact] ${event.summary.id} ${event.summary.kind} v${event.summary.version} ${event.summary.primary ? '1' : '0'} ${event.summary.bytes} ${event.summary.artifactPath !== undefined ? encodeURIComponent(event.summary.artifactPath) : ''} ${event.summary.title ?? ''}`.trimEnd(),
        )
        void record.files.writeState(record.state)
        break
      }
      case 'provider': {
        if (event.state === 'waiting') {
          if (record.providerWaiting !== undefined) break
          record.providerWaiting = { since: Date.now(), ...(event.detail !== undefined ? { detail: event.detail } : {}) }
          this.emitProgress(record.state.runId, 'log', `[provider] waiting${event.detail !== undefined ? ` ${event.detail}` : ''}`)
          this.armStallNotice(record)
        } else {
          if (record.providerWaiting === undefined) break
          record.providerWaiting = undefined
          if (record.stallTimer !== undefined) clearTimeout(record.stallTimer)
          record.stallTimer = undefined
          this.emitProgress(record.state.runId, 'log', '[provider] resumed')
        }
        break
      }
      case 'preset':
        record.presets.set(event.id, { kind: event.kind, spec: event.spec })
        let specText = ''
        try {
          specText = JSON.stringify(event.spec ?? null)
        } catch {
          specText = 'null'
        }
        if (specText.length > 4000) specText = `${specText.slice(0, 4000)}…`
        this.emitProgress(record.state.runId, 'log', `[preset] ${event.id} ${event.kind} ${specText}`)
        break
      case 'hole/wait':
        if (!record.pendingHoles.some((h) => h.holeId === event.hole.holeId)) record.pendingHoles.push(event.hole)
        void record.files.writeState(record.state)
        break
    }
  }

  private async publish(
    record: RunRecord,
    request: { runId: string; id: string; kind: 'file' | 'markdown'; path?: string; content?: string; opts?: { title?: string; description?: string; primary?: boolean; contentType?: string } },
  ): Promise<{ id: string; version: number; bytes: number; artifactPath?: string }> {
    const previous = record.artifacts.find((a) => a.id === request.id)
    const version = (previous?.version ?? 0) + 1
    const result =
      request.kind === 'file'
        ? await record.files.publishFile(record.workspace, request.id, version, String(request.path))
        : await record.files.publishMarkdown(request.id, version, String(request.content ?? ''))
    return { id: request.id, version, bytes: result.bytes, ...(result.artifactPath !== undefined ? { artifactPath: result.artifactPath } : {}) }
  }

  // -------------------------------------------------------------------------
  // reads
  // -------------------------------------------------------------------------
  async snapshot(workspace: string, runId: string): Promise<RunSnapshot | undefined> {
    const live = this.runs.get(runId)
    if (live !== undefined) {
      const snapshot = snapshotOf(live.state, live.journal.all())
      snapshot.pendingHoles = [...live.pendingHoles]
      snapshot.agents = [...live.agents.entries()].map(([name, state]) => ({ name, state }))
      snapshot.logs = live.logs.slice(-200)
      snapshot.reports = [...live.reports]
      snapshot.artifacts = [...live.artifacts]
      snapshot.presets = [...live.presets.entries()].map(([id, preset]) => ({ id, kind: preset.kind, primary: false }))
      snapshot.pendingQuestions = this.questionsFor(live.state.runId)
      const liveOwner = ownerSessionId(live.owner) ?? live.state.ownerSession
      if (liveOwner !== undefined) snapshot.ownerSession = liveOwner
      if (live.providerWaiting !== undefined) snapshot.providerWaiting = { since: live.providerWaiting.since, ...(live.providerWaiting.detail !== undefined ? { detail: live.providerWaiting.detail } : {}) }
      if (live.errorBlock !== undefined) snapshot.errorBlock = live.errorBlock
      if (live.currentPhase !== undefined) snapshot.currentPhase = live.currentPhase
      if (typeof live.result !== 'undefined') snapshot.result = live.result
      return snapshot
    }
    const files = new RunFiles(workspace, runId)
    const state = await files.readState()
    if (state === undefined) return undefined
    return snapshotOf(state, files.journal().all())
  }

  async list(workspace: string): Promise<RunSnapshot[]> {
    const ids = await listRunIds(workspace)
    const out: RunSnapshot[] = []
    for (const id of ids.sort()) {
      const snapshot = await this.snapshot(workspace, id)
      if (snapshot !== undefined) out.push(snapshot)
    }
    return out.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
  }

  /** Session that owns a run, live or from disk (FR-329/330). */
  async ownerSessionOf(workspace: string, runId: string): Promise<string | undefined> {
    const live = this.runs.get(runId)
    if (live !== undefined) return ownerSessionId(live.owner) ?? live.state.ownerSession
    const state = await new RunFiles(workspace, runId).readState()
    return state?.ownerSession
  }

  get(runId: string): RunRecord | undefined {
    return this.runs.get(runId)
  }

  /** Bring a run that exists on disk back into memory (after a restart). */
  async load(workspace: string, runId: string, owner: unknown): Promise<RunRecord | undefined> {
    const existing = this.runs.get(runId)
    if (existing !== undefined) return existing
    const files = new RunFiles(workspace, runId)
    const state = await files.readState()
    if (state === undefined) return undefined
    const record: RunRecord = {
      workspace,
      files,
      state,
      journal: files.journal(),
      owner,
      logs: [],
      reports: [],
      artifacts: [],
      presets: new Map(),
      pendingHoles: [],
      agents: new Map(),
      cacheHits: 0,
      cacheMisses: 0,
      concurrency: { value: state.maxConcurrency },
    }
    this.runs.set(runId, record)
    return record
  }

  /** Runs recovered from disk after a restart are interrupted, not running. */
  async recover(workspace: string): Promise<void> {
    for (const runId of await listRunIds(workspace)) {
      const files = new RunFiles(workspace, runId)
      const state = await files.readState()
      if (state === undefined) continue
      if (state.status === 'running') {
        state.status = 'stopped'
        state.stopReason = 'interrupted'
        state.finishedAt = new Date().toISOString()
        await files.writeState(state)
      }
    }
  }

  /** Resolves with the terminal notice; used to tie a background job to a run. */
  async waitForSettle(runId: string): Promise<RunNotice> {
    const already = this.settled.get(runId)
    if (already !== undefined) return already
    return await new Promise<RunNotice>((resolve) => {
      const list = this.settleWaiters.get(runId) ?? []
      list.push(resolve)
      this.settleWaiters.set(runId, list)
    })
  }

  // -------------------------------------------------------------------------
  // mid-run interaction
  // -------------------------------------------------------------------------
  async fillHole(input: { runId: string; holeId: string; owner: unknown; script?: string; path?: string }): Promise<{
    status: 'filled'
    runId: string
    draftPath: string
    addedPhases: string[]
    message: string
  } | { status: 'compile_failed'; diagnostics: Diagnostic[]; fillPath: string; message: string }
    | { status: 'fill_unchanged'; message: string }> {
    const record = this.runs.get(input.runId)
    if (record === undefined) {
      const files = new RunFiles('.', input.runId)
      void files
      throw new Error(`hole_not_waiting：run ${input.runId} 不在运行中，或不在这个洞上等待`)
    }
    if (record.state.status !== 'running') {
      throw new Error(`hole_not_waiting：run ${input.runId} 的状态是 ${record.state.status}；先 resume 再补洞`)
    }
    const pending = record.pendingHoles.find((h) => h.holeId === input.holeId)
    if (pending === undefined) {
      throw new Error(`hole_not_waiting：${input.holeId} 不在等待中（已填充、尚未到达或 id 未知）`)
    }
    if ((input.script === undefined) === (input.path === undefined)) throw new Error('script 与 path 必须恰好传一个')

    const body = input.script ?? (await readFile(resolveInside(record.workspace, String(input.path)), 'utf8'))
    // AC-504.4: re-submitting byte-identical body after a failed attempt is a
    // no-op, not a second compile of the same file.
    record.fillAttempts = record.fillAttempts ?? new Map()
    if (record.fillAttempts.get(pending.holeId) === body) {
      return {
        status: 'fill_unchanged',
        message: `fill_unchanged：这次补洞体与上一次提交字节相同；洞仍在等待，改一处再提交。`,
      }
    }
    record.fillAttempts.set(pending.holeId, body)
    const decl = record.state.manifest.holes.find((h) => h.name === pending.name)
    if (decl === undefined) throw new Error(`找不到洞「${pending.name}」在脚本中的位置`)
    const fillPath = `${ROOT_DIR}/runs/${input.runId}/fills/${holeId(pending.name)}.ts`
    const absoluteFill = join(record.workspace, fillPath)
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(join(record.workspace, ROOT_DIR, 'runs', input.runId, 'fills'), { recursive: true }).catch(() => undefined)
    await writeFile(absoluteFill, body, 'utf8').catch(() => undefined)

    // Anchor: the hole's closing paren in the *effective* script. Finds the call
    // again rather than trusting a remembered offset, so chained fills work.
    const spliced = spliceHoleSource(record.state.scriptText, pending.name, body)
    if (spliced === undefined) throw new Error(`无法在生效脚本中定位洞「${pending.name}」`)

    const compiled = compileScript(spliced, { file: record.state.scriptPath })
    if (!compiled.ok) {
      return {
        status: 'compile_failed',
        diagnostics: compiled.diagnostics.map((d) => ({ ...d, file: fillPath })),
        fillPath,
        message: '补洞体编译失败，**未拼接任何内容**，洞仍在等待。请编辑该 fill 文件后以 path 重新提交。',
      }
    }

    // FR-226 / FR-220–223: checks that need the body's lexical shape.
    const bodyDiagnostics = [
      ...checkHoleBody({ body, source: record.state.scriptText, holeName: pending.name, fillFile: fillPath }),
      ...checkHoleModels(record.state.manifest.models, compiled.manifest.models, fillPath),
    ]
    if (bodyDiagnostics.length > 0) {
      return {
        status: 'compile_failed',
        diagnostics: bodyDiagnostics,
        fillPath,
        message: '补洞体未通过检查，**未拼接任何内容**，洞仍在等待。',
      }
    }

    const addedPhases = compiled.manifest.phases.map((p) => p.name).filter((name) => !record.state.manifest.phases.some((p) => p.name === name))
    record.state.scriptText = spliced
    record.state.compiledJs = compiled.js
    record.state.schemas = compiled.schemas
    record.state.manifest = mergeManifest(record.state.manifest, compiled.manifest)
    record.pendingHoles = record.pendingHoles.filter((h) => h.holeId !== input.holeId)
    await record.files.writeEffectiveScript(spliced)
    await writeFile(join(record.workspace, record.state.scriptPath), spliced, 'utf8')
    record.journal.append('hole/fill', input.holeId, { name: pending.name, filled: true })
    await record.files.writeState(record.state)

    // Restart the same run against the grown script: run id and journal stay,
    // every settled step replays from the journal at zero model cost.
    record.execution?.abort.abort()
    if (record.execution !== undefined) await record.execution.done
    void this.launch(record)
    return {
      status: 'filled',
      runId: input.runId,
      draftPath: record.state.scriptPath,
      addedPhases,
      message: `已补洞，同一 run（${input.runId}）继续执行；草稿已改写为生效脚本。`,
    }
  }

  async resume(input: { runId: string; owner: unknown; workspace?: string }): Promise<{ status: 'resumed'; runId: string; message: string }> {
    let record = this.runs.get(input.runId)
    if (record === undefined && input.workspace !== undefined) {
      record = await this.load(input.workspace, input.runId, input.owner)
    }
    if (record === undefined) {
      throw new Error(`找不到 run ${input.runId}；先用 list_workflow_runs 确认它属于哪个工作区`)
    }
    if (record.state.status === 'completed') throw new Error('completed 的 run 没有可恢复的内容；需要追加阶段请用 amend（第二版）')
    if (record.state.status === 'errored') {
      throw new Error(`errored 的 run 拒绝 resume：脚本文件 ${record.state.scriptPath} 未改的话会以同样方式失败`)
    }
    if (record.state.status === 'running') return { status: 'resumed', runId: input.runId, message: '该 run 仍在运行中，无需 resume。' }
    if (record.state.status !== 'stopped') throw new Error(`状态 ${record.state.status} 不支持 resume`)
    record.state.status = 'running'
    delete record.state.stopReason
    delete record.state.finishedAt
    record.state.startedAt = new Date().toISOString()
    await record.files.writeState(record.state)
    void this.launch(record)
    return { status: 'resumed', runId: input.runId, message: '已按 journal 重放并继续运行；完成会自动通知，无需轮询。' }
  }

  async stop(input: { runId: string; reason?: StopReason }): Promise<{ status: 'stopped'; runId: string; message: string }> {
    const record = this.runs.get(input.runId)
    if (record === undefined) throw new Error(`run ${input.runId} 不在运行中`)
    if (record.state.status !== 'running') return { status: 'stopped', runId: input.runId, message: `该 run 已是 ${record.state.status}，无需停止。` }
    record.state.stopReason = input.reason ?? 'model'
    this.cancelQuestions(record.state.runId, 'run 已被停止，问题作废')
    record.execution?.abort.abort()
    if (record.execution !== undefined) await record.execution.done
    if (record.state.status === 'running') {
      record.state.status = 'stopped'
      record.state.finishedAt = new Date().toISOString()
      await record.files.writeState(record.state)
      const notice = this.buildNotice(record)
      this.settled.set(record.state.runId, notice)
      for (const waiter of this.settleWaiters.get(record.state.runId) ?? []) waiter(notice)
      this.settleWaiters.delete(record.state.runId)
      this.host.notify(record.owner, notice)
    }
    return { status: 'stopped', runId: input.runId, message: '已停止；可用 resume 原样续跑。' }
  }

  /**
   * AmendWorkflow (PRD 3.3): one call stops a live predecessor, imports its
   * settled work as cache, and starts a new run under a new id.
   */
  async amend(input: {
    runId: string
    owner: unknown
    workspace: string
    script?: string
    path?: string
    name?: string
    maxConcurrency?: number | null
    subagentModel?: string | null
  }): Promise<AmendResult> {
    if (input.script !== undefined && input.path !== undefined) throw new Error('script 与 path 必须恰好传一个（或都不传，仅改设置）')
    const workspace = input.workspace
    const old = this.runs.get(input.runId) ?? (await this.load(workspace, input.runId, input.owner))
    if (old === undefined) throw new Error(`找不到 run ${input.runId}；先用 list_workflow_runs 确认`)

    const settingsOnly = input.script === undefined && input.path === undefined
    const limit = input.maxConcurrency === undefined ? undefined : resolveLimit(input.maxConcurrency, old.state.maxConcurrency)
    const limitChanged = limit !== undefined && limit !== old.state.maxConcurrency
    const model = input.subagentModel === undefined ? undefined : resolveModel(input.subagentModel)
    const modelChanged = input.subagentModel !== undefined && (model ?? '') !== (old.state.subagentModel ?? '')

    // FR-322: only the concurrency cap, and the run is live → retune in place.
    if (settingsOnly && input.maxConcurrency !== undefined && input.subagentModel === undefined && input.name === undefined && old.state.status === 'running') {
      return await this.retune(old, limit ?? old.state.maxConcurrency)
    }

    const name = input.name ?? old.state.name
    let source: string
    let scriptPath: string
    if (input.script !== undefined) {
      scriptPath = await writeDraft(workspace, name, input.script)
      source = input.script
    } else if (input.path !== undefined) {
      const absolute = resolveInside(workspace, input.path)
      scriptPath = toWorkspacePath(workspace, absolute)
      source = await readFile(absolute, 'utf8')
    } else {
      source = old.state.scriptText
      scriptPath = old.state.scriptPath
    }

    // FR-320: identical bytes with no settings change is a rejected no-op.
    if (input.path !== undefined && source === old.state.scriptText && !limitChanged && !modelChanged) {
      return {
        status: 'script_unchanged',
        message: `script_unchanged：文件字节与 run ${old.state.runId} 已运行的脚本一致，且本次未改 max_concurrency/subagent_model。未停止任何运行，未创建任何运行。`,
      }
    }

    const compiled = compileScript(source, { file: scriptPath })
    if (!compiled.ok) {
      return {
        status: 'compile_failed',
        diagnostics: compiled.diagnostics,
        draftPath: scriptPath,
        message: '编译失败：**未停止任何运行、未创建任何运行**。修响应指名的文件后以 path 重新提交。',
      }
    }

    // Stop quietly: a superseded run is terminal and announces nothing (FR-323).
    old.supersedeRequested = true
    if (old.state.status === 'running' && old.execution !== undefined) {
      old.execution.abort.abort()
      await old.execution.done
    } else {
      old.state.status = 'superseded'
      old.state.finishedAt = new Date().toISOString()
      await old.files.writeState(old.state)
    }

    const runId = newRunId()
    const files = new RunFiles(workspace, runId)
    await files.ensure()
    await files.writeEffectiveScript(source)
    const journal = files.journal()
    const imported = journal.importFrom(old.journal, ['ask/result', 'world/result', 'files/result', 'git/result'], old.state.runId)

    const maxConcurrency = limit ?? old.state.maxConcurrency
    const state: RunStateFile = {
      runId,
      name,
      status: 'running',
      scriptPath,
      startedAt: new Date().toISOString(),
      resumedFrom: old.state.runId,
      maxConcurrency,
      args: old.state.args,
      scriptText: source,
      compiledJs: compiled.js,
      schemas: compiled.schemas,
      manifest: compiled.manifest,
    }
    const nextModel = input.subagentModel !== undefined ? model : old.state.subagentModel
    if (nextModel !== undefined && nextModel !== '') state.subagentModel = nextModel
    const amendOwnerSession = ownerSessionId(input.owner) ?? old.state.ownerSession
    if (amendOwnerSession !== undefined) state.ownerSession = amendOwnerSession

    const record: RunRecord = {
      workspace,
      files,
      state,
      journal,
      owner: input.owner,
      logs: [],
      reports: [],
      artifacts: [],
      presets: new Map(),
      pendingHoles: [],
      agents: new Map(),
      cacheHits: 0,
      cacheMisses: 0,
      concurrency: { value: maxConcurrency },
    }
    this.runs.set(runId, record)
    await files.writeState(state)
    void this.launch(record)
    return {
      status: 'amended',
      runId,
      superseded: old.state.runId,
      name,
      scriptPath,
      imported,
      message: `已修订并重启：取代 ${old.state.runId}（superseded，不再通知），新 run ${runId}。已导入 ${imported} 条可复用记录；完成会自动通知，无需轮询。`,
    }
  }

  // -------------------------------------------------------------------------
  // escalation (FR-362)
  // -------------------------------------------------------------------------
  /**
   * A subagent's blocking question. Suspends only that ask: the promise stays
   * open with no timeout until the owner answers or the run is cancelled, and
   * the answer becomes the tool call's return value verbatim.
   */
  async askQuestion(input: { runId: string; agentName?: string; question: string; evidence?: string; signal: AbortSignal }): Promise<string> {
    const record = this.runs.get(input.runId)
    if (record === undefined) throw new Error(`问题所属的 run ${input.runId} 不在运行中`)
    const questionId = `dwfq-${randomUUID().replace(/-/g, '').slice(0, 8)}`
    const pending: PendingQuestion = {
      questionId,
      runId: input.runId,
      question: input.question,
      createdAt: new Date().toISOString(),
    }
    if (input.agentName !== undefined) pending.agentName = input.agentName
    if (input.evidence !== undefined && input.evidence !== '') pending.evidence = input.evidence

    const answer = await new Promise<string>((resolve, reject) => {
      if (input.signal.aborted) {
        reject(new Error('run 已停止，问题作废'))
        return
      }
      const onAbort = () => {
        this.questions.delete(questionId)
        reject(new Error('run 已停止，问题作废'))
      }
      input.signal.addEventListener('abort', onAbort, { once: true })
      this.questions.set(questionId, {
        ...pending,
        resolve: (text: string) => {
          input.signal.removeEventListener('abort', onAbort)
          this.questions.delete(questionId)
          resolve(text)
        },
        reject: () => onAbort(),
      })
      record.journal.append('question/ask', questionId, pending)
      this.host.notifyQuestion?.(record.owner, pending)
      this.emitProgress(input.runId, 'log', `子代理提问（${input.agentName ?? '匿名'}）：${input.question}`)
    })
    record.journal.append('question/answer', questionId, { answer })
    return answer
  }

  /** ResolveWorkflowQuestion: the answer text becomes the ask's return value. */
  resolveQuestion(input: { questionId: string; text: string }): { status: 'resolved' | 'unknown'; runId?: string; message: string } {
    const pending = this.questions.get(input.questionId)
    if (pending === undefined) {
      return {
        status: 'unknown',
        message: `找不到待答问题 ${input.questionId}：可能已回答、已随 run 结束作废，或 id 不正确。先用 get_workflow_run 看 pendingQuestions。`,
      }
    }
    pending.resolve(String(input.text))
    return { status: 'resolved', runId: pending.runId, message: '已答复：该文本逐字成为子代理本次工具调用的返回值，子代理从该点继续。' }
  }

  questionsFor(runId: string): PendingQuestion[] {
    return [...this.questions.values()]
      .filter((question) => question.runId === runId)
      .map(({ questionId, runId: owner, agentName, question, evidence, createdAt }) => {
        const copy: PendingQuestion = { questionId, runId: owner, question, createdAt }
        if (agentName !== undefined) copy.agentName = agentName
        if (evidence !== undefined) copy.evidence = evidence
        return copy
      })
  }

  /** A stopped or settled run leaves no question open (no dangling ask). */
  private cancelQuestions(runId: string, reason: string): void {
    for (const question of [...this.questions.values()]) {
      if (question.runId !== runId) continue
      this.questions.delete(question.questionId)
      question.reject(new Error(reason))
    }
  }

  /** FR-322: change the cap of a live run without stopping or replaying it. */
  private async retune(record: RunRecord, limit: number): Promise<AmendResult> {
    record.state.maxConcurrency = limit
    record.concurrency.value = limit
    await record.files.writeState(record.state)
    record.journal.append('run/retune', undefined, { maxConcurrency: limit })
    return {
      status: 'retuned',
      runId: record.state.runId,
      maxConcurrency: limit,
      message: `已原地调整并发上限为 ${limit}：同一 run、未打停、未重跑任何步骤。`,
    }
  }

  // -------------------------------------------------------------------------
  // progress plumbing for the run panel
  // -------------------------------------------------------------------------
  /**
   * Lines written before a background job attaches are buffered, so the panel
   * sees the phase manifest and the first subagent states even though the job is
   * created after the run starts.
   */
  private emitProgress(runId: string, kind: 'log' | 'phase' | 'report', text: string): void {
    if (this.progressAttached.has(runId)) {
      this.host.progress?.(runId, kind, text)
      return
    }
    const backlog = this.progressBacklog.get(runId) ?? []
    if (backlog.length < 500) backlog.push({ kind, text })
    this.progressBacklog.set(runId, backlog)
  }

  /** Flush buffered lines once the caller has attached a job sink, then stream live. */
  attachProgress(runId: string): void {
    if (this.progressAttached.has(runId)) return
    this.progressAttached.add(runId)
    const backlog = this.progressBacklog.get(runId)
    this.progressBacklog.delete(runId)
    if (backlog === undefined) return
    for (const line of backlog) this.host.progress?.(runId, line.kind, line.text)
  }

  /** Announce the approved phase list once a sink exists (the panel timeline). */
  announceManifest(runId: string): void {
    const record = this.runs.get(runId)
    if (record === undefined) return
    this.emitProgress(runId, 'log', `[manifest] ${record.state.manifest.phases.map((phase) => phase.name).join('|')}`)
    // Phase → agents is a static best effort from the analyzer, so the timeline
    // can already show who owns a phase that has not started. A JSON payload
    // survives phase names with spaces or pipes; lines from older runs simply
    // lack it and the panel falls back to runtime agent events.
    const declared = record.state.manifest.phases
      .filter((phase) => phase.agents !== undefined && phase.agents.length > 0)
      .map((phase) => ({ phase: phase.name, agents: phase.agents ?? [] }))
    if (declared.length > 0) this.emitProgress(runId, 'log', `[phase-agents] ${JSON.stringify(declared)}`)
  }

  /** Exactly one stall notice per retry episode (FR-353). */
  private armStallNotice(record: RunRecord): void {
    if (record.stallTimer !== undefined) return
    const override = Number(process.env.DWF_PROVIDER_STALL_MS ?? '')
    const delay = Number.isFinite(override) && override >= 0 ? override : 20 * 60 * 1000
    record.stallTimer = setTimeout(() => {
      record.stallTimer = undefined
      if (record.providerWaiting === undefined || record.state.status !== 'running') return
      const text = [
        `[动态工作流 等待] run ${record.state.runId} · ${record.state.name}`,
        'provider 重试已持续 20 分钟：运行没有坏，无需你采取任何行动；恢复后会自动继续。',
        '（该提示只发一次；面板上的「等待 provider」标记会随恢复消失。）',
      ].join('\n')
      this.emitProgress(record.state.runId, 'log', '等待 provider 已 20 分钟（无需行动）')
      try {
        if (this.host.notifyText !== undefined) this.host.notifyText(record.owner, text)
        else this.host.notify(record.owner, this.buildNotice(record))
      } catch {
        // A failed notice must not break the run.
      }
    }, delay)
    record.stallTimer.unref?.()
  }

  buildNotice(record: RunRecord): RunNotice {
    const errorText = record.state.error ?? (record.errorBlock !== undefined
      ? `provider ${record.errorBlock.code}：${record.errorBlock.message}\n修法：${record.errorBlock.fix}`
      : undefined)
    const notice: RunNotice = {
      runId: record.state.runId,
      name: record.state.name,
      status: record.state.status,
      reportedItems: [...record.reports],
      artifacts: [...record.artifacts],
      presets: [...record.presets.entries()].map(([id, preset]) => ({ id, kind: preset.kind, primary: false })),
      scriptPath: record.state.scriptPath,
      finishedAt: record.state.finishedAt ?? new Date().toISOString(),
    }
    if (record.state.stopReason !== undefined) notice.stopReason = record.state.stopReason
    if (record.state.error !== undefined) notice.error = record.state.error
    if (typeof record.result !== 'undefined') notice.result = record.result
    if (record.state.resumedFrom !== undefined) notice.resumedFrom = record.state.resumedFrom
    return notice
  }
}

/** Splice a body into the unfilled call `hole<T>("name", …)` in the effective script. */
export function spliceHoleSource(source: string, holeName: string, body: string): string | undefined {
  const escaped = holeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`hole\\s*(?:<[^>]*>)?\\s*\\(\\s*(['"\`])${escaped}\\1`, 'g')
  const match = pattern.exec(source)
  if (match === null) return undefined
  // Walk to the matching close paren of this call.
  let depth = 0
  let index = source.indexOf('(', match.index)
  for (; index < source.length; index++) {
    const char = source[index]
    if (char === '(') depth++
    else if (char === ')') {
      depth--
      if (depth === 0) break
    }
  }
  if (index >= source.length) return undefined
  return spliceHole(source, index, body)
}

function mergeManifest(base: ScriptManifest, next: ScriptManifest): ScriptManifest {
  const phases = [...base.phases]
  for (const phase of next.phases) {
    const found = phases.find((p) => p.name === phase.name)
    if (found === undefined) {
      phases.push(phase)
      continue
    }
    if (phase.description !== undefined) found.description = phase.description
    if (phase.parallel === true) found.parallel = true
    if (phase.agents !== undefined && phase.agents.length > 0) found.agents = phase.agents
  }
  const commands = [...base.commands]
  for (const command of next.commands) if (!commands.includes(command)) commands.push(command)
  const commandSites = [...base.commandSites]
  for (const site of next.commandSites) {
    if (!commandSites.some((existing) => existing.line === site.line && existing.cmd === site.cmd && existing.phase === site.phase)) commandSites.push(site)
  }
  const holes = [...base.holes]
  for (const hole of next.holes) if (!holes.some((h) => h.name === hole.name)) holes.push(hole)
  const artifacts = [...base.artifacts]
  for (const artifact of next.artifacts) if (!artifacts.some((a) => a.id === artifact.id)) artifacts.push(artifact)
  const artifactSites = [...base.artifactSites]
  for (const site of next.artifactSites) {
    if (!artifactSites.some((existing) => existing.line === site.line && existing.id === site.id && existing.phase === site.phase)) artifactSites.push(site)
  }
  return {
    phases,
    edges: next.edges.length > 0 ? next.edges : base.edges,
    commands,
    commandSites,
    artifacts,
    artifactSites,
    holes,
    agents: next.agents.length > 0 ? next.agents : base.agents,
    models: next.models.length > 0 ? next.models : base.models,
  }
}

function resolveLimit(value: number | null | undefined, fallback: number): number {
  if (value === undefined) return fallback
  // null removes the user's cap; the host's own subagent-tree limit stays.
  if (value === null) return 8
  return normalizeConcurrency(value)
}

function resolveModel(value: string | null | undefined): string | undefined {
  if (value === undefined || value === null) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function normalizeConcurrency(value: number | undefined): number {
  if (value === undefined) return 8
  if (!Number.isInteger(value) || value < 1) throw new Error('max_concurrency 必须是正整数')
  return Math.min(value, 32)
}

function safeStringify(value: unknown): string {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? '' : text.length > 2000 ? text.slice(0, 2000) + '…' : text
  } catch {
    return ''
  }
}

export type { ArtifactSummary, RunStatus, ConfirmationPayload, RunNotice, PendingHole, Journal }
