/**
 * Journal: the per-run record of everything that happened.
 *
 * One JSONL file per run, appended in order, so a crashed process loses at most
 * its last partial line. Replay is keyed rather than positional: every event
 * carries a key, and a re-executed script takes the first still-unused record
 * with a matching key. That is what makes a resumed run return recorded ask
 * results, file reads and command outcomes instead of paying for them again
 * (PRD FR-347/FR-348).
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { JournalEvent, JournalKind } from './types.js'

export class Journal {
  readonly path: string | undefined
  private readonly events: JournalEvent[] = []
  private readonly used = new Set<number>()
  private seq = 0

  /** A journal without a path is memory-only: the snippet test bench uses it. */
  constructor(path?: string) {
    this.path = path
    if (path !== undefined && existsSync(path)) {
      const lines = readFileSync(path, 'utf8').split('\n')
      for (const line of lines) {
        if (line.trim() === '') continue
        try {
          const parsed = JSON.parse(line) as JournalEvent
          if (typeof parsed.seq === 'number' && typeof parsed.kind === 'string') {
            this.events.push(parsed)
            this.seq = Math.max(this.seq, parsed.seq)
          }
        } catch {
          // A torn final line after a crash: everything before it still replays.
        }
      }
    }
    if (path !== undefined) mkdirSync(dirname(path), { recursive: true })
  }

  get size(): number {
    return this.events.length
  }

  /**
   * Start a fresh replay pass. A resumed or hole-grown run re-executes the
   * script from the top, so every recorded answer becomes available again.
   */
  resetConsumption(): void {
    this.used.clear()
  }

  append(kind: JournalKind, key?: string, data?: unknown, from?: string): JournalEvent {
    const event: JournalEvent = { seq: ++this.seq, at: new Date().toISOString(), kind }
    if (key !== undefined) event.key = key
    if (data !== undefined) event.data = data
    if (from !== undefined) event.from = from
    this.events.push(event)
    try {
      if (this.path !== undefined) appendFileSync(this.path, JSON.stringify(event) + '\n')
    } catch {
      // Losing the file write must not change the run's behavior; replay simply
      // stops at the last durable line.
    }
    return event
  }

  /**
   * Take the first unused record with this kind and key, marking it used.
   * `excludeInherited` skips records imported from a predecessor run, which is
   * how a revision's cache closes after its first live world write (FR-326).
   */
  take<T = unknown>(kind: JournalKind, key: string, options?: { excludeInherited?: boolean }): { event: JournalEvent; data: T } | undefined {
    for (const event of this.events) {
      if (event.kind !== kind || event.key !== key) continue
      if (this.used.has(event.seq)) continue
      if (options?.excludeInherited === true && event.from !== undefined) continue
      this.used.add(event.seq)
      return { event, data: event.data as T }
    }
    return undefined
  }

  /**
   * Copy replayable records from a predecessor run into this journal, tagged
   * with its id. Only cacheable interactions are imported: model answers and
   * world reads. Lifecycle, report and artifact records belong to their own run.
   */
  importFrom(source: Journal, kinds: readonly JournalKind[], fromRunId: string): number {
    let imported = 0
    for (const event of source.all([...kinds])) {
      this.append(event.kind, event.key, event.data, fromRunId)
      imported++
    }
    return imported
  }

  /** Records whose seq is above `seq`, in order; used to rebuild projections. */
  after(seq: number, kinds?: JournalKind[]): JournalEvent[] {
    return this.events.filter((e) => e.seq > seq && (kinds === undefined || kinds.includes(e.kind)))
  }

  all(kinds?: JournalKind[]): JournalEvent[] {
    return kinds === undefined ? [...this.events] : this.events.filter((e) => kinds.includes(e.kind))
  }

  has(kind: JournalKind, key?: string): boolean {
    return this.events.some((e) => e.kind === kind && (key === undefined || e.key === key))
  }

  last(kind: JournalKind): JournalEvent | undefined {
    for (let i = this.events.length - 1; i >= 0; i--) {
      if (this.events[i].kind === kind) return this.events[i]
    }
    return undefined
  }
}
