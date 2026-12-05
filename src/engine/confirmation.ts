/**
 * Confirmation card: the structured payload the user approves before a run.
 *
 * The engine already knows the script's structure statically (phases, command
 * literals, artifacts, holes). This module turns that manifest into the five
 * information layers the redesigned confirmation window presents:
 *
 *   1. task overview      — what is this run, and why
 *   2. impact & permissions — what it may change, and what it is allowed to do
 *   3. execution plan     — phases, their leaf agents/commands/artifacts, and dependencies
 *   4. execution details  — run config, command whitelist, expected artifacts, script
 *   5. actions            — cancel / request changes / approve
 *
 * The same card feeds a compact Markdown fallback (used by text-only hosts and
 * chat confirmation) and a machine marker appended to the question detail. The
 * Web client parses the marker and renders the rich dialog; a host without the
 * client half still sees a readable document.
 */

import type {
  ArtifactDecl,
  CommandSite,
  ConfirmationPayload,
  HoleDecl,
  PhaseNode,
  ScriptManifest,
} from './types.js'

export type CommandRisk = 'read' | 'local' | 'network' | 'remote'

/** Fixed action labels; the Web client answers with these exact strings. */
export const CONFIRMATION_ACTIONS = {
  approve: '批准运行',
  revise: '请求修改',
  cancel: '取消',
} as const

export type ConfirmationAction = (typeof CONFIRMATION_ACTIONS)[keyof typeof CONFIRMATION_ACTIONS]

/**
 * Machine marker carried by a question `detail`. A link reference definition
 * is Markdown syntax that renderers do not display: the generic question card
 * keeps showing only the readable fallback, while the rich composer reads the
 * raw detail and decodes the card. This replaced an HTML comment because the
 * host's Markdown renderer escapes raw HTML, which made the base64 visible.
 */
export const CONFIRMATION_LINK_LABEL = '[dwfconfirmation]:'
export const CONFIRMATION_DATA_PREFIX = 'dwf-confirmation:v1:'
/** Old HTML-comment form, still parsed for confirmations created before v0.3. */
export const LEGACY_CONFIRMATION_MARKER = '<!-- dwf-confirmation:v1:'

export interface CommandProfile {
  risk: CommandRisk
  /** User-facing effects, already de-duplicated. */
  effects: string[]
  /** A delete/reset-style command that can lose local work. */
  destructive: boolean
}

export interface CommandDetail {
  name: string
  /** Distinct literal argument lists, first appearance first. */
  samples: Array<{ args: string[]; dynamicArgs: boolean; line: number }>
  count: number
  /** Highest risk among this command's sites. */
  risk: CommandRisk
  /** True when the same command name has sites at different risk levels. */
  mixed?: boolean
  effects: string[]
}

export interface PhaseCommand extends CommandDetail {
  samples: Array<{ args: string[]; dynamicArgs: boolean; line: number; risk: CommandRisk; effects: string[] }>
}

export interface ConfirmationPhase {
  index: number
  name: string
  description?: string
  loop: boolean
  parallel: boolean
  agents: string[]
  commands: PhaseCommand[]
  artifacts: Array<ArtifactDecl & { phase?: string }>
  holes: Array<Pick<HoleDecl, 'name' | 'type' | 'filled' | 'phase'>>
  /** Names of phases that must settle before this one (incoming graph edges). */
  dependsOn: string[]
  /** True when the phase is the target of a loop back-edge. */
  loopBack?: boolean
}

export interface ImpactChip {
  label: string
  detail?: string
  tone: 'read' | 'local' | 'network' | 'remote' | 'model' | 'artifact'
}

export interface ConfirmationImpact {
  level: 'low' | 'medium' | 'high'
  summary: string
  changes: ImpactChip[]
  risks: string[]
  permissions: Array<{ label: string; detail?: string }>
}

export interface ConfirmationTask {
  name: string
  purpose?: string
  source: 'inline' | 'path' | 'saved' | 'unknown'
  draftPath: string
  confirmationId: string
  expiresAt: string
  phaseCount: number
  agentCount: number
  commandCount: number
  artifactCount: number
  holeCount: number
  modelCount: number
  scriptLines: number
}

export interface ConfirmationConfig {
  maxConcurrency: number
  subagentModel?: string
  models: string[]
  expiresAt: string
}

/** One self-contained payload the Web dialog can render without other requests. */
export interface ConfirmationCard {
  version: 1
  task: ConfirmationTask
  impact: ConfirmationImpact
  config: ConfirmationConfig
  phases: ConfirmationPhase[]
  commands: CommandDetail[]
  artifacts: Array<ArtifactDecl & { phase?: string }>
  holes: Array<Pick<HoleDecl, 'name' | 'type' | 'filled' | 'phase'>>
  script: string
  scriptLines: number
  actions: typeof CONFIRMATION_ACTIONS
}

const READ_VERBS = new Set(['status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'ls-files', 'grep', 'blame', 'describe', 'tag', 'remote'])
const GIT_LOCAL = new Map<string, string>([
  ['add', '暂存工作区修改'],
  ['commit', '创建 Git 提交'],
  ['merge', '合并分支'],
  ['tag', '创建或移动 tag'],
  ['checkout', '切换或恢复工作区'],
  ['switch', '切换分支'],
  ['restore', '恢复工作区文件'],
  ['reset', '重置 Git 索引或历史'],
  ['rebase', '重写提交历史'],
  ['stash', '暂存或恢复工作区修改'],
  ['clean', '删除未跟踪文件'],
  ['rm', '删除已跟踪文件'],
  ['mv', '移动已跟踪文件'],
  ['cherry-pick', '摘取提交'],
  ['revert', '回滚提交'],
  ['apply', '应用补丁'],
  ['am', '应用邮箱补丁'],
  ['submodule', '更新子模块'],
  ['branch', '创建、删除或移动分支'],
  ['remote', '修改远程配置'],
])
const FILE_LOCAL = new Set(['rm', 'rmdir', 'mv', 'cp', 'mkdir', 'touch', 'chmod', 'chown', 'ln', 'truncate', 'dd'])
const NETWORK = new Set(['curl', 'wget', 'http', 'https', 'ssh', 'scp', 'rsync', 'nc'])
const BUILDERS = new Set(['make', 'cmake', 'cargo', 'go', 'tsc', 'javac', 'gradle', 'mvn', 'dotnet', 'swift', 'clang', 'gcc', 'rustc'])

function uniq(values: string[]): string[] {
  const out: string[] = []
  for (const value of values) if (!out.includes(value)) out.push(value)
  return out
}

function profileGit(args: string[]): CommandProfile {
  const verb = args[0] ?? ''
  const joined = [verb, ...args.slice(1)].join(' ')
  const effects: string[] = []
  let risk: CommandRisk = 'read'
  let destructive = false
  if (verb === '') {
    risk = 'local'
    effects.push('执行 git 命令（子命令含运行时值）')
  } else if (verb === 'push') {
    risk = 'remote'
    effects.push('推送 Git 提交或 tag 到远程仓库')
    if (joined.includes('--force') || joined.includes('-f')) {
      effects.push('强制推送，可能覆盖远程历史')
      destructive = true
    }
  } else if (verb === 'fetch' || verb === 'pull' || verb === 'clone' || verb === 'ls-remote') {
    risk = 'network'
    effects.push(verb === 'clone' ? '从远程克隆仓库' : verb === 'pull' ? '拉取远程更新并合并到本地' : '访问远程仓库')
  } else if (verb === 'tag' && (args.length === 1 || args.includes('-l') || args.includes('--list'))) {
    risk = 'read'
    effects.push('读取 tag 列表')
  } else if (verb === 'branch' && !args.some((arg) => ['-d', '-D', '-m', '-M', '--delete', '--move'].includes(arg))) {
    risk = 'read'
    effects.push('读取分支列表')
  } else if (verb === 'remote' && !['add', 'remove', 'rm', 'set-url', 'rename'].includes(args[1] ?? '')) {
    risk = 'read'
    effects.push('读取远程配置')
  } else if (GIT_LOCAL.has(verb)) {
    risk = 'local'
    effects.push(GIT_LOCAL.get(verb) as string)
    if (verb === 'reset' && joined.includes('--hard')) {
      effects.push('硬重置会丢失未提交修改')
      destructive = true
    }
    if (verb === 'clean' && (joined.includes('-fd') || joined.includes('-f'))) {
      effects.push('清理未跟踪文件，删除后无法恢复')
      destructive = true
    }
  } else if (READ_VERBS.has(verb)) {
    risk = 'read'
    effects.push('读取 Git 状态或历史')
  } else {
    risk = 'local'
    effects.push('执行 git 命令（效果由子命令与参数决定）')
  }
  return { risk, effects: uniq(effects), destructive }
}

function profileNpm(cmd: string, args: string[]): CommandProfile {
  const verb = args[0] ?? ''
  const effects: string[] = []
  let risk: CommandRisk = 'local'
  if (verb === 'install' || verb === 'i' || verb === 'ci' || verb === 'add') {
    risk = 'network'
    effects.push('安装依赖（可能写入 node_modules 与锁文件）')
  } else if (verb === 'publish') {
    risk = 'remote'
    effects.push('向 npm registry 发布包')
  } else if (verb === 'unpublish' || verb === 'deprecate') {
    risk = 'remote'
    effects.push('修改 npm registry 上的包状态')
  } else if (verb === 'version') {
    risk = 'local'
    effects.push('更新 package.json 版本号')
  } else if (verb === 'test' || verb === 't' || verb === 'run' || verb === 'run-script') {
    risk = 'local'
    effects.push('运行项目脚本')
  } else if (verb === 'view' || verb === 'info' || verb === 'list' || verb === 'ls' || verb === 'outdated') {
    risk = 'read'
    effects.push('查询包或依赖信息')
  } else if (verb === 'pack') {
    risk = 'local'
    effects.push('打包项目产物')
  } else {
    effects.push(`执行 ${cmd} 命令（效果由子命令与参数决定）`)
  }
  return { risk, effects: uniq(effects), destructive: false }
}

/**
 * Classify one command literal conservatively. Unknown commands are reported
 * as local execution with an explicit "effect depends on args" note, never as
 * a certainty about what they will modify.
 */
export function profileCommand(cmd: string, args: string[] = []): CommandProfile {
  if (cmd === 'git') return profileGit(args)
  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn' || cmd === 'bun') return profileNpm(cmd, args)
  if (cmd === 'rm' || cmd === 'rmdir') return { risk: 'local', effects: ['删除文件或目录'], destructive: true }
  if (FILE_LOCAL.has(cmd)) return { risk: 'local', effects: ['修改工作区文件'], destructive: false }
  if (NETWORK.has(cmd)) return { risk: 'network', effects: ['访问网络'], destructive: false }
  if (cmd === 'gh') {
    const verbs = args.slice(0, 2)
    if (verbs.includes('merge') || verbs.includes('create') || verbs.includes('delete') || verbs.includes('close')) {
      return { risk: 'remote', effects: ['修改 GitHub 上的 PR、release 或仓库状态'], destructive: verbs.includes('delete') }
    }
    return { risk: 'network', effects: ['访问 GitHub'], destructive: false }
  }
  if (cmd === 'docker') {
    if (args[0] === 'push' || args[0] === 'rm' || args[0] === 'prune') {
      return { risk: 'remote', effects: ['修改容器或镜像状态'], destructive: args[0] !== 'push' }
    }
    return { risk: 'local', effects: ['执行容器操作'], destructive: false }
  }
  if (cmd === 'node' || cmd === 'deno' || cmd === 'python' || cmd === 'python3' || cmd === 'bash' || cmd === 'sh' || cmd === 'zsh' || cmd === 'ruby' || cmd === 'perl' || cmd === 'php') {
    return { risk: 'local', effects: ['执行脚本或程序'], destructive: false }
  }
  if (BUILDERS.has(cmd)) return { risk: 'local', effects: ['运行构建或编译检查'], destructive: false }
  if (cmd === 'echo' || cmd === 'pwd' || cmd === 'ls' || cmd === 'cat' || cmd === 'head' || cmd === 'tail' || cmd === 'wc' || cmd === 'which' || cmd === 'env' || cmd === 'date' || cmd === 'true' || cmd === 'false') {
    return { risk: 'read', effects: ['读取本地信息'], destructive: false }
  }
  return { risk: 'local', effects: [`执行 ${cmd} 命令（效果由参数决定）`], destructive: false }
}

function groupCommandSites(sites: CommandSite[]): CommandDetail[] {
  const out: CommandDetail[] = []
  for (const site of sites) {
    const found = out.find((entry) => entry.name === site.cmd)
    const profile = profileCommand(site.cmd, site.args)
    if (found === undefined) {
      out.push({
        name: site.cmd,
        samples: [{ args: site.args, dynamicArgs: site.dynamicArgs, line: site.line }],
        count: 1,
        risk: profile.risk,
        effects: profile.effects,
      })
      continue
    }
    found.count += 1
    found.effects = uniq([...found.effects, ...profile.effects])
    if (profile.risk === 'remote') found.risk = 'remote'
    else if (profile.risk === 'network' && found.risk !== 'remote') found.risk = 'network'
    else if (profile.risk === 'local' && found.risk === 'read') found.risk = 'local'
    if (!found.samples.some((sample) => sample.args.join('\u0000') === site.args.join('\u0000'))) {
      found.samples.push({ args: site.args, dynamicArgs: site.dynamicArgs, line: site.line })
    }
  }
  for (const entry of out) {
    const risks = new Set(entry.samples.map((sample) => profileCommand(entry.name, sample.args).risk))
    if (risks.size > 1) entry.mixed = true
  }
  return out
}

function phaseCommands(sites: CommandSite[], phase: string): PhaseCommand[] {
  return groupCommandSites(sites.filter((site) => site.phase === phase)).map((entry) => ({
    ...entry,
    samples: entry.samples.map((sample) => {
      const profile = profileCommand(entry.name, sample.args)
      return { ...sample, risk: profile.risk, effects: profile.effects }
    }),
  }))
}

function artifactOf(site: { id: string; kind: ArtifactDecl['kind']; primary: boolean }, phase?: string): ArtifactDecl & { phase?: string } {
  return { id: site.id, kind: site.kind, primary: site.primary, ...(phase !== undefined ? { phase } : {}) }
}

function impactOf(card: Omit<ConfirmationCard, 'impact'>): ConfirmationImpact {
  const commands = card.commands
  const risks = new Set<string>()
  const changes: ImpactChip[] = []
  const sites = card.phases.flatMap((phase) => phase.commands.flatMap((command) => command.samples))
  const remote = sites.some((site) => site.risk === 'remote')
  const network = sites.some((site) => site.risk === 'network')
  const localMutation = sites.some((site) => site.risk === 'local' && site.effects.some((effect) => !/读取|查询/.test(effect)))
  const destructive = commands.some((command) => command.samples.some((sample) => profileCommand(command.name, sample.args).destructive)) ||
    sites.some((site) => site.effects.some((effect) => /丢失|无法恢复|强制/.test(effect)))
  const dynamicArgs = commands.some((command) => command.samples.some((sample) => sample.dynamicArgs)) ||
    sites.some((site) => site.dynamicArgs)

  const riskRank: Record<CommandRisk, number> = { read: 0, local: 1, network: 2, remote: 3 }
  const effectTones = new Map<string, CommandRisk>()
  for (const site of sites) {
    for (const effect of site.effects) {
      if (effect === '读取 Git 状态或历史' || effect === '查询包或依赖信息' || effect === '读取本地信息' || effect === '访问远程仓库' || effect === '访问 GitHub' || effect === '读取 tag 列表' || effect === '读取分支列表' || effect === '读取远程配置') continue
      const current = effectTones.get(effect)
      if (current === undefined || riskRank[site.risk] > riskRank[current]) effectTones.set(effect, site.risk)
    }
  }
  // Specific mutations first; generic "runs a script" effects last. The
  // client's banner can then show the consequential chips without hiding them
  // behind a long tail of execution boilerplate.
  const effectWeight = (label: string, tone: CommandRisk): number => {
    if (tone === 'remote') return 100
    if (/(创建|合并|推送|发布|删除|更新|安装|暂存|重置|强制|tag|提交)/.test(label)) return 80
    if (/(执行脚本|运行项目脚本|类本地命令|执行 .* 命令)/.test(label)) return 20
    return 50
  }
  const orderedEffects = [...effectTones.entries()].sort((a, b) => effectWeight(b[0], b[1]) - effectWeight(a[0], a[1]))
  for (const [label, tone] of orderedEffects) changes.push({ label, tone })
  if (commands.length > 0) {
    changes.push({
      label: `执行 ${card.commands.length} 类本地命令`,
      detail: card.commands.map((command) => command.name).join('、'),
      tone: 'local',
    })
  }
  if (card.task.agentCount > 0) changes.push({ label: `可启动 ${card.task.agentCount} 个子代理`, tone: 'model' })
  if (card.task.artifactCount > 0) changes.push({ label: `可发布 ${card.task.artifactCount} 个运行产物`, tone: 'artifact' })
  if (card.task.holeCount > 0) changes.push({ label: `${card.task.holeCount} 个洞会在运行中等待补写`, tone: 'model' })

  let summary: string
  if (remote) summary = localMutation ? '本次运行将修改本地与远程状态' : '本次运行将修改远程仓库或服务状态'
  else if (localMutation) summary = '本次运行将执行本地命令并可能修改工作区'
  else if (network) summary = '本次运行将访问网络并执行本地命令'
  else if (commands.length > 0) summary = '本次运行将执行本地命令并汇总结果'
  else if (card.task.agentCount > 0) summary = '本次运行将启动子代理会话并汇总结果'
  else summary = '本次运行以脚本逻辑为主'

  if (remote) risks.add('推送、发布或合并到共享分支等操作一旦成功，通常无法自动回滚；请确认目标分支、tag 或包名。')
  if (localMutation) risks.add('命令可能修改工作区；批准前请确认没有未提交的重要修改。')
  if (destructive) risks.add('脚本包含删除、强制推送或重置类命令，可能丢失本地或远程内容。')
  if (network) risks.add('命令可能在运行时访问网络；实际请求由命令参数与当时环境决定。')
  if (card.task.agentCount > 0) risks.add(`每个子代理都会产生模型调用费用；并发上限 ${card.config.maxConcurrency}。`)
  if (dynamicArgs) risks.add('部分命令参数含运行时值；你在批准的是命令名白名单，具体参数要到运行时才确定。')
  if (card.task.artifactCount > 0) risks.add('运行产物写入 .dsh-workflows，不进入版本库；需要保留的内容请另行另存。')
  risks.add('脚本由模型生成；请按需展开阶段与脚本全文，发现歧义时先请求修改。')

  const permissions: Array<{ label: string; detail?: string }> = [
    { label: '后台运行', detail: '批准后立即在后台启动；完成会自动通知，运行中不再询问。' },
  ]
  if (commands.length > 0) {
    permissions.push({
      label: `执行 ${commands.map((command) => command.name).join('、')}`,
      detail: '以当前用户权限运行；命令名来自编译期字面量，路径与旗标在 args 数组中。',
    })
  }
  if (card.task.agentCount > 0) {
    permissions.push({
      label: `启动至多 ${card.task.agentCount} 个子代理`,
      detail: `最多 ${card.config.maxConcurrency} 个并发；模型${card.config.subagentModel !== undefined ? `：${card.config.subagentModel}` : '继承会话模型'}。`,
    })
  }
  if (/\bfiles\s*\./.test(card.script) || /\bgit\s*\./.test(card.script)) {
    permissions.push({ label: '读取工作区与 Git 历史', detail: '只读视图；结果进入 journal，重放时复用。' })
  }
  if (card.task.artifactCount > 0) {
    permissions.push({ label: '写入运行产物', detail: '只写 .dsh-workflows/runs/<runId>/artifacts，不改项目文件。' })
  }
  if (remote || network) permissions.push({ label: '访问网络或远程服务', detail: '由上述命令自行发起；引擎不额外提供网络通道。' })

  const level: ConfirmationImpact['level'] = remote || destructive ? 'high' : commands.length > 0 || card.task.agentCount > 0 ? 'medium' : 'low'
  return { level, summary, changes, risks: [...risks], permissions }
}

/** Build the structured card from a pending confirmation payload. */
export function buildConfirmationCard(payload: ConfirmationPayload): ConfirmationCard {
  const manifest = payload.manifest
  const phaseNames = new Set(manifest.phases.map((phase) => phase.name))
  const dependencies = new Map<string, string[]>()
  for (const phase of manifest.phases) dependencies.set(phase.name, [])
  for (const edge of manifest.edges) {
    if (edge.from === edge.to || !phaseNames.has(edge.to) || !phaseNames.has(edge.from)) continue
    const list = dependencies.get(edge.to) ?? []
    if (!list.includes(edge.from)) list.push(edge.from)
    dependencies.set(edge.to, list)
  }

  const phases: ConfirmationPhase[] = manifest.phases.map((phase: PhaseNode, index: number) => {
    const holes = manifest.holes
      .filter((hole) => hole.phase === phase.name)
      .map((hole) => ({ name: hole.name, type: hole.type, filled: hole.filled, ...(hole.phase !== undefined ? { phase: hole.phase } : {}) }))
    const artifacts = manifest.artifactSites
      .filter((site) => site.phase === phase.name)
      .map((site) => artifactOf(site, site.phase))
    const commands = phaseCommands(manifest.commandSites, phase.name)
    const incoming = dependencies.get(phase.name) ?? []
    return {
      index: index + 1,
      name: phase.name,
      ...(phase.description !== undefined ? { description: phase.description } : {}),
      loop: phase.loop,
      parallel: phase.parallel === true,
      agents: phase.agents ?? [],
      commands,
      artifacts,
      holes,
      dependsOn: incoming,
      ...(phase.loop ? { loopBack: true } : {}),
    }
  })

  const seenArtifacts = new Set<string>()
  const artifacts: Array<ArtifactDecl & { phase?: string }> = []
  for (const site of manifest.artifactSites) {
    const artifact = artifactOf(site, site.phase)
    const key = `${artifact.id}\u0000${artifact.kind}`
    if (seenArtifacts.has(key)) continue
    seenArtifacts.add(key)
    artifacts.push(artifact)
  }

  const holes = manifest.holes.map((hole) => ({
    name: hole.name,
    type: hole.type,
    filled: hole.filled,
    ...(hole.phase !== undefined ? { phase: hole.phase } : {}),
  }))

  const task: ConfirmationTask = {
    name: payload.runName,
    ...(payload.purpose !== undefined && payload.purpose.trim() !== '' ? { purpose: payload.purpose.trim() } : {}),
    source: payload.source ?? 'unknown',
    draftPath: payload.draftPath,
    confirmationId: payload.confirmationId,
    expiresAt: payload.expiresAt,
    phaseCount: manifest.phases.length,
    agentCount: manifest.agents.length,
    commandCount: manifest.commands.length,
    artifactCount: manifest.artifacts.length,
    holeCount: manifest.holes.length,
    modelCount: manifest.models.length,
    scriptLines: payload.script.split('\n').length,
  }

  const config: ConfirmationConfig = {
    maxConcurrency: payload.maxConcurrency ?? 5,
    ...(payload.subagentModel !== undefined && payload.subagentModel !== '' ? { subagentModel: payload.subagentModel } : {}),
    models: [...manifest.models],
    expiresAt: payload.expiresAt,
  }

  const base = {
    version: 1 as const,
    task,
    config,
    phases,
    commands: groupCommandSites(manifest.commandSites),
    artifacts,
    holes,
    script: payload.script,
    scriptLines: payload.script.split('\n').length,
    actions: CONFIRMATION_ACTIONS,
  }
  return { ...base, impact: impactOf(base) }
}

function commandLine(name: string, samples: Array<{ args: string[]; dynamicArgs: boolean }>): string {
  const first = samples[0]
  if (first === undefined) return name
  const rendered = [name, ...first.args].join(' ')
  return first.dynamicArgs ? `${rendered} …` : rendered
}

/** Render the compact Markdown fallback the generic question card shows. */
export function confirmationMarkdown(card: ConfirmationCard, scriptCap = 12_000): string {
  const lines: string[] = []
  lines.push('## 任务概览')
  lines.push(`- 名称：${card.task.name}`)
  lines.push(`- 目的：${card.task.purpose ?? '未提供（查看下方阶段与脚本判断）'}`)
  lines.push(`- 来源：${card.task.source === 'saved' ? '已保存工作流' : card.task.source === 'path' ? '脚本文件' : card.task.source === 'inline' ? '内联脚本' : '未知'}`)
  lines.push(`- 草稿：${card.task.draftPath}`)
  lines.push(`- 规模：${card.task.phaseCount} 个阶段 · ${card.task.agentCount} 个子代理 · ${card.task.commandCount} 条命令 · ${card.task.artifactCount} 个产物 · ${card.task.holeCount} 个洞`)
  lines.push('')
  lines.push('## 执行影响与权限')
  lines.push(`- 影响：${card.impact.summary}`)
  if (card.impact.changes.length > 0) lines.push(`- 变更：${card.impact.changes.map((chip) => chip.label).join('；')}`)
  for (const risk of card.impact.risks) lines.push(`- 风险：${risk}`)
  for (const permission of card.impact.permissions) lines.push(`- 权限：${permission.label}${permission.detail !== undefined ? `（${permission.detail}）` : ''}`)
  lines.push('')
  lines.push('## 执行计划')
  if (card.phases.length === 0) {
    lines.push('（脚本没有 phase 标记；按脚本顺序执行）')
  } else {
    for (const phase of card.phases) {
      const tags = [phase.loop ? '循环' : '', phase.parallel ? '并行' : ''].filter((tag) => tag !== '').join('、')
      lines.push(`${phase.index}. **${phase.name}**${tags !== '' ? `（${tags}）` : ''}`)
      if (phase.description !== undefined) lines.push(`   - 说明：${phase.description}`)
      if (phase.agents.length > 0) lines.push(`   - 子代理：${phase.agents.join('、')}`)
      if (phase.commands.length > 0) lines.push(`   - 命令：${phase.commands.map((command) => command.name).join('、')}`)
      if (phase.artifacts.length > 0) lines.push(`   - 产物：${phase.artifacts.map((artifact) => `${artifact.id}（${artifact.kind}${artifact.primary ? '，primary' : ''}）`).join('、')}`)
      if (phase.dependsOn.length > 0) lines.push(`   - 前置阶段：${phase.dependsOn.join('、')}`)
      else lines.push('   - 前置阶段：无数据流依赖（执行顺序由脚本控制）')
    }
  }
  lines.push('')
  lines.push('## 执行详情')
  lines.push(`- 并发上限：${card.config.maxConcurrency}`)
  lines.push(`- 子代理模型：${card.config.subagentModel ?? '继承会话模型'}`)
  if (card.config.models.length > 0) lines.push(`- 声明模型：${card.config.models.join('、')}`)
  lines.push(`- 命令白名单：${card.commands.length > 0 ? card.commands.map((command) => command.name).join('、') : '（无 world.run）'}`)
  if (card.artifacts.length > 0) lines.push(`- 预期产物：${card.artifacts.map((artifact) => `${artifact.id}（${artifact.kind}${artifact.primary ? '，primary' : ''}${artifact.phase !== undefined ? `，${artifact.phase}` : ''}）`).join('、')}`)
  if (card.holes.length > 0) lines.push(`- 待补洞：${card.holes.map((hole) => `${hole.name}:${hole.type}${hole.filled ? '（已填）' : ''}`).join('、')}`)
  lines.push(`- 确认有效期：${card.task.expiresAt}`)
  lines.push('')
  lines.push('## 脚本')
  const script = card.script.length > scriptCap ? `${card.script.slice(0, scriptCap)}\n…（脚本较长，全文见草稿 ${card.task.draftPath}）` : card.script
  // A generated script may itself contain a run of backticks (template literals
  // or embedded Markdown); use a fence longer than any run so it cannot close.
  const longestRun = (card.script.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longestRun + 1))
  lines.push(`${fence}ts`)
  lines.push(script)
  lines.push(fence)
  return lines.join('\n')
}

/** Decode one base64 payload into a card, rejecting a malformed marker. */
function decodeConfirmationCard(encoded: string): ConfirmationCard | undefined {
  try {
    const json = Buffer.from(encoded, 'base64').toString('utf8')
    const parsed = JSON.parse(json) as ConfirmationCard
    return parsed !== null && typeof parsed === 'object' && parsed.version === 1 ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Full question detail: the readable fallback plus a hidden machine marker.
 * The link reference definition is not rendered by Markdown, so a host without
 * the rich composer shows only the readable document; the composer parses the
 * raw detail for the structured card.
 */
export function confirmationDetail(card: ConfirmationCard, scriptCap = 12_000): string {
  const encoded = Buffer.from(JSON.stringify(card), 'utf8').toString('base64')
  return `${confirmationMarkdown(card, scriptCap)}\n\n${CONFIRMATION_LINK_LABEL} ${CONFIRMATION_DATA_PREFIX}${encoded}\n`
}

/** Extract the structured card from a question detail (used by tests and hosts). */
export function parseConfirmationDetail(detail: string): ConfirmationCard | undefined {
  // Current form: a link reference definition, invisible in rendered Markdown.
  const link = /(?:^|\n)\[dwfconfirmation\]:\s*dwf-confirmation:v1:([A-Za-z0-9+/=]+)\s*(?:\n|$)/.exec(detail)
  if (link !== null) return decodeConfirmationCard(link[1])
  // Legacy form: an HTML comment, visible in some renderers.
  const start = detail.lastIndexOf(LEGACY_CONFIRMATION_MARKER)
  if (start < 0) return undefined
  const from = start + LEGACY_CONFIRMATION_MARKER.length
  const end = detail.indexOf(' -->', from)
  if (end < 0) return undefined
  return decodeConfirmationCard(detail.slice(from, end))
}
