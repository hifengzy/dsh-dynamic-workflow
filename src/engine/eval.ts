/**
 * EvalWorkflowSnippet: the synchronous test bench (PRD 3.6 / FR-343–346).
 *
 * A snippet compiles against the reduced facade (no agent/report/artifact/
 * hole/phase), runs on the same sandbox and world-read path as a real script,
 * and persists nothing: no journal file, no run record, no background task.
 * `run.id` is a one-off `dwfeval-` placeholder.
 */

import { randomUUID } from 'node:crypto'
import { compileScript } from './compiler.js'
import type { CompileSuccess, FacadeKind } from './compiler.js'
import { Journal } from './journal.js'
import { executeScript } from './runtime.js'
import type { Diagnostic } from './types.js'

export const EVAL_RETURN_CAP = 256 * 1024
export const EVAL_TIMEOUT_DEFAULT = 60_000
export const EVAL_TIMEOUT_MAX = 600_000
export const EVAL_FACADE: FacadeKind = 'eval'

export type SnippetResult =
  | { status: 'ok'; returnValue: unknown; logs: string[]; bytes: number }
  | { status: 'diagnostics'; diagnostics: Diagnostic[] }
  | { status: 'timeout'; message: string }
  | { status: 'too_large'; bytes: number }
  | { status: 'error'; message: string; logs: string[] }

export function compileSnippet(code: string, file: string, workspace?: string) {
  return compileScript(code, { file, facade: EVAL_FACADE, ...(workspace !== undefined ? { workspace } : {}) })
}

export async function runSnippet(input: {
  code: string
  file: string
  workspace: string
  timeoutMs?: number
  args?: Record<string, unknown>
  /** A compile the caller already ran, to avoid checking the same code twice. */
  compiled?: CompileSuccess
}): Promise<SnippetResult> {
  const compiled = input.compiled ?? compileSnippet(input.code, input.file, input.workspace)
  if (!compiled.ok) return { status: 'diagnostics', diagnostics: compiled.diagnostics }

  const timeoutMs = Math.min(Math.max(Math.trunc(input.timeoutMs ?? EVAL_TIMEOUT_DEFAULT), 1), EVAL_TIMEOUT_MAX)
  const logs: string[] = []
  const journal = new Journal()
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  timer.unref?.()

  try {
    const outcome = await executeScript({
      runId: `dwfeval-${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      workspace: input.workspace,
      scriptPath: input.file,
      source: compiled.js,
      schemas: compiled.schemas,
      manifest: compiled.manifest,
      journal,
      signal: controller.signal,
      args: input.args ?? {},
      maxConcurrency: 1,
      onHoleWait: () => undefined,
      host: {
        ask: async () => {
          throw new Error('snippet 里没有 agent()：模型会话只出现在真实脚本的 ask')
        },
        publishArtifact: async () => {
          throw new Error('snippet 里没有 artifact')
        },
        emit: (event) => {
          if (event.type === 'log') logs.push(event.line)
        },
      },
    })

    if (timedOut) {
      return { status: 'timeout', message: `片段超过 ${timeoutMs}ms 上限（timeout_ms 可调，最大 ${EVAL_TIMEOUT_MAX}）` }
    }
    if (outcome.error !== undefined) return { status: 'error', message: outcome.error, logs }
    if (outcome.stopped === true) return { status: 'error', message: '片段被取消', logs }

    let serialized: string
    try {
      serialized = JSON.stringify(outcome.result ?? null) ?? 'null'
    } catch {
      return { status: 'error', message: '返回值无法序列化为 JSON（含循环引用或不可序列化值）', logs }
    }
    const bytes = Buffer.byteLength(serialized, 'utf8')
    if (bytes > EVAL_RETURN_CAP) return { status: 'too_large', bytes }
    return { status: 'ok', returnValue: outcome.result ?? null, logs, bytes }
  } finally {
    clearTimeout(timer)
  }
}
