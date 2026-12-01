/**
 * Disk layout for runs, drafts and artifacts.
 *
 * `<workspace>/.dsh-workflows/` is machine-owned and ignores itself, so drafts
 * never pollute the user's repository (PRD NFR-504). The journal is the source
 * of truth for a run's content; `state.json` only carries the lifecycle facts a
 * snapshot needs before the journal is read.
 */

import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ArtifactSummary, JournalEvent, PhaseNode, PendingHole, RunSnapshot, RunStatus, ScriptManifest, StopReason } from './types.js'
import { Journal } from './journal.js'
import { resolveInside } from './world.js'

export const ROOT_DIR = '.dsh-workflows'
export const ARTIFACT_FILE_CAP = 20 * 1024 * 1024
/** Versions kept per artifact id; the next publish is refused (D23, OQ-3). */
export const ARTIFACT_VERSION_CAP = 16
export const ARTIFACT_MARKDOWN_CAP = 256 * 1024

export interface RunStateFile {
  runId: string
  name: string
  status: RunStatus
  stopReason?: StopReason
  error?: string
  scriptPath: string
  startedAt: string
  finishedAt?: string
  resumedFrom?: string
  maxConcurrency: number
  subagentModel?: string
  /** Session that started the run; cross-session operations need confirmation (FR-329). */
  ownerSession?: string
  args: Record<string, unknown>
  /** Effective TypeScript script (the draft's content). */
  scriptText: string
  /** Emitted JavaScript actually run by the sandbox. */
  compiledJs: string
  schemas: Record<string, unknown>
  manifest: ScriptManifest
}

export function runRoot(workspace: string): string {
  return join(workspace, ROOT_DIR)
}

export async function ensureRoot(workspace: string): Promise<string> {
  const root = runRoot(workspace)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, '.gitignore'), '*\n', { flag: 'w' }).catch(() => undefined)
  return root
}

export function newRunId(): string {
  return `dwfrun-${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

export function newConfirmationId(): string {
  return `dwfcfm-${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

export function slugify(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\s/\\:*?"<>|]+/g, '-')
    .replace(/[^A-Za-z0-9\u4e00-\u9fa5._-]+/g, '')
    .slice(0, 40)
  return cleaned === '' ? 'workflow' : cleaned
}

/** Write an inline submission to the draft directory and return its workspace path. */
export async function writeDraft(workspace: string, name: string, source: string): Promise<string> {
  const draftDir = join(await ensureRoot(workspace), 'drafts')
  await mkdir(draftDir, { recursive: true })
  const hash = createHash('sha1').update(source).digest('hex').slice(0, 8)
  const file = join(draftDir, `${slugify(name)}-${hash}.dwf.ts`)
  await writeFile(file, source, 'utf8')
  return `${ROOT_DIR}/drafts/${basename(file)}`
}

export function absoluteFromWorkspace(workspace: string, path: string): string {
  return resolveInside(workspace, path)
}

export class RunFiles {
  readonly dir: string
  constructor(workspace: string, readonly runId: string) {
    this.dir = join(runRoot(workspace), 'runs', runId)
  }

  async ensure(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
  }

  journal(): Journal {
    return new Journal(join(this.dir, 'journal.jsonl'))
  }

  statePath(): string {
    return join(this.dir, 'state.json')
  }

  async readState(): Promise<RunStateFile | undefined> {
    try {
      return JSON.parse(await readFile(this.statePath(), 'utf8')) as RunStateFile
    } catch {
      return undefined
    }
  }

  async writeState(state: RunStateFile): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    await writeFile(this.statePath(), JSON.stringify(state, null, 2), 'utf8')
  }

  async writeEffectiveScript(source: string): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    await writeFile(join(this.dir, 'script.dwf.ts'), source, 'utf8')
  }

  async publishFile(workspace: string, id: string, version: number, workspacePath: string): Promise<{ bytes: number; path: string; artifactPath: string }> {
    if (version > ARTIFACT_VERSION_CAP) throw new Error(`artifact「${id}」已有 ${ARTIFACT_VERSION_CAP} 个版本；同一 id 最多 16 版，换一个 id 或复用最新版`)
    const source = resolveInside(workspace, workspacePath)
    const info = await stat(source)
    if (!info.isFile()) throw new Error(`artifact 源不是文件：${workspacePath}`)
    if (info.size > ARTIFACT_FILE_CAP) throw new Error(`artifact 文件超过 20 MiB 上限：${workspacePath}`)
    const versionDir = join(this.dir, 'artifacts', id, `v${version}`)
    await mkdir(versionDir, { recursive: true })
    const target = join(versionDir, basename(source))
    await copyFile(source, target)
    return { bytes: info.size, path: workspacePath, artifactPath: `${ROOT_DIR}/runs/${this.runId}/artifacts/${id}/v${version}/${basename(source)}` }
  }

  async publishMarkdown(id: string, version: number, content: string): Promise<{ bytes: number; path: string; artifactPath: string }> {
    if (version > ARTIFACT_VERSION_CAP) throw new Error(`artifact「${id}」已有 ${ARTIFACT_VERSION_CAP} 个版本；同一 id 最多 16 版，换一个 id 或复用最新版`)
    const bytes = Buffer.byteLength(content, 'utf8')
    if (bytes > ARTIFACT_MARKDOWN_CAP) throw new Error(`markdown 超过 256 KB 上限（${bytes} 字节）`)
    const versionDir = join(this.dir, 'artifacts', id, `v${version}`)
    await mkdir(versionDir, { recursive: true })
    const target = join(versionDir, 'content.md')
    await writeFile(target, content, 'utf8')
    const artifactPath = `${ROOT_DIR}/runs/${this.runId}/artifacts/${id}/v${version}/content.md`
    return { bytes, path: artifactPath, artifactPath }
  }
}

/** Rebuild the observable projection of a run from its journal + state file. */
export async function snapshotFromDisk(workspace: string, runId: string): Promise<RunSnapshot | undefined> {
  const files = new RunFiles(workspace, runId)
  const state = await files.readState()
  if (state === undefined) return undefined
  const journal = files.journal()
  const events = journal.all()
  return snapshotOf(state, events)
}

export function snapshotOf(state: RunStateFile, events: JournalEvent[]): RunSnapshot {
  const logs: string[] = []
  const reports: unknown[] = []
  const artifacts: ArtifactSummary[] = []
  const presets: Array<{ id: string; kind: ArtifactSummary['kind']; primary: boolean }> = []
  const pendingHoles: PendingHole[] = []
  let currentPhase: string | undefined
  let result: unknown
  let error = state.error
  const agents = new Map<string, 'idle' | 'busy' | 'done'>()

  for (const event of events) {
    const data = event.data as Record<string, unknown> | undefined
    switch (event.kind) {
      case 'log':
        if (typeof data?.line === 'string') logs.push(data.line)
        break
      case 'report':
        if (data !== undefined) reports.push(data.item)
        break
      case 'phase/enter':
        if (typeof data?.name === 'string') {
          currentPhase = data.name
          for (const [name, agentState] of agents) if (agentState === 'busy') agents.set(name, 'idle')
        }
        break
      case 'artifact/publish': {
        const summary = data as unknown as ArtifactSummary
        if (summary !== undefined && typeof summary.id === 'string') {
          const existing = artifacts.findIndex((a) => a.id === summary.id)
          if (existing >= 0) artifacts[existing] = summary
          else artifacts.push(summary)
        }
        break
      }
      case 'artifact/declare': {
        const declared = data as { id?: string; kind?: ArtifactSummary['kind'] } | undefined
        if (declared?.id !== undefined && declared.kind !== undefined && !presets.some((p) => p.id === declared.id)) {
          presets.push({ id: declared.id, kind: declared.kind, primary: false })
        }
        break
      }
      case 'hole/wait':
        if (data !== undefined && typeof data.holeId === 'string') {
          if (!pendingHoles.some((h) => h.holeId === data.holeId)) pendingHoles.push(data as unknown as PendingHole)
        }
        break
      case 'hole/fill':
        if (typeof event.key === 'string') {
          const index = pendingHoles.findIndex((h) => h.holeId === event.key)
          if (index >= 0) pendingHoles.splice(index, 1)
        }
        break
      case 'run/settle':
        if (typeof data?.result !== 'undefined') result = data.result
        if (typeof data?.error === 'string') error = data.error
        break
      case 'error':
        if (typeof data?.message === 'string') error = data.message
        break
      default:
        break
    }
  }

  const snapshot: RunSnapshot = {
    runId: state.runId,
    name: state.name,
    status: state.status,
    scriptPath: state.scriptPath,
    startedAt: state.startedAt,
    phases: state.manifest.phases as PhaseNode[],
    commands: state.manifest.commands,
    agents: [...agents.entries()].map(([name, agentState]) => ({ name, state: agentState })),
    logs: logs.slice(-200),
    reports,
    artifacts,
    presets,
    pendingHoles,
    pendingQuestions: [],
  }
  if (state.stopReason !== undefined) snapshot.stopReason = state.stopReason
  if (state.finishedAt !== undefined) snapshot.finishedAt = state.finishedAt
  if (currentPhase !== undefined) snapshot.currentPhase = currentPhase
  if (state.resumedFrom !== undefined) snapshot.resumedFrom = state.resumedFrom
  if (typeof result !== 'undefined') snapshot.result = result
  if (error !== undefined) snapshot.error = error
  return snapshot
}

export async function listRunIds(workspace: string): Promise<string[]> {
  try {
    const entries = await readdir(join(runRoot(workspace), 'runs'), { withFileTypes: true })
    return entries.filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}
