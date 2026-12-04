/** Shared vocabulary of the engine: scripts, diagnostics, manifests and runs. */

export type RunStatus = 'running' | 'completed' | 'errored' | 'stopped' | 'superseded'

/** Why a run stopped; the four values PRD FR-360 fixes. */
export type StopReason = 'user' | 'model' | 'interrupted' | 'provider'

/** One compiler diagnostic, already normalised to `{file}:{line}:{col} {message}`. */
export interface Diagnostic {
  file: string
  line: number
  column: number
  message: string
  /** Engine rule number (9001, 9012, …) or `TS` for a TypeScript type error. */
  code: string
}

/** A phase drawn on the confirmation graph. Two markers with one name are one node. */
export interface PhaseNode {
  name: string
  /** True when at least one marker with this name sits inside a loop. */
  loop: boolean
  /** 1-based line of the first marker, used to place holes between phases. */
  line?: number
  /**
   * Literal subagent names this phase is expected to use, in first-use order.
   * Static best effort: agents created before the marker are attributed where
   * they are first asked. The panel uses it to draw the responsible agents of a
   * phase that has not started yet; runtime events still win once it runs.
   */
  agents?: string[]
  /** Optional one-line purpose authored as `phase("name", "description")`. */
  description?: string
  /**
   * True when the phase issues asks inside a fan-out (array map/forEach/...) or
   * a `Promise.all`. The confirmation plan uses it for the "并行" badge; it is
   * a static hint, not a scheduling guarantee.
   */
  parallel?: boolean
}

/** One literal `world.run` call site. Runtime expressions are not observed. */
export interface CommandSite {
  cmd: string
  /** Literal arguments in order; a runtime argument contributes no entry. */
  args: string[]
  /** True when at least one argument is a runtime expression (args is partial). */
  dynamicArgs: boolean
  line: number
  phase?: string
}

/** One artifact declaration call site, used to group artifacts by phase. */
export interface ArtifactSite {
  id: string
  kind: ArtifactDecl['kind']
  primary: boolean
  line: number
  phase?: string
}

export interface PhaseEdge {
  from: string
  to: string
}

/** A preset (chart/table/metrics/board) or content (file/markdown) artifact id. */
export interface ArtifactDecl {
  id: string
  kind: 'file' | 'markdown' | 'chart' | 'table' | 'metrics' | 'board'
  primary: boolean
}

/** A hole site as the compiler sees it; the run id form is minted at runtime. */
export interface HoleDecl {
  name: string
  type: string
  line: number
  column: number
  /** True for the already-filled form `hole<T>(name, prompt, body)`. */
  filled: boolean
  /** Phase the hole call sits in, when one is visible above it. */
  phase?: string
}

/** Everything the confirmation window shows, derived statically at submit time. */
export interface ScriptManifest {
  phases: PhaseNode[]
  edges: PhaseEdge[]
  /** Distinct `world.run` command literals, in first-appearance order. */
  commands: string[]
  /** Every literal `world.run` call site, for the plan's per-phase command chips. */
  commandSites: CommandSite[]
  artifacts: ArtifactDecl[]
  /** Every artifact declaration site, for grouping and risk attribution. */
  artifactSites: ArtifactSite[]
  holes: HoleDecl[]
  /** Literal subagent names, in first-appearance order. */
  agents: string[]
  /** Literal models declared with `model("…")`. */
  models: string[]
}

export function emptyManifest(): ScriptManifest {
  return { phases: [], edges: [], commands: [], commandSites: [], artifacts: [], artifactSites: [], holes: [], agents: [], models: [] }
}

/** A half-open interval of the journal used to replay one facet of a resumed run. */
export interface JournalEvent {
  seq: number
  at: string
  kind: JournalKind
  /** Matching key; see the runtime for how each kind builds it. */
  key?: string
  data?: unknown
  /**
   * Run id this record was imported from by AmendWorkflow. Inherited records
   * answer replay only while the revision's cache is still open (FR-326).
   */
  from?: string
}

export type JournalKind =
  | 'run/start'
  | 'run/retune'
  | 'run/settle'
  | 'phase/enter'
  | 'log'
  | 'report'
  | 'ask/result'
  | 'world/result'
  | 'files/result'
  | 'git/result'
  | 'artifact/publish'
  | 'artifact/declare'
  | 'hole/wait'
  | 'hole/fill'
  | 'question/ask'
  | 'question/answer'
  | 'error'

/** Serialised artifact description in the completion payload. */
export interface ArtifactSummary {
  /** Workspace-relative path of the stored copy (openable after the run). */
  artifactPath?: string
  id: string
  kind: ArtifactDecl['kind']
  version: number
  primary: boolean
  bytes: number
  title?: string
  description?: string
  /** Path relative to the workspace for content artifacts. */
  path?: string
}

/** One blocking question a subagent put to the run's owner (FR-362). */
export interface PendingQuestion {
  questionId: string
  runId: string
  agentName?: string
  question: string
  evidence?: string
  createdAt: string
}

/** One question a hole puts to the author. */
export interface PendingHole {
  holeId: string
  name: string
  type: string
  prompt: string
  draftPath: string
  line: number
  prevPhase?: string
  nextPhase?: string
  waitingSince: string
}

export interface PresetSummary {
  id: string
  kind: ArtifactDecl['kind']
  primary: boolean
}

export interface RunNotice {
  runId: string
  name: string
  status: RunStatus
  stopReason?: StopReason
  error?: string
  result?: unknown
  reportedItems: unknown[]
  artifacts: ArtifactSummary[]
  /** Dashboards declared by the script (report-driven projections). */
  presets: PresetSummary[]
  scriptPath: string
  resumedFrom?: string
  finishedAt: string
}

/** The object returned to the model by CreateWorkflow. */
export interface ConfirmationPayload {
  confirmationId: string
  status: 'awaiting_confirmation'
  runName: string
  /** One sentence the author supplied about what the run is for. */
  purpose?: string
  /** Where the script came from; `saved` inherits the saved workflow's description. */
  source?: 'inline' | 'path' | 'saved'
  draftPath: string
  script: string
  manifest: ScriptManifest
  maxConcurrency?: number
  subagentModel?: string
  expiresAt: string
}

/** Snapshot shape returned by GetWorkflowRun. */
export interface RunSnapshot {
  /** Present while the runtime is retrying a transient provider failure. */
  providerWaiting?: { since: number; detail?: string }
  /** Deterministic provider failure that stopped the run. */
  errorBlock?: { code: string; message: string; fix: string }
  /** Session that started the run (cross-session operations need confirmation). */
  ownerSession?: string
  runId: string
  name: string
  status: RunStatus
  stopReason?: StopReason
  scriptPath: string
  startedAt: string
  finishedAt?: string
  currentPhase?: string
  phases: PhaseNode[]
  commands: string[]
  agents: Array<{ name: string; state: 'idle' | 'busy' | 'done' }>
  logs: string[]
  reports: unknown[]
  artifacts: ArtifactSummary[]
  presets: PresetSummary[]
  pendingHoles: PendingHole[]
  pendingQuestions: PendingQuestion[]
  result?: unknown
  error?: string
  resumedFrom?: string
  cache?: { hits: number; misses: number }
}
