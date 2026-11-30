/**
 * Saved workflows: named scripts with metadata, stored as legal TypeScript.
 *
 * File format (FR-339): a delimited YAML metadata block, then the script
 * verbatim. The delimiter is host-neutral (`dynamic-workflow`); the reference
 * implementation's `zcode-workflow` marker is still accepted when reading.
 *
 * Locations:
 *   project — `<workspace>/workflows/<name>.dwf.ts`, meant to be committed
 *   global  — `<home>/.dsh/workflows/<name>.dwf.ts` (DSH_WORKFLOW_HOME overrides)
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

export type SavedScope = 'project' | 'global'
export type SavedArgType = 'string' | 'number' | 'boolean' | 'json'

export interface SavedArgDecl {
  name: string
  type: SavedArgType
  description?: string
  required?: boolean
  default?: unknown
}

export interface SavedMeta {
  name: string
  description: string
  whenToUse?: string
  scope: SavedScope
  args: SavedArgDecl[]
}

export interface SavedWorkflow {
  meta: SavedMeta
  script: string
  /** Absolute path of the file. */
  path: string
  scope: SavedScope
}

const NAME_RE = /^[A-Za-z0-9._-]+$/
const PROJECT_DIR = 'workflows'
const GLOBAL_DIR = '.dsh/workflows'

export function projectWorkflowDir(workspace: string): string {
  return join(workspace, PROJECT_DIR)
}

export function globalWorkflowDir(): string {
  const override = process.env.DSH_WORKFLOW_HOME
  return override !== undefined && override !== '' ? override : join(homedir(), GLOBAL_DIR)
}

export function savedWorkflowPath(workspace: string, scope: SavedScope, name: string): string {
  return join(scope === 'project' ? projectWorkflowDir(workspace) : globalWorkflowDir(), `${name}.dwf.ts`)
}

/** Split a saved file into metadata and script; undefined when no block exists. */
export function splitMetadata(text: string): { meta: Record<string, unknown>; script: string } | undefined {
  const match = /^\s*\/\*\s*(?:dynamic-workflow|zcode-workflow)\s*\n([\s\S]*?)\n\s*\*\/\s*\n?/.exec(text)
  if (match === null) return undefined
  const yamlText = match[1]
  const script = text.slice(match[0].length)
  const parsed = parseYaml(yamlText)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('元数据块不是 YAML 映射')
  return { meta: parsed as Record<string, unknown>, script }
}

/** The script body of a saved file, with any metadata block removed. */
export function scriptBody(text: string): string {
  return splitMetadata(text)?.script ?? text
}

export function normalizeMeta(raw: Record<string, unknown>, fallbackName: string, fallbackScope: SavedScope): SavedMeta {
  const name = typeof raw.name === 'string' && raw.name !== '' ? raw.name : fallbackName
  const description = typeof raw.description === 'string' ? raw.description : ''
  const scope = raw.scope === 'global' || raw.scope === 'project' ? raw.scope : fallbackScope
  const whenToUse = typeof raw.whenToUse === 'string' ? raw.whenToUse : undefined
  const args: SavedArgDecl[] = []
  const rawArgs = raw.args
  if (Array.isArray(rawArgs)) {
    for (const entry of rawArgs) {
      if (entry === null || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      if (typeof item.name !== 'string' || !NAME_RE.test(item.name)) continue
      const type: SavedArgType = item.type === 'number' || item.type === 'boolean' || item.type === 'json' ? item.type : 'string'
      const decl: SavedArgDecl = { name: item.name, type }
      if (typeof item.description === 'string') decl.description = item.description
      if (item.required === true) decl.required = true
      if ('default' in item) decl.default = item.default
      args.push(decl)
    }
  }
  const meta: SavedMeta = { name, description, scope, args }
  if (whenToUse !== undefined) meta.whenToUse = whenToUse
  return meta
}

export function serializeSaved(meta: SavedMeta, script: string): string {
  const header = {
    name: meta.name,
    description: meta.description,
    ...(meta.whenToUse !== undefined ? { whenToUse: meta.whenToUse } : {}),
    scope: meta.scope,
    ...(meta.args.length > 0 ? { args: meta.args } : {}),
  }
  return `/* dynamic-workflow\n${stringifyYaml(header).trimEnd()}\n*/\n${script.trimEnd()}\n`
}

export async function readSaved(path: string, fallbackScope: SavedScope): Promise<SavedWorkflow | undefined> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return undefined
  }
  const split = splitMetadata(text)
  const name = path.split('/').pop()?.replace(/\.dwf\.ts$/, '') ?? 'workflow'
  const meta = normalizeMeta(split?.meta ?? {}, name, fallbackScope)
  const scope = split?.meta.scope === 'project' || split?.meta.scope === 'global' ? (split.meta.scope as SavedScope) : fallbackScope
  return { meta: { ...meta, scope }, script: split?.script ?? text, path, scope }
}

export async function listSaved(workspace: string): Promise<SavedWorkflow[]> {
  const out: SavedWorkflow[] = []
  const seen = new Set<string>()
  const scan = async (dir: string, scope: SavedScope): Promise<void> => {
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch {
      return
    }
    for (const entry of entries.sort()) {
      if (!entry.endsWith('.dwf.ts')) continue
      const saved = await readSaved(join(dir, entry), scope)
      if (saved === undefined) continue
      // Project scope shadows a global workflow of the same name.
      if (seen.has(saved.meta.name)) continue
      seen.add(saved.meta.name)
      out.push(saved)
    }
  }
  await scan(projectWorkflowDir(workspace), 'project')
  await scan(globalWorkflowDir(), 'global')
  return out.sort((a, b) => a.meta.name.localeCompare(b.meta.name))
}

export async function findSaved(workspace: string, name: string): Promise<SavedWorkflow | undefined> {
  const project = await readSaved(savedWorkflowPath(workspace, 'project', name), 'project')
  if (project !== undefined) return project
  return await readSaved(savedWorkflowPath(workspace, 'global', name), 'global')
}

export type ArgValidation =
  | { ok: true; values: Record<string, unknown> }
  | { ok: false; errors: string[] }

/** FR-342: required, type and default closure for declared args. */
export function validateArgs(meta: SavedMeta, provided: Record<string, unknown> | undefined): ArgValidation {
  const values: Record<string, unknown> = {}
  const errors: string[] = []
  const input = provided ?? {}
  for (const decl of meta.args) {
    const has = Object.prototype.hasOwnProperty.call(input, decl.name)
    const value = has ? input[decl.name] : undefined
    if (!has) {
      if (decl.default !== undefined) {
        values[decl.name] = decl.default
        continue
      }
      if (decl.required === true) errors.push(`缺少必填参数 ${decl.name}（${decl.type}）`)
      continue
    }
    if (!matchesType(decl.type, value)) {
      errors.push(`参数 ${decl.name} 应为 ${decl.type}，收到 ${describe(value)}`)
      continue
    }
    values[decl.name] = value
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, values }
}

function matchesType(type: SavedArgType, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'json':
      return value !== undefined
    default:
      return false
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

export function validName(name: string): boolean {
  return NAME_RE.test(name)
}

/** Strip a metadata block from an inline script before saving it. */
export function stripMetadata(text: string): string {
  return splitMetadata(text)?.script ?? text
}

export async function writeSaved(path: string, text: string): Promise<void> {
  await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  await writeFile(path, text, 'utf8')
}
