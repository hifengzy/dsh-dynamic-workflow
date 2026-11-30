/**
 * Model-side failure classification (FR-351/352/354).
 *
 * Transient failures are retried outside the script's view; deterministic ones
 * stop the whole run with a fix hint; a context overflow is the one model-side
 * error a script may catch (`ContextLimit`).
 */

export type ProviderClass = 'transient' | 'deterministic' | 'context' | 'other'

/** Deterministic model-side failure: the run stops and the notice carries a fix (FR-352). */
export class ProviderStopError extends Error {
  readonly providerStop = true
  readonly code: string
  readonly fix: string
  constructor(code: string, fix: string, message: string) {
    super(message)
    this.name = 'ProviderStop'
    this.code = code
    this.fix = fix
  }
}

const TRANSIENT_CODES = new Set(['RATE_LIMIT', 'SERVER', 'STREAM_CLOSED', 'TIMEOUT', 'TRANSPORT'])
const DETERMINISTIC_CODES = new Set([
  'QUOTA',
  'ACCOUNT_QUOTA',
  'INVALID_CREDENTIAL',
  'NO_CREDENTIAL_STORE',
  'NO_CREDENTIAL',
  'MODEL_UNSUPPORTED',
  'UNKNOWN_MODEL',
  'NO_ADAPTER',
  'AUTH',
])
const FIX_BY_CODE: Record<string, string> = {
  QUOTA: '额度已用尽：到服务商控制台充值或更换套餐后 resume。',
  ACCOUNT_QUOTA: '账户额度已用尽：到账单页充值后 resume。',
  INVALID_CREDENTIAL: '凭证失效：重新登录或更新 API Key 后 resume。',
  NO_CREDENTIAL_STORE: '宿主机密存储不可用：修复后 resume。',
  NO_CREDENTIAL: '缺少凭证：配置模型凭证后 resume。',
  MODEL_UNSUPPORTED: '当前套餐不包含该模型：换一个可用模型后 resume。',
  UNKNOWN_MODEL: '模型不存在：检查 provider/model 拼写后 resume。',
  NO_ADAPTER: '没有注册该 provider：配置 provider 后 resume。',
  AUTH: '认证失败：重新登录后 resume。',
}

/** Classify one model-side failure; the script never sees the result (FR-351/352). */
export function classifyProviderFailure(error: unknown): { class: ProviderClass; code: string; detail: string } {
  const candidate = error as { code?: unknown; message?: unknown; diagnostic?: unknown } | undefined
  const code = typeof candidate?.code === 'string' ? candidate.code : ''
  const detail = [candidate?.message, candidate?.diagnostic]
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .join('：')
    .slice(0, 400)
  const text = `${code} ${detail}`.toLowerCase()
  if (code === 'CONTEXT_WINDOW_EXCEEDED' || /context window|上下文(超出|超限)/.test(text)) {
    return { class: 'context', code: code || 'CONTEXT_WINDOW_EXCEEDED', detail }
  }
  if (TRANSIENT_CODES.has(code)) return { class: 'transient', code, detail }
  if (DETERMINISTIC_CODES.has(code)) return { class: 'deterministic', code, detail }
  if (/rate.?limit|overload|too many requests|429|503|502|504|econnreset|econnrefused|socket hang up|network/.test(text)) {
    return { class: 'transient', code: code || 'TRANSIENT', detail }
  }
  if (/quota|额度|余额|invalid api key|unauthori[sz]ed|401|403|not included|套餐/.test(text)) {
    return { class: 'deterministic', code: code || 'PROVIDER_DETERMINISTIC', detail }
  }
  return { class: 'other', code, detail }
}

export function providerRetryDelay(attempt: number): number {
  const override = Number(process.env.DWF_PROVIDER_RETRY_MS ?? '')
  if (Number.isFinite(override) && override >= 0) return override
  return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5))
}


/** Fix guidance attached to a deterministic stop (FR-352/360). */
export function fixForCode(code: string): string {
  return FIX_BY_CODE[code] ?? '修复服务商侧问题后 resume。'
}
