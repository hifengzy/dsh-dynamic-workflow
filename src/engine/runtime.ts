/**
 * Runtime: executes one compiled script against the facade.
 *
 * The script is a deterministic program. Everything non-deterministic is a
 * facade call, and every facade call is answered from the journal first (a
 * resumed run pays nothing for work that already happened), then from the
 * host. Model sessions only appear at `agent().ask`, and their output is a
 * value — it can never change the orchestration structure.
 */

import { createHash } from 'node:crypto'
import vm from 'node:vm'
import type { ArtifactDecl, ArtifactSummary, HoleDecl, PendingHole, ScriptManifest } from './types.js'
import type { Journal } from './journal.js'
import type { GrepMatch, WorldRunResult } from './world.js'
import * as world from './world.js'

export class ScriptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScriptError'
  }
}

/** Deterministic model-side failure (FR-352); imported for the outcome check. */
import { ProviderStopError } from './provider.js'

/** The ask exceeded the model's context even after compaction (FR-354). */
export class ContextLimit extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContextLimit'
  }
}

/** Raised inside the vm when a hole has no body and the run is restarting. */
class HoleWait extends Error {
  readonly holeId: string
  constructor(holeId: string) {
    super(`run 正在等待补洞 ${holeId}`)
    this.name = 'HoleWait'
    this.holeId = holeId
  }
}

export interface AskRequest {
  runId: string
  agentName?: string
  persona?: string
  model?: string
  webSearchBudget?: number
  instructions: string
  schema?: unknown
  signal: AbortSignal
  /** Provider retry state, surfaced to the panel; never reaches the script. */
  onProvider?: (state: 'waiting' | 'resumed', detail?: string) => void
}

export interface AskResponse {
  text: string
  structured?: unknown
}

export type RunEvent =
  | { type: 'log'; line: string }
  | { type: 'phase'; name: string }
  | { type: 'report'; item: unknown; artifactId?: string }
  | { type: 'agent'; name: string; state: 'idle' | 'busy' | 'done' }
  | { type: 'artifact'; summary: ArtifactSummary }
  | { type: 'provider'; state: 'waiting' | 'resumed'; detail?: string }
  | { type: 'preset'; id: string; kind: ArtifactDecl['kind']; spec: unknown }
  | { type: 'hole/wait'; hole: PendingHole }

export interface RuntimeHost {
  ask(request: AskRequest): Promise<AskResponse>
  publishArtifact(request: {
    runId: string
    id: string
    kind: 'file' | 'markdown'
    path?: string
    content?: string
    opts?: { title?: string; description?: string; primary?: boolean; contentType?: string }
  }): Promise<{ id: string; version: number; bytes: number; artifactPath?: string }>
  emit(event: RunEvent): void
}

export interface ExecuteInput {
  runId: string
  resumedFrom?: string
  workspace: string
  scriptPath: string
  source: string
  schemas: Record<string, unknown>
  manifest: ScriptManifest
  journal: Journal
  host: RuntimeHost
  signal: AbortSignal
  args: Record<string, unknown>
  maxConcurrency: number
  /** Live cap shared with the service, so AmendWorkflow can retune a running run. */
  concurrencyRef?: { value: number }
  onHoleWait(hole: PendingHole): void
}

export interface ExecuteOutcome {
  result?: unknown
  error?: string
  holeWait?: string
  stopped?: boolean
  /** Deterministic provider failure: settle as stopped:provider with a fix. */
  providerStop?: { code: string; message: string; fix: string }
}

interface AgentState {
  name?: string
  chain: Promise<unknown>
  askCount: number
}

interface Persona {
  system?: string
  model?: string
  budget?: { webSearch?: number }
}

const REPORT_ITEM_CAP = 65_536
const REPORT_BYTES_CAP = 1024 * 1024
const REPORT_TOTAL_CAP = 1024 * 1024 * 1024

export async function executeScript(input: ExecuteInput): Promise<ExecuteOutcome> {
  const { journal, host, signal, workspace, manifest, schemas } = input

  // Projections already recorded before this execution; replaying them must not
  // show them twice (NFR-404).
  const reportedBefore = journal.all(['report']).length
  const logsBefore = journal.all(['log']).length
  let reportCount = 0
  let reportBytes = 0
  // A deterministic provider stop must escape the script's try/catch (FR-352):
  // the host records it here and the outcome wins over whatever the script returns.
  let providerStop: { code: string; message: string; fix: string } | undefined
  let logCount = 0

  const keyCounters = new Map<string, number>()
  const nextKey = (base: string): string => {
    const n = keyCounters.get(base) ?? 0
    keyCounters.set(base, n + 1)
    return `${base}#${n}`
  }

  // Concurrency: a FIFO semaphore. Independence is the script's job; this only
  // caps how many model sessions are in flight at once (FR-1.4). The cap is
  // read live so a settings-only amend can retune without restarting the run.
  const limit = Math.max(1, Math.trunc(input.maxConcurrency))
  const currentLimit = (): number => Math.max(1, Math.trunc(input.concurrencyRef?.value ?? limit))
  let active = 0
  const waiters: Array<() => void> = []
  const acquire = async (): Promise<void> => {
    if (active < currentLimit()) {
      active++
      return
    }
    await new Promise<void>((resolve) => waiters.push(resolve))
    active++
  }
  const release = (): void => {
    active = Math.max(0, active - 1)
    waiters.shift()?.()
  }

  // FR-326: imported records stop answering once this revision has touched the
  // world for real. A hit on a recorded read or command does not close it.
  let cacheOpen = true
  const takeOptions = (): { excludeInherited: boolean } => ({ excludeInherited: !cacheOpen })

  const agents = new Map<string, AgentState>()
  const personas = new Map<AgentState, Persona>()
  const guard = (): void => {
    if (signal.aborted) throw new ScriptError('run 被取消')
  }

  const agentState = (name: string | undefined): AgentState => {
    const key = name ?? `__anonymous-${agents.size}`
    let state = agents.get(key)
    if (state === undefined) {
      state = { chain: Promise.resolve(), askCount: 0 }
      if (name !== undefined) state.name = name
      agents.set(key, state)
    }
    return state
  }

  const runAsk = (state: AgentState, text: string, schemaId?: string): Promise<unknown> => {
    const ordinal = state.askCount++
    const key = state.name !== undefined ? `${state.name}#${ordinal}` : undefined
    const hash = createHash('sha256').update(text).digest('hex')

    if (key !== undefined) {
      const cached = journal.take<{ hash: string; text: string; structured?: unknown }>('ask/result', key, takeOptions())
      if (cached !== undefined) {
        if (cached.data.hash === hash) {
          if (cached.data.structured !== undefined) return Promise.resolve(structuredClone(cached.data.structured))
          return Promise.resolve(cached.data.text)
        }
        // The ask text changed, so the revision may take a different path from
        // here on: every later ask must run live too (AC-503 operation two).
        cacheOpen = false
      }
    }

    const persona = personas.get(state)
    const schema = schemaId === undefined ? undefined : schemas[schemaId]
    const task = async (): Promise<unknown> => {
      guard()
      if (state.name !== undefined) host.emit({ type: 'agent', name: state.name, state: 'busy' })
      await acquire()
      try {
        guard()
        const request: AskRequest = {
          runId: input.runId,
          instructions: text,
          signal,
          onProvider: (state, detail) => host.emit({ type: 'provider', state, ...(detail !== undefined ? { detail } : {}) }),
        }
        if (state.name !== undefined) request.agentName = state.name
        if (persona?.system !== undefined) request.persona = persona.system
        if (persona?.model !== undefined) request.model = persona.model
        if (persona?.budget?.webSearch !== undefined) request.webSearchBudget = persona.budget.webSearch
        if (schema !== undefined) request.schema = schema
        let response: AskResponse
        try {
          response = await host.ask(request)
        } catch (error) {
          const stop = error as { providerStop?: true; code?: string; message?: string; fix?: string }
          if (stop.providerStop === true) {
            providerStop = { code: String(stop.code ?? 'PROVIDER'), message: String(stop.message ?? ''), fix: String(stop.fix ?? '') }
          }
          throw error
        }
        const value = schema !== undefined ? response.structured : response.text
        journal.append('ask/result', key, { hash, text: response.text, structured: response.structured })
        guard()
        return value
      } finally {
        release()
        if (state.name !== undefined) host.emit({ type: 'agent', name: state.name, state: 'idle' })
      }
    }

    // FIFO: asks issued on one agent wait their turn in issue order (FR-207).
    const chained = state.chain.then(task, task)
    state.chain = chained.catch(() => undefined)
    return chained
  }

  const createAgent = (nameValue?: unknown, personaValue?: unknown) => {
    const name = nameValue === undefined || nameValue === null || nameValue === '' ? undefined : String(nameValue)
    if (name !== undefined) {
      if (name.length > 120) throw new ScriptError(`子代理名过长（${name.length} 字符，上限 120）`)
      if (agents.has(name)) throw new ScriptError(`重复的子代理名 ${name}；名字在一个 run 内必须唯一`)
    }
    const state = agentState(name)
    if (name !== undefined) personas.set(state, normalizePersona(personaValue))
    return {
      ask(instructions: string, schemaId?: string) {
        return runAsk(state, String(instructions), typeof schemaId === 'string' ? schemaId : undefined)
      },
    }
  }

  // ---- facade helpers -----------------------------------------------------

  const phaseFacade = (nameValue: string): void => {
    const name = String(nameValue)
    journal.append('phase/enter', nextKey(`phase:${name}`), { name })
    host.emit({ type: 'phase', name })
  }

  const logFacade = (message: string): void => {
    const line = String(message)
    const ordinal = logCount++
    if (ordinal < logsBefore) return
    journal.append('log', `log#${ordinal}`, { line })
    host.emit({ type: 'log', line })
  }

  const reportFacade = (item: unknown, artifactId?: string): void => {
    const ordinal = reportCount++
    const text = JSON.stringify(item)
    if (text === undefined) throw new ScriptError('report 条目必须是 JSON 可序列化值')
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes > REPORT_BYTES_CAP) throw new ScriptError(`report 条目超过 1 MiB 上限（${bytes} 字节）`)
    reportBytes += bytes
    if (reportCount > REPORT_ITEM_CAP) throw new ScriptError('report 条目超过每 run 65,536 条上限')
    if (reportBytes > REPORT_TOTAL_CAP) throw new ScriptError('report 累计超过每 run 1 GiB 上限')
    if (ordinal < reportedBefore) return
    const tag = artifactId === undefined ? undefined : String(artifactId)
    journal.append('report', `report#${ordinal}`, { item, artifactId: tag })
    host.emit({ type: 'report', item, ...(tag !== undefined ? { artifactId: tag } : {}) })
  }

  const declarePreset = (kind: ArtifactDecl['kind'], id: string, spec: unknown): void => {
    const key = `preset:${id}`
    const json = JSON.stringify(spec ?? null)
    const cached = journal.take<{ spec?: unknown }>('artifact/declare', key)
    if (cached !== undefined) {
      if (JSON.stringify(cached.data.spec ?? null) !== json) {
        throw new ScriptError(`artifact ${id} 的重复声明与已记录的声明不一致，整个 run 失败`)
      }
      return
    }
    journal.append('artifact/declare', key, { id, kind, spec })
    host.emit({ type: 'preset', id, kind, spec })
  }

  const publishContent = async (
    kind: 'file' | 'markdown',
    id: string,
    payload: { path?: string; content?: string },
    opts?: { title?: string; description?: string; primary?: boolean; contentType?: string },
  ): Promise<{ id: string; version: number }> => {
    guard()
    const previous = journal.all(['artifact/publish']).filter((e) => (e.data as { id?: string } | undefined)?.id === id)
    const version = previous.length + 1
    if (previous.length >= 16) throw new ScriptError(`artifact ${id} 超过每 id 16 个版本上限`)
    const publishing = host.publishArtifact({
      runId: input.runId,
      id,
      kind,
      ...(payload.path !== undefined ? { path: payload.path } : {}),
      ...(payload.content !== undefined ? { content: payload.content } : {}),
      ...(opts !== undefined ? { opts } : {}),
    })
    const tracked = publishing.then(() => undefined, () => undefined)
    pendingPublishes.add(tracked)
    let result: Awaited<typeof publishing>
    try {
      result = await publishing
    } finally {
      pendingPublishes.delete(tracked)
    }
    journal.append('artifact/publish', `artifact:${id}#v${version}`, {
      id,
      kind,
      version: result.version,
      bytes: result.bytes,
      primary: opts?.primary === true,
      ...(result.artifactPath !== undefined ? { artifactPath: result.artifactPath } : {}),
      ...(opts?.title !== undefined ? { title: opts.title } : {}),
      ...(opts?.description !== undefined ? { description: opts.description } : {}),
    })
    host.emit({
      type: 'artifact',
      summary: {
        id,
        kind,
        version: result.version,
        primary: opts?.primary === true,
        bytes: result.bytes,
        ...(opts?.title !== undefined ? { title: opts.title } : {}),
        ...(opts?.description !== undefined ? { description: opts.description } : {}),
        ...(payload.path !== undefined ? { path: payload.path } : {}),
        ...(result.artifactPath !== undefined ? { artifactPath: result.artifactPath } : {}),
      },
    })
    return { id, version: result.version }
  }

  const artifactFacade = {
    file(id: string, path: string, opts?: { title?: string; description?: string; primary?: boolean; contentType?: string }) {
      return publishContent('file', String(id), { path: String(path) }, opts)
    },
    markdown(id: string, content: string, opts?: { title?: string; description?: string; primary?: boolean }) {
      return publishContent('markdown', String(id), { content: String(content) }, opts)
    },
    chart(id: string, spec: unknown) {
      declarePreset('chart', String(id), spec)
    },
    table(id: string, spec: unknown) {
      declarePreset('table', String(id), spec)
    },
    metrics(id: string, spec: unknown) {
      declarePreset('metrics', String(id), spec)
    },
    board(id: string, spec: unknown) {
      declarePreset('board', String(id), spec)
    },
  }

  const worldRun = async (cmd: string, argsValue?: unknown, opts?: { timeoutMs?: number; output?: 'full' | 'discard' | { tail: number } }) => {
    guard()
    const args = Array.isArray(argsValue) ? argsValue.map((a) => String(a)) : []
    const key = nextKey(`world:${String(cmd)}\u0000${JSON.stringify(args)}\u0000${JSON.stringify(opts ?? null)}`)
    const cached = journal.take<WorldRunResult>('world/result', key, takeOptions())
    if (cached !== undefined) return { ...cached.data }
    const result = await world.execFile(String(cmd), args, {
      cwd: workspace,
      ...(opts?.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
      ...(opts?.output !== undefined ? { output: opts.output } : {}),
      signal,
    })
    journal.append('world/result', key, result)
    // A live command is the first write action a revision can perform.
    cacheOpen = false
    return result
  }

  const filesFacade = {
    async glob(pattern: string): Promise<string[]> {
      const key = nextKey(`files.glob:${String(pattern)}`)
      const cached = journal.take<string[]>('files/result', key, takeOptions())
      if (cached !== undefined) return [...cached.data]
      const result = await world.listFiles(workspace, String(pattern))
      journal.append('files/result', key, result)
      return result
    },
    async read(path: string): Promise<string> {
      const key = nextKey(`files.read:${String(path)}`)
      const cached = journal.take<string>('files/result', key, takeOptions())
      if (cached !== undefined) return cached.data
      const result = await world.readWorkspaceFile(workspace, String(path))
      journal.append('files/result', key, result)
      return result
    },
    async grep(pattern: string, glob?: string): Promise<GrepMatch[]> {
      const key = nextKey(`files.grep:${String(pattern)}\u0000${glob ?? ''}`)
      const cached = journal.take<GrepMatch[]>('files/result', key, takeOptions())
      if (cached !== undefined) return cached.data.map((m) => ({ ...m }))
      const result = await world.grepWorkspace(workspace, String(pattern), glob === undefined ? undefined : String(glob))
      journal.append('files/result', key, result)
      return result
    },
  }

  const gitFacade = {
    async changedFiles(base?: string): Promise<string[]> {
      const key = nextKey(`git.changedFiles:${base ?? ''}`)
      const cached = journal.take<string[]>('git/result', key, takeOptions())
      if (cached !== undefined) return [...cached.data]
      const result = await world.gitChangedFiles(workspace, base === undefined ? undefined : String(base))
      journal.append('git/result', key, result)
      return result
    },
    async diff(base?: string, path?: string): Promise<string> {
      const key = nextKey(`git.diff:${base ?? ''}\u0000${path ?? ''}`)
      const cached = journal.take<string>('git/result', key, takeOptions())
      if (cached !== undefined) return cached.data
      const result = await world.gitDiff(workspace, base === undefined ? undefined : String(base), path === undefined ? undefined : String(path))
      journal.append('git/result', key, result)
      return result
    },
    async status() {
      const key = nextKey('git.status')
      const cached = journal.take<Awaited<ReturnType<typeof world.gitStatus>>>('git/result', key, takeOptions())
      if (cached !== undefined) return { ...cached.data }
      const result = await world.gitStatus(workspace)
      journal.append('git/result', key, result)
      return result
    },
    async log(count?: number) {
      const key = nextKey(`git.log:${count ?? ''}`)
      const cached = journal.take<Array<{ hash: string; subject: string; author: string; date: string }>>('git/result', key, takeOptions())
      if (cached !== undefined) return cached.data.map((c) => ({ ...c }))
      const result = await world.gitLog(workspace, count)
      journal.append('git/result', key, result)
      return result
    },
  }

  // Content artifacts are effects the script may not await; the run must not
  // settle before their bytes and their publish records are in (UI-417).
  const pendingPublishes = new Set<Promise<unknown>>()

  const channels: ChannelRuntime[] = []
  const makeChannel = <T,>(name?: string): ChannelRuntime<T> => {
    const channel = new ChannelRuntime<T>(name)
    channels.push(channel as ChannelRuntime)
    return channel
  }

  const future = <T,>(body: () => Promise<T>): Promise<T> => {
    if (typeof body !== 'function') throw new ScriptError('future 需要一个 async 函数')
    return Promise.resolve().then(body)
  }

  const modelFacade = (id: string) => ({ __dwfModel: true, id: String(id) })

  // ---- holes --------------------------------------------------------------

  const hole = async (nameValue: string, second?: unknown, third?: unknown): Promise<unknown> => {
    const name = String(nameValue)
    const decl = manifest.holes.find((h) => h.name === name)
    const siteId = holeId(name)
    const body = typeof third === 'function' ? (third as () => Promise<unknown>) : typeof second === 'function' ? (second as () => Promise<unknown>) : undefined
    const prompt = typeof second === 'string' ? second : undefined

    if (body !== undefined) {
      journal.append('hole/fill', siteId, { name, filled: true })
      return await body()
    }
    if (journal.all(['hole/fill']).some((e) => e.key === siteId)) {
      throw new ScriptError(`洞「${name}」已填充，但生效脚本里没有补体；请检查草稿文件`)
    }

    const pending: PendingHole = {
      holeId: siteId,
      name,
      type: decl?.type ?? 'unknown',
      prompt: prompt ?? '',
      draftPath: input.scriptPath,
      line: decl?.line ?? 0,
      waitingSince: new Date().toISOString(),
    }
    const prev = neighborPhase(manifest, decl, -1)
    if (prev !== undefined) pending.prevPhase = prev
    const next = neighborPhase(manifest, decl, 1)
    if (next !== undefined) pending.nextPhase = next
    journal.append('hole/wait', siteId, pending)
    host.emit({ type: 'hole/wait', hole: pending })
    input.onHoleWait(pending)

    // No timeout (PRD NFR-402): only a stop or a fill-triggered restart unwinds.
    return await new Promise((_resolve, reject) => {
      const onAbort = () => reject(new HoleWait(siteId))
      if (signal.aborted) reject(new HoleWait(siteId))
      else signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  // ---- sandbox ------------------------------------------------------------

  const runFacade = Object.freeze(input.resumedFrom === undefined ? { id: input.runId } : { id: input.runId, resumedFrom: input.resumedFrom })
  const consoleFacade = Object.freeze({ log: logFacade, info: logFacade, warn: logFacade, error: logFacade, debug: logFacade })

  const sandbox: Record<string, unknown> = {
    agent: createAgent,
    model: modelFacade,
    phase: phaseFacade,
    hole,
    report: reportFacade,
    log: logFacade,
    artifact: Object.freeze(artifactFacade),
    world: Object.freeze({ run: worldRun }),
    files: Object.freeze(filesFacade),
    git: Object.freeze(gitFacade),
    channel: makeChannel,
    future,
    run: runFacade,
    args: Object.freeze({ ...input.args }),
    console: consoleFacade,
    ContextLimit,
  }

  const context = vm.createContext(sandbox, {
    name: `dwf:${input.runId}`,
    codeGeneration: { strings: false, wasm: false },
  })
  try {
    vm.runInContext(
      `Object.defineProperty(Date, 'now', { value: function now() { throw new Error('Date.now() 不可用：可重放的 run 不能包含不确定源'); } });
       Math.random = function random() { throw new Error('Math.random() 不可用：可重放的 run 不能包含不确定源'); };`,
      context,
    )
  } catch {
    // Best-effort defense in depth; the compiler already rejects both.
  }

  try {
    const main = vm.runInContext(`${input.source}\n;__dwf_main();`, context, { filename: input.scriptPath }) as Promise<unknown>
    const result = await withStallWatchdog(main, signal, channels)
    // Un-awaited content publishes still finish before the run settles.
    await Promise.all([...pendingPublishes])
    // The return value is part of the record, so a snapshot read in a later
    // process still shows what the run produced.
    if (providerStop !== undefined) return { providerStop }
    journal.append('run/settle', undefined, { status: 'completed', result: serializableResult(result) })
    return { result }
  } catch (error) {
    if (error instanceof HoleWait) return { holeWait: error.holeId }
    if (providerStop !== undefined) return { providerStop }
    if (error instanceof ProviderStopError) return { providerStop: { code: error.code, message: error.message, fix: error.fix } }
    if (signal.aborted) return { stopped: true }
    const message = error instanceof Error ? `${error.name === 'Error' ? '' : error.name + ': '}${error.message}` : String(error)
    journal.append('error', undefined, { message })
    return { error: message }
  } finally {
    for (const channel of channels) channel.dispose()
  }
}

/**
 * A script that can never settle is a failure, not something to wait out
 * (FR-359). The watchdog fires only when receivers are blocked and nothing can
 * send, so a slow model call is never mistaken for a deadlock.
 */
async function withStallWatchdog(main: Promise<unknown>, signal: AbortSignal, channels: ChannelRuntime[]): Promise<unknown> {
  const stalled = new Promise<never>((_resolve, reject) => {
    const timer = setInterval(() => {
      if (signal.aborted) return
      const waiting = channels.filter((c) => c.isBlocked()).map((c) => c.name ?? '未命名通道')
      if (waiting.length > 0) {
        clearInterval(timer)
        reject(new ScriptError(`ChannelDeadlock：已没有在飞代码能向 ${waiting.join('、')} 发送，接收者会永远等下去`))
      }
    }, 15_000)
    timer.unref?.()
    main.then(() => clearInterval(timer), () => clearInterval(timer))
  })
  return await Promise.race([main, stalled])
}

class ChannelRuntime<T = unknown> {
  readonly name?: string
  private readonly buffer: T[] = []
  private readonly waiters: Array<(value: T | undefined) => void> = []
  private closed = false

  constructor(name?: string) {
    if (name !== undefined) this.name = name
  }

  send(item: T): void {
    if (this.closed) throw new ScriptError('ChannelClosed：通道已关闭，不能再 send')
    const waiter = this.waiters.shift()
    if (waiter !== undefined) waiter(item)
    else this.buffer.push(item)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    while (this.waiters.length > 0) this.waiters.shift()?.(undefined)
  }

  isBlocked(): boolean {
    return this.waiters.length > 0 && this.buffer.length === 0
  }

  dispose(): void {
    this.closed = true
    while (this.waiters.length > 0) this.waiters.shift()?.(undefined)
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      if (this.buffer.length > 0) {
        yield this.buffer.shift() as T
        continue
      }
      if (this.closed) return
      const next = await new Promise<T | undefined>((resolve) => this.waiters.push(resolve))
      if (next === undefined) return
      yield next
    }
  }
}

function normalizePersona(value: unknown): Persona {
  if (value === undefined || value === null) return {}
  if (typeof value === 'string') return { system: value }
  if (typeof value !== 'object') throw new ScriptError('persona 必须是字符串或 { system, model, budget } 对象')
  const record = value as Record<string, unknown>
  const persona: Persona = {}
  if (typeof record.system === 'string') persona.system = record.system
  const model = record.model
  if (typeof model === 'string') persona.model = model
  else if (model !== null && typeof model === 'object' && typeof (model as { id?: unknown }).id === 'string') {
    persona.model = (model as { id: string }).id
  }
  const budget = record.budget
  if (budget !== null && typeof budget === 'object') {
    const search = (budget as { webSearch?: unknown }).webSearch
    if (typeof search === 'number') {
      if (!Number.isInteger(search) || search < 0 || search > 1024) {
        throw new ScriptError('budget.webSearch 必须是 0–1024 的整数')
      }
      persona.budget = { webSearch: search }
    }
  }
  return persona
}

/** JSON round-trip the return value so a later process can read it back. */
function serializableResult(value: unknown): unknown {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return { __unserializable: typeof value }
  }
}

export function holeId(name: string): string {
  return 'hole#' + createHash('sha1').update(name).digest('hex').slice(0, 8)
}

function neighborPhase(manifest: ScriptManifest, decl: HoleDecl | undefined, direction: -1 | 1): string | undefined {
  if (decl === undefined) return undefined
  const line = decl.line
  if (direction < 0) {
    let best: string | undefined
    for (const phase of manifest.phases) {
      if (phase.line !== undefined && phase.line < line) best = phase.name
    }
    return best
  }
  for (const phase of manifest.phases) {
    if (phase.line !== undefined && phase.line > line) return phase.name
  }
  return undefined
}
