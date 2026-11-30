/**
 * Which ask a workflow subagent is currently serving.
 *
 * A subagent gets one fresh child agent per ask (see harness.ts), so the child
 * id is enough to answer "which run, which subagent, which escalation budget".
 * The escalation tool looks the caller up here; anything not in the registry is
 * not a workflow ask and may not escalate.
 */

export interface AskBinding {
  runId: string
  agentName?: string
  /** The run's abort signal; a stopped run cancels its open questions. */
  signal: AbortSignal
  /** Escalations used by this ask; the fourth call returns an ordinary result. */
  questions: number
}

export class AskRegistry {
  private readonly byChild = new Map<string, AskBinding>()

  bind(childId: string, binding: AskBinding): () => void {
    this.byChild.set(childId, binding)
    return () => {
      if (this.byChild.get(childId) === binding) this.byChild.delete(childId)
    }
  }

  get(agentId: string | undefined): AskBinding | undefined {
    return agentId === undefined ? undefined : this.byChild.get(agentId)
  }

  size(): number {
    return this.byChild.size
  }
}
