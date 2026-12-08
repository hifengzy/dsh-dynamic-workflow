import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { confirmationDetail } from '../dist/engine/confirmation.js'

/**
 * Load the client half the way the Web module loader does, with a minimal React
 * stand-in, and check the two contributions it promises.
 */
function loadClient(timers = { setTimeout, clearTimeout }, options = {}) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let contribution
  const window = {
    __ModuleLoader__: {
      load({ id, factory }) {
        contribution = { id, module: factory(requireStub) }
      },
    },
  }
  const requireStub = (name) => {
    if (name === 'react') {
      return {
        createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
        Fragment: 'Fragment',
        useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => undefined],
        useEffect: () => undefined,
      }
    }
    if (name === 'react-dom') return { createPortal: (node) => node }
    if (name === '@deepseek-ai/dsh-client-ui-primitives') {
      if (options.primitives !== undefined) return options.primitives
      throw new Error('primitives not provided')
    }
    throw new Error(`unexpected require: ${name}`)
  }
  runInNewContext(source, { window, console, AbortController, AbortSignal, ...timers })
  assert.ok(contribution !== undefined, 'client module must register through __ModuleLoader__')
  return contribution
}

/**
 * Walk the stub element tree and return the composer pill trigger (the dock
 * entry now starts with its component-local stylesheet, so the button is a
 * descendant rather than the root).
 */
function findPill(node) {
  if (node === null || typeof node !== 'object') return undefined
  if (node.type === 'button' && node.props && String(node.props.className || '').includes('dsh-dw-pill')) return node
  for (const child of node.children || []) {
    const found = findPill(child)
    if (found !== undefined) return found
  }
  return undefined
}

/** Render stub function components so a test sees the final host elements. */
function renderStub(node) {
  if (Array.isArray(node)) return node.map(renderStub)
  if (node === null || typeof node !== 'object') return node
  if (typeof node.type === 'function') return renderStub(node.type({ ...node.props, children: node.children }))
  return { ...node, children: (node.children || []).map(renderStub) }
}

/** Every rendered stub element, flattened depth-first. */
function renderedNodes(node, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) renderedNodes(child, out)
    return out
  }
  if (node === null || typeof node !== 'object') return out
  out.push(node)
  for (const child of node.children || []) renderedNodes(child, out)
  return out
}

function fakeContext({ withJobs = false, withCommandEntry = false, withConfigForms = true, catalog = [], catalogList, promptFailure } = {}) {
  const registrations = []
  const injected = []
  const configRequests = []
  const configFormsState = {
    status: 'ready',
    value: {
      commandName: 'workflow',
      menuEntry: 'auto',
      confirmation: 'dialog',
      maxConcurrency: 5,
      subagentModel: '',
      notifyOnSettle: true,
      authoringGate: true,
    },
    base: {},
    user: {},
    revision: 7,
    writable: true,
  }
  const configListeners = new Set()
  const configForm = {
    getSnapshot: () => ({ ...configFormsState }),
    subscribe: (listener) => {
      configListeners.add(listener)
      return () => configListeners.delete(listener)
    },
    async mutate(ops, revision) {
      configRequests.push({ ops, revision })
      if (revision !== configFormsState.revision) return false
      for (const op of ops) {
        const key = op.path[0]
        if (op.op === 'set') {
          configFormsState.value[key] = op.value
          configFormsState.user[key] = op.value
        } else {
          delete configFormsState.user[key]
          if (Object.hasOwn(configFormsState.base, key)) {
            configFormsState.value[key] = configFormsState.base[key]
          } else {
            delete configFormsState.value[key]
          }
        }
      }
      configFormsState.revision += 1
      for (const listener of configListeners) listener()
      return true
    },
  }
  const configForms = {
    get(name) {
      configRequests.push({ name })
      return configForm
    },
    whileServed(namespaces, register) {
      const served = new Set(namespaces.filter((name) => name === 'dynamic-workflow'))
      return served.size === 0 ? () => undefined : register(served)
    },
  }
  const tabTypes = []
  const openedTabs = []
  const commandContributions = []
  const commandSources = []
  const prompts = []
  const drafts = []
  const notices = []
  const commandChangeListeners = new Set()
  const jobs = withJobs
    ? {
        state: { getSnapshot: () => ({ rows: {}, observed: {} }), subscribe: () => () => undefined },
        watchRows: () => () => undefined,
        observe: () => () => undefined,
      }
    : undefined
  const sidebarRightTabs = {
    register(definition) {
      tabTypes.push(definition)
      return () => undefined
    },
  }
  const sidebarRight = {
    openTab(kind, options) {
      openedTabs.push({ kind, options })
      return true
    },
  }
  const sessionFace = {
    getSnapshot: () => ({ openState: 'open' }),
    subscribe: () => () => undefined,
    async prompt(content, mode) {
      if (promptFailure !== undefined) return promptFailure
      prompts.push({ content, mode })
      return { ok: true, value: { accepted: true } }
    },
  }
  const inputFacade = {
    setDraft(text) {
      drafts.push(text)
    },
    focus() {},
    notify(level, text) {
      notices.push({ level, text })
    },
    state: { getSnapshot: () => ({ phase: 'plain', attachmentIds: [] }) },
  }
  const conversation = { input: { for: () => inputFacade } }
  const scope = { get: (name) => (name === 'conversation' ? conversation : undefined) }
  const sessions = {
    list: {
      getSnapshot: () => ({ ids: ['session-1'], byId: { 'session-1': { id: 'session-1', origin: undefined } } }),
      subscribe: () => () => undefined,
    },
    binding: (id) => (id === 'session-1' ? { sessionId: 'session-1', session: sessionFace } : undefined),
    scope: (id) => (id === 'session-1' ? scope : undefined),
  }
  const remote = {
    $on(event, listener) {
      if (event !== 'commands/change') return () => undefined
      commandChangeListeners.add(listener)
      return () => commandChangeListeners.delete(listener)
    },
  }
  const commandUi = {
    register(contribution) {
      commandContributions.push(contribution)
      return () => {
        const index = commandContributions.indexOf(contribution)
        if (index !== -1) commandContributions.splice(index, 1)
      }
    },
  }
  const inputTriggers = {
    registerSource(source) {
      commandSources.push(source)
      return () => {
        const index = commandSources.indexOf(source)
        if (index !== -1) commandSources.splice(index, 1)
      }
    },
  }
  const services = {
    ...(withJobs ? { jobs } : {}),
    ...(withConfigForms ? { configForms } : {}),
    sidebarRight,
    sidebarRightTabs,
    ...(withCommandEntry ? {
      commandUi,
      inputTriggers,
      sessions,
      remote,
      'remote.commands': { list: catalogList ?? (async () => ({ ok: true, value: catalog })) },
    } : {}),
  }
  const ctx = {
    get: (name) => services[name],
    inject(deps, callback) {
      const inner = {}
      for (const dep of deps) if (services[dep] !== undefined) inner[dep] = services[dep]
      if (Object.keys(inner).length > 0) callback(inner)
      return { dispose: () => undefined }
    },
    effect(callback) {
      const dispose = callback()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    slots: {
      inject(ownerName, install) {
        injected.push(ownerName)
        install()
      },
      register(spec, component) {
        registrations.push({ spec, component })
        return () => undefined
      },
    },
  }
  return {
    ctx,
    registrations,
    injected,
    configForm,
    configFormsState,
    configRequests,
    tabTypes,
    openedTabs,
    commandContributions,
    commandSources,
    prompts,
    drafts,
    notices,
    services,
    inputFacade,
    commandChange: () => {
      for (const listener of commandChangeListeners) listener()
    },
  }
}

const workflowSession = { sessionId: 'session-1' }

function workflowCandidates(source, query = '', position = 'leading') {
  return source.candidates(workflowSession, { query, position, signal: new AbortController().signal })
}

test('client module registers the bundle settings section and no row page', () => {
  const contribution = loadClient()
  assert.equal(contribution.id, 'dsh-dynamic-workflow')
  assert.deepEqual(Array.from(contribution.module.inject), ['slots'])

  const { ctx, registrations, injected, tabTypes, configRequests } = fakeContext()
  contribution.module.apply(ctx)
  assert.deepEqual(injected, [
    'plugins.bundle.config',
    'conversation.composer',
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title',
    'conversation.composer.dock',
  ])
  assert.equal(registrations.length, 5)
  const bundleConfig = registrations.find((entry) => entry.spec.name === 'plugins.bundle.config')
  assert.ok(bundleConfig !== undefined, 'the bundle page must receive the settings section')
  assert.equal(bundleConfig.spec.key, 'dsh-dynamic-workflow')
  assert.equal(typeof bundleConfig.component, 'function')
  const page = bundleConfig.component({ view: 'page' })
  assert.equal(typeof page.props.controller.edit, 'function', 'the slot entry carries the served config form')
  assert.equal(
    registrations.some((entry) => entry.spec.name === 'plugins.row.config'),
    false,
    'the 动态工作流 row must stay a plain, non-clickable row',
  )
  assert.deepEqual(configRequests.find((entry) => entry.name !== undefined), { name: 'dynamic-workflow' })
  const composer = registrations.find((entry) => entry.spec.name === 'conversation.composer')
  assert.equal(composer.spec.priority, -100)
  assert.equal(typeof composer.spec.select, 'function')
  assert.equal(tabTypes.length, 1)
  assert.equal(tabTypes[0].kind, 'dynamic-workflow-phase')
  assert.equal(tabTypes[0].multiple, true)
})

test('settings registration waits for a served config namespace', () => {
  const contribution = loadClient()
  const noService = fakeContext({ withConfigForms: false })
  contribution.module.apply(noService.ctx)
  assert.equal(
    noService.registrations.some((entry) => entry.spec.name === 'plugins.bundle.config'),
    false,
    'a Host without configForms must not render an empty section',
  )

  const notServed = fakeContext()
  notServed.services.configForms.whileServed = (namespaces, register) => {
    assert.deepEqual(Array.from(namespaces), ['dynamic-workflow', 'dsh-dynamic-workflow'])
    return register(new Set())
  }
  contribution.module.apply(notServed.ctx)
  assert.equal(
    notServed.registrations.some((entry) => entry.spec.name === 'plugins.bundle.config'),
    false,
    'a profile that does not serve the namespace must not render the section',
  )
})

test('the slash source renders the native workflow face and matches both names', async () => {
  const contribution = loadClient()
  const { ctx, commandContributions, commandSources } = fakeContext({ withCommandEntry: true })
  contribution.module.apply(ctx)
  assert.equal(commandContributions.length, 0, 'do not merge this row into the Host command catalog')
  assert.equal(commandSources.length, 1)
  const source = commandSources[0]
  assert.equal(source.trigger, '/')
  assert.equal(source.name, 'dsh-dynamic-workflow')
  assert.equal(source.showGroupTitle, false)

  const [row] = await workflowCandidates(source)
  assert.equal(row.name, 'workflow')
  assert.equal(row.label, '工作流')
  assert.equal(row.description, '用脚本编排子代理')
  assert.equal(row.icon({ size: 14 }).type, 'svg')
  assert.equal((await workflowCandidates(source, 'WORK')).length, 1)
  assert.equal((await workflowCandidates(source, '工作')).length, 1)
  assert.equal((await workflowCandidates(source, 'other')).length, 0)
  assert.equal((await workflowCandidates(source, '', 'inline')).length, 0)
})

test('the native row prefills the input and the claim starts the directive', async () => {
  const contribution = loadClient()
  const { ctx, commandSources, prompts, drafts, notices } = fakeContext({ withCommandEntry: true })
  contribution.module.apply(ctx)
  const source = commandSources[0]
  const [candidate] = await workflowCandidates(source)
  const outcome = source.onPick({ session: workflowSession, candidate })
  assert.equal(outcome.text, '/workflow ')
  assert.equal(prompts.length, 0, 'picking the row must not send immediately')
  assert.equal(notices.length, 0, 'picking the row only prefills the composer')

  const claim = source.matchSpace(workflowSession, '/workflow')
  assert.equal(claim.claim.name, 'workflow')
  assert.equal(claim.claim.token, '/workflow ')
  const chinese = source.matchSpace(workflowSession, '/工作流')
  assert.equal(chinese.claim.token, '/工作流 ')
  const signal = new AbortController().signal
  assert.equal(await source.matchEnter(workflowSession, '/workflow', signal, { attachments: 0 }), 'handled')
  assert.equal(prompts.length, 0, 'bare Enter opens input mode instead of sending')
  assert.equal(drafts.at(-1), '/workflow ')
  assert.equal(notices.length, 0, 'bare Enter opens input mode without a notice')

  const input = await source.matchEnter(workflowSession, '/workflow 调研 CLI', signal, { attachments: 0 })
  assert.equal(typeof input.claim.submit, 'function')
  assert.equal(prompts.length, 0, 'matchEnter claims the line; submit runs it')
  assert.equal((await claim.claim.submit('', {}, [])).kind, 'error')
  assert.equal((await input.claim.submit('调研 CLI', {}, [])).kind, 'success')
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].content[0].text, /调研 CLI/)
  assert.equal(await source.matchEnter(workflowSession, '/workflowx 调研', signal, { attachments: 0 }), undefined)
  await assert.rejects(
    () => source.matchEnter(workflowSession, '/workflow 调研', signal, { attachments: 1 }),
    /不支持附件/,
  )
})

test('menu pick never sends when the composer is missing or attachments are present', async () => {
  const contribution = loadClient()
  const { ctx, commandSources, prompts, drafts, notices, inputFacade, services } = fakeContext({ withCommandEntry: true })
  contribution.module.apply(ctx)
  const source = commandSources[0]
  const [candidate] = await workflowCandidates(source)
  const pick = { session: workflowSession, candidate }
  inputFacade.state.getSnapshot = () => ({ phase: 'plain', attachmentIds: ['upload'] })
  assert.equal(source.onPick(pick), 'handled')
  assert.match(notices.at(-1).text, /不支持附件/)
  assert.equal(drafts.length, 0)

  services.sessions.scope = () => undefined
  assert.equal(source.onPick(pick).text, '/workflow ', 'only return a guarded composer edit')
  await Promise.resolve()
  assert.equal(prompts.length, 0)
})

test('a delayed or failed Host catalog never adds a conflicting candidate', async () => {
  const contribution = loadClient()
  let complete
  const hostCatalog = new Promise((resolve) => { complete = resolve })
  const { ctx, commandContributions, commandSources } = fakeContext({
    withCommandEntry: true,
    catalogList: () => hostCatalog,
  })
  contribution.module.apply(ctx)
  const source = commandSources[0]
  const candidates = workflowCandidates(source)
  assert.equal(commandContributions.length, 0)
  assert.equal(source.matchSpace(workflowSession, '/workflow'), undefined)
  complete({ ok: true, value: [{ name: 'workflow' }] })
  assert.equal((await candidates).length, 0)
  assert.equal(source.matchSpace(workflowSession, '/workflow'), undefined)

  const failed = fakeContext({
    withCommandEntry: true,
    catalogList: async () => { throw new Error('probe failed') },
  })
  contribution.module.apply(failed.ctx)
  assert.equal(failed.commandContributions.length, 0)
  assert.equal((await workflowCandidates(failed.commandSources[0])).length, 0)
})

test('a custom-named Host entry keeps its own spelling', async () => {
  const contribution = loadClient()
  const { ctx, commandSources } = fakeContext({
    withCommandEntry: true,
    catalog: [{ name: 'my-workflow', definitionId: 'dsh-dynamic-workflow' }],
  })
  contribution.module.apply(ctx)
  assert.equal((await workflowCandidates(commandSources[0])).length, 0)
})

test('commands/change replaces a hung probe and discards its late result', async () => {
  const contribution = loadClient()
  let requests = 0
  let completeStale
  const stale = new Promise((resolve) => { completeStale = resolve })
  const host = { ok: true, value: [{ name: 'workflow' }] }
  const { ctx, commandChange, commandSources } = fakeContext({
    withCommandEntry: true,
    catalogList: async (...args) => {
      assert.deepEqual(args, ['session-1'], 'the generated Host RPC accepts only the session id')
      requests += 1
      if (requests === 1) return host
      if (requests === 2) return stale
      return { ok: true, value: [] }
    },
  })
  contribution.module.apply(ctx)
  const source = commandSources[0]
  assert.equal((await workflowCandidates(source)).length, 0)
  commandChange()
  const pendingMenu = workflowCandidates(source)
  await Promise.resolve()
  assert.equal(requests, 2)
  commandChange()
  assert.equal((await pendingMenu).length, 1, 'the existing menu request must move to the new probe')
  completeStale(host)
  await Promise.resolve()
  assert.equal((await workflowCandidates(source)).length, 1)
  assert.equal(requests, 3)
})

test('a timed-out catalog probe leaves a later menu open retryable', async () => {
  let timeOut
  const contribution = loadClient({
    setTimeout(callback) { timeOut = callback },
    clearTimeout() {},
  })
  let requests = 0
  const { ctx, commandSources } = fakeContext({
    withCommandEntry: true,
    catalogList: () => {
      requests += 1
      return requests === 1 ? new Promise(() => {}) : Promise.resolve({ ok: true, value: [] })
    },
  })
  contribution.module.apply(ctx)
  const candidates = workflowCandidates(commandSources[0])
  await Promise.resolve()
  timeOut()
  assert.equal((await candidates).length, 0)
  assert.equal((await workflowCandidates(commandSources[0])).length, 1)
  assert.equal(requests, 2)
})

test('the client directive matches the Host directive line for line', async () => {
  const contribution = loadClient()
  const { directive } = await import('../dist/directive.js')
  assert.equal(contribution.module.__workflowDirective('调研 CLI'), directive('调研 CLI'))
  assert.equal(contribution.module.__workflowDirective(''), directive(''))
})

test('the native row description fits the right-aligned column', () => {
  const contribution = loadClient()
  const row = contribution.module.__workflowCommandRow()
  assert.equal(row.name, 'workflow')
  assert.equal(row.label, '工作流')
  assert.equal(row.definitionId, 'dsh-dynamic-workflow')
  assert.ok([...row.description].length <= 20)
})

test('workflow argument parsing accepts only the command token', () => {
  const contribution = loadClient()
  const parse = contribution.module.__parseWorkflowLine
  assert.equal(parse('/workflow').token, '/workflow')
  assert.equal(parse('/workflow').request, '')
  assert.equal(parse('/workflow 调研').request, '调研')
  assert.equal(parse('/workflow\t调研').request, '调研')
  assert.equal(parse('/工作流 调研').token, '/工作流')
  assert.equal(parse('/工作流 调研').request, '调研')
  assert.equal(parse('/workflowx 调研'), undefined)
  assert.equal(parse('/goal 调研'), undefined)
})

test('the settings controller stages one atomic save with the read revision', async () => {
  const contribution = loadClient()
  const { ctx, configForm, configRequests } = fakeContext()
  contribution.module.apply(ctx)
  const controller = contribution.module.__createSettingsController(configForm)

  let state = controller.store.getSnapshot()
  assert.equal(state.shell.available, true)
  assert.equal(state.shell.dirty, false)
  assert.equal(state.fields.commandName.text, 'workflow')
  assert.equal(state.fields.maxConcurrency.text, '5')
  assert.equal(state.fields.notifyOnSettle.text, 'true')

  controller.edit('commandName', 'Bad Name')
  state = controller.store.getSnapshot()
  assert.equal(state.fields.commandName.invalid, true)
  controller.edit('commandName', 'flow')
  controller.edit('maxConcurrency', '9')
  state = controller.store.getSnapshot()
  assert.equal(state.shell.dirty, true)
  assert.equal(state.shell.invalid, true)
  assert.equal(state.fields.maxConcurrency.invalid, true)
  await controller.save()
  assert.equal(configRequests.filter((entry) => entry.ops !== undefined).length, 0, 'invalid fields block the write')

  controller.edit('maxConcurrency', '3')
  await controller.save()
  const write = configRequests.find((entry) => entry.ops !== undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(write.ops)), [
    { op: 'set', path: ['commandName'], value: 'flow' },
    { op: 'set', path: ['maxConcurrency'], value: 3 },
  ])
  assert.equal(write.revision, 7, 'the write fences on the revision read at the first edit')
  state = controller.store.getSnapshot()
  assert.equal(state.shell.dirty, false)
  assert.equal(state.fields.commandName.text, 'flow')
  assert.equal(state.fields.maxConcurrency.text, '3')
})

test('clearing the subagent model saves an empty override until explicitly reset', async () => {
  const { module: client } = loadClient()
  const { configForm, configRequests } = fakeContext()
  const profile = configForm.getSnapshot()
  profile.base.subagentModel = 'provider/base-model'
  profile.value.subagentModel = profile.base.subagentModel
  const controller = client.__createSettingsController(configForm)

  controller.edit('subagentModel', '')
  assert.equal(controller.store.getSnapshot().shell.dirty, true)
  await controller.save()
  assert.equal(profile.user.subagentModel, '')

  controller.edit('subagentModel', 'provider/override-model')
  await controller.save()
  controller.edit('subagentModel', '')
  await controller.save()
  assert.equal(profile.user.subagentModel, '')

  controller.reset('subagentModel')
  await controller.save()
  assert.deepEqual(Array.from(configRequests, ({ ops }) => ops[0].op), ['set', 'set', 'set', 'unset'])
  assert.equal(Object.hasOwn(profile.user, 'subagentModel'), false)
  assert.equal(profile.value.subagentModel, 'provider/base-model')
})

test('reverting the last pending setting releases its revision while real edits stay fenced', async () => {
  const { module: client } = loadClient()
  const { configForm, configRequests } = fakeContext()
  const controller = client.__createSettingsController(configForm)

  controller.edit('commandName', 'flow')
  controller.edit('commandName', 'workflow')
  assert.equal(controller.store.getSnapshot().shell.dirty, false)
  await configForm.mutate([{ op: 'set', path: ['notifyOnSettle'], value: false }], 7)

  controller.edit('maxConcurrency', '3')
  await controller.save()
  assert.equal(configRequests.at(-1).revision, 8)
  assert.equal(controller.store.getSnapshot().fields.maxConcurrency.text, '3')
  assert.equal(controller.store.getSnapshot().shell.dirty, false)

  controller.edit('maxConcurrency', '4')
  controller.edit('commandName', 'flow')
  controller.edit('commandName', 'workflow')
  await configForm.mutate([{ op: 'set', path: ['commandName'], value: 'other-flow' }], 9)
  assert.equal(controller.store.getSnapshot().fields.commandName.text, 'other-flow')
  await controller.save()
  assert.equal(configRequests.at(-1).revision, 9)
  assert.equal(controller.store.getSnapshot().shell.failed, true)
  assert.equal(configForm.getSnapshot().value.maxConcurrency, 3)
})

test('the settings panel renders native-styled controls, override state, and a summary', () => {
  const contribution = loadClient()
  const { ctx, configForm } = fakeContext()
  contribution.module.apply(ctx)
  const controller = contribution.module.__createSettingsController(configForm)

  const summary = contribution.module.__BundleSettingsPanel({ view: 'summary' })
  assert.equal(summary.type, 'span')

  const tree = renderStub(contribution.module.__SettingsPanel({ controller }))
  const nodes = renderedNodes(tree)
  assert.equal(nodes.filter((node) => node.type === 'input').length, 3)
  assert.equal(nodes.filter((node) => node.type === 'select').length, 2)
  assert.equal(nodes.filter((node) => node.type === 'button' && node.props.role === 'switch').length, 2)
  assert.ok(nodes.some((node) => node.type === 'button' && node.props.className === 'dsh-dw-cfg-save'))

  controller.edit('commandName', 'flow')
  const overridden = renderedNodes(renderStub(contribution.module.__SettingsPanel({ controller })))
  assert.ok(overridden.some((node) => node.type === 'button' && node.props.className === 'dsh-dw-cfg-reset' && node.children[0] === '恢复默认'))
})

test('the settings panel uses the native primitives when the platform provides them', () => {
  const primitives = {
    SettingsForm: (props) => ({ type: 'form', props: { ...props }, children: props.children }),
    Switch: (props) => ({ type: 'switch', props, children: [] }),
    SegmentedControl: (props) => ({ type: 'segments', props, children: [] }),
    Tag: (props) => ({ type: 'tag', props, children: props.children }),
  }
  const contribution = loadClient(undefined, { primitives })
  const { ctx, configForm } = fakeContext()
  contribution.module.apply(ctx)
  const controller = contribution.module.__createSettingsController(configForm)
  const nodes = renderedNodes(renderStub(contribution.module.__SettingsPanel({ controller })))
  assert.ok(nodes.some((node) => node.type === 'form'))
  assert.equal(nodes.filter((node) => node.type === 'switch').length, 2)
  assert.equal(nodes.filter((node) => node.type === 'segments').length, 2)
})

test('the run panel registers on the composer dock when the jobs service exists', () => {
  const contribution = loadClient()
  const { ctx, registrations, injected } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  assert.deepEqual(injected, [
    'plugins.bundle.config',
    'conversation.composer',
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title',
    'conversation.composer.dock',
  ])
  const dock = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock')
  assert.ok(dock !== undefined)
  assert.equal(dock.spec.id, 'dynamic-workflow-run')
  assert.equal(dock.spec.order, 2)
  const face = dock.spec.inject()
  assert.equal(typeof face.watchRows, 'function')
  assert.equal(typeof face.observe, 'function')
  assert.equal(typeof face.killJob, 'function')
})

test('the run reader parses the tagged job lines into panel sections', () => {
  const contribution = loadClient()
  const parse = contribution.module.__parseJobText
  assert.equal(typeof parse, 'function')
  const parsed = JSON.parse(JSON.stringify(parse(
    [
      '[manifest] 取证|汇总|发布',
      '[agent] 调研员 busy',
      '[agent] 调研员 idle',
      '[agent] 评审 员 busy',
      '[artifact] report markdown v1 1 12 .dsh-workflows%2Fruns%2Fdwfrun-1%2Fartifacts%2Freport%2Fv1%2Fcontent.md 报告',
      '[preset] board1 board {"key":"k","status":"s","columns":["todo","done"]}',
      '[report] board1 {"k":"a","s":"todo"}',
      '[provider] waiting rate limit',
      '普通日志一行',
      '[phase] 汇总',
    ].join('\n'),
  )))
  assert.deepEqual(parsed.phases, ['取证', '汇总', '发布'])
  assert.deepEqual(parsed.agents, [
    { name: '调研员', state: 'idle' },
    { name: '评审 员', state: 'busy' },
  ])
  assert.equal(parsed.artifacts.length, 1)
  assert.equal(parsed.artifacts[0].id, 'report')
  assert.equal(parsed.artifacts[0].kind, 'markdown')
  assert.equal(parsed.artifacts[0].version, '1')
  assert.equal(parsed.artifacts[0].primary, true)
  assert.equal(parsed.artifacts[0].bytes, 12)
  assert.equal(parsed.artifacts[0].artifactPath, '.dsh-workflows/runs/dwfrun-1/artifacts/report/v1/content.md')
  assert.equal(parsed.artifacts[0].title, '报告')
  assert.equal(parsed.presets.length, 1)
  assert.equal(parsed.presets[0].id, 'board1')
  assert.equal(parsed.presets[0].kind, 'board')
  assert.equal(parsed.presets[0].spec.key, 'k')
  assert.equal(parsed.reports.length, 1)
  assert.equal(parsed.reports[0].tag, 'board1')
  assert.deepEqual(parsed.reports[0].item, { k: 'a', s: 'todo' })
  assert.equal(parsed.provider, 'waiting rate limit')
  assert.deepEqual(parsed.logs, ['普通日志一行'])
})

test('the run reader folds phases, declared agents and reports into a timeline', () => {
  const contribution = loadClient()
  const parse = contribution.module.__parseJobText
  const derivePlan = contribution.module.__derivePlan
  assert.equal(typeof derivePlan, 'function')
  const parsed = JSON.parse(JSON.stringify(parse([
    '[manifest] 并行调研|汇总|审读',
    '[phase-agents] [{"phase":"并行调研","agents":["Claude","Codex","Gemini"]},{"phase":"汇总","agents":["分析师"]},{"phase":"审读","agents":["审查员"]}]',
    '[phase] 并行调研',
    '[agent] Claude busy',
    '[agent] Claude idle',
    '[agent] Codex busy',
    '[agent] Codex idle',
    '[agent] Gemini busy',
    '[agent] Gemini idle',
    '[report] - {"tool":"Claude"}',
    '[phase] 汇总',
    '[agent] 分析师 busy',
    '正在整理三份调研结果',
  ].join('\n'))))
  assert.deepEqual(parsed.phases, ['并行调研', '汇总', '审读'])
  assert.equal(parsed.timeline.length, 3)
  assert.deepEqual(parsed.phaseAgents['并行调研'], ['Claude', 'Codex', 'Gemini'])
  assert.equal(parsed.timeline[0].reports.length, 1, 'a report belongs to the phase it arrived in')
  assert.equal(parsed.timeline[1].logs[0], '正在整理三份调研结果')

  const plan = JSON.parse(JSON.stringify(derivePlan(parsed, { status: 'running', progress: '汇总' })))
  assert.deepEqual(plan.phases.map((phase) => phase.state), ['done', 'active', 'pending'])
  assert.deepEqual(plan.phases.map((phase) => phase.doneAgents), [3, 0, 0])
  assert.deepEqual(plan.phases.map((phase) => phase.totalAgents), [3, 1, 1])
  assert.deepEqual(plan.phases[1].agents, [{ name: '分析师', state: 'running' }])
  assert.equal(plan.completed, 1)
  assert.equal(plan.total, 3)

  const completed = JSON.parse(JSON.stringify(derivePlan(parsed, { status: 'completed', progress: '审读' })))
  assert.deepEqual(completed.phases.map((phase) => phase.state), ['done', 'done', 'done'])
  assert.deepEqual(completed.phases.map((phase) => phase.doneAgents), [3, 1, 1])

  // A script may return before a declared phase runs; it must stay pending.
  const early = JSON.parse(JSON.stringify(derivePlan(parsed, { status: 'completed', progress: '汇总' })))
  assert.deepEqual(early.phases.map((phase) => phase.state), ['done', 'done', 'pending'])

  // The registry maps a stopped producer to `completed`; its detail still wins.
  const stopped = JSON.parse(JSON.stringify(derivePlan(parsed, { status: 'completed', detail: 'stopped', progress: '汇总' })))
  assert.deepEqual(stopped.phases.map((phase) => phase.state), ['done', 'interrupted', 'pending'])

  // Settlement clears the progress line, so the last tagged phase is used.
  const settled = JSON.parse(JSON.stringify(derivePlan(parsed, { status: 'completed', detail: 'stopped' })))
  assert.deepEqual(settled.phases.map((phase) => phase.state), ['done', 'interrupted', 'pending'])
})

test('the phase detail page renders readable report fields for its phase', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  const body = registrations.find((entry) => entry.spec.name === 'sidebar.right.pane.tab').component
  const title = registrations.find((entry) => entry.spec.name === 'sidebar.right.pane.tab.title').component
  const lines = [
    '[manifest] 汇总|审读',
    '[phase-agents] [{"phase":"汇总","agents":["分析师"]}]',
    '[phase] 汇总',
    '[agent] 分析师 busy',
    '正在整理三份调研结果',
    '[report] - {"结论":"Claude 更稳","候选":[{"name":"Claude","score":9}],"说明":"综合排序"}',
  ].join('\n')
  const source = {
    getSnapshot: () => ({
      rows: { 'session-1': [{ id: 'job-1', kind: 'workflow', label: '工作流 · 选型', status: 'running', progress: '汇总' }] },
      observed: { 'job-1': { text: lines } },
    }),
    subscribe: () => () => undefined,
  }
  const info = () => ({
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1', isFloating: false },
    tab: {
      id: 'tab-1', kind: 'dynamic-workflow-phase', title: '阶段', contentId: 'sidebar://x',
      navigation: { address: 'sidebar://x', params: { jobId: 'job-1', phase: '汇总' }, revision: 1 },
      signal: new AbortController().signal, visible: true, actions: {},
    },
  })
  const props = {
    sessionId: 'session-1',
    jobsSource: () => source,
    observe: () => () => undefined,
    openArtifact: () => true,
    useTabInfo: info,
  }
  const outer = body(props)
  const tree = outer.type(outer.props)
  const text = JSON.stringify(tree)
  assert.match(text, /汇总/)
  assert.match(text, /责任人/)
  assert.match(text, /分析师/)
  assert.match(text, /任务条目/)
  assert.match(text, /Claude 更稳/)
  assert.match(text, /综合排序/)
  assert.equal(title({ useTabInfo: info }), '阶段 · 汇总')
})

test('the run panel renders a status pill for this session job', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  const Panel = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock').component
  const rows = {
    'session-1': [
      { id: 'workflow-1', kind: 'workflow', label: '动态工作流 · 冒烟', status: 'running', progress: '汇总' },
    ],
  }
  const observed = {
    'workflow-1': { text: '[manifest] 取证|汇总\n[agent] 调研员 busy\n普通日志' },
  }
  const source = { getSnapshot: () => ({ rows, observed }), subscribe: () => () => undefined }
  const tree = Panel({ sessionId: 'session-1', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined })
  const pill = findPill(tree)
  assert.ok(pill !== undefined)
  const text = JSON.stringify(pill)
  assert.match(text, /工作流/)
  assert.match(text, /汇总/)

  // Another session still sees the watched workflow job (the native roster is shared).
  const otherSession = Panel({ sessionId: 'session-2', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined })
  const otherPill = findPill(otherSession)
  assert.ok(otherPill !== undefined)
  assert.match(JSON.stringify(otherPill), /汇总/)

  // With no workflow job anywhere, the marker stays discoverable.
  const emptySource = { getSnapshot: () => ({ rows: {}, observed: {} }), subscribe: () => () => undefined }
  const empty = Panel({ sessionId: 'session-3', jobsSource: emptySource, watchRows: () => () => undefined, observe: () => () => undefined })
  const emptyPill = findPill(empty)
  assert.ok(emptyPill !== undefined)
  assert.match(JSON.stringify(emptyPill), /待运行/)
})

test('a native workflow job whose name starts with 工作流 is not captured', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  const Panel = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock').component
  const rows = {
    'session-1': [
      { id: 'native-1', kind: 'workflow', label: '工作流重构', status: 'running', progress: '设计' },
    ],
  }
  const source = { getSnapshot: () => ({ rows, observed: {} }), subscribe: () => () => undefined }
  const text = JSON.stringify(findPill(Panel({ sessionId: 'session-1', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined })))
  assert.match(text, /待运行/)
  assert.doesNotMatch(text, /设计/)
})

test('host failed and stopping statuses use native state markers', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  const Panel = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock').component
  const run = (status) => {
    const rows = { 'session-1': [{ id: 'workflow-3', kind: 'workflow', label: '工作流 · 状态映射', status, progress: '' }] }
    const source = { getSnapshot: () => ({ rows, observed: {} }), subscribe: () => () => undefined }
    return JSON.stringify(findPill(Panel({ sessionId: 'session-1', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined })))
  }
  const failed = run('failed')
  assert.match(failed, /出错/)
  assert.match(failed, /"data-state":"error"/)
  const stopping = run('stopping')
  assert.match(stopping, /停止中/)
  assert.match(stopping, /"data-state":"warning"/)
})

test('the renamed host label is recognized as this plugin\'s job', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  const Panel = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock').component
  const rows = {
    'session-1': [
      { id: 'workflow-2', kind: 'workflow', label: '工作流 · 竞品调研', status: 'completed', progress: '' },
    ],
  }
  const source = { getSnapshot: () => ({ rows, observed: {} }), subscribe: () => () => undefined }
  const pill = findPill(Panel({ sessionId: 'session-1', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined }))
  assert.ok(pill !== undefined)
  const text = JSON.stringify(pill)
  assert.match(text, /工作流/)
  assert.match(text, /已完成/)
})

test('the dock marker renders even without the jobs service', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext()
  contribution.module.apply(ctx)
  const Panel = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock').component
  const marker = Panel({ sessionId: 'session-1', watchRows: () => () => undefined, observe: () => () => undefined })
  const pill = findPill(marker)
  assert.ok(pill !== undefined)
  assert.match(JSON.stringify(pill), /待运行/)
})

test('preset projections fold tagged report items', () => {
  const contribution = loadClient()
  const project = contribution.module.__presetData
  const field = (item, pathValue) => pathValue

  const metrics = JSON.parse(JSON.stringify(project(
    { id: 'm', kind: 'metrics', spec: { metrics: [{ field: 't', label: '耗时', unit: 'ms' }] } },
    [
      { tag: 'm', item: { t: 5 } },
      { tag: 'm', item: { other: 1 } },
      { tag: 'm', item: { t: 9 } },
      { tag: 'x', item: { t: 100 } },
    ],
  )))
  assert.equal(metrics.metrics.length, 1)
  assert.equal(metrics.metrics[0].value, 9)

  const table = JSON.parse(JSON.stringify(project(
    { id: 't', kind: 'table', spec: { key: 'id', columns: [{ field: 'id' }, { field: 'status' }] } },
    [
      { tag: 't', item: { id: 'a', status: 'old' } },
      { tag: 't', item: { id: 'b', status: 'new' } },
      { tag: 't', item: { id: 'a', status: 'done' } },
    ],
  )))
  assert.equal(table.rows.length, 2)
  assert.deepEqual(table.rows[0].cells, ['a', 'done'])
  assert.deepEqual(table.rows[1].cells, ['b', 'new'])

  const board = JSON.parse(JSON.stringify(project(
    { id: 'b', kind: 'board', spec: { key: 'id', status: 'phase', columns: ['todo', 'done'] } },
    [
      { tag: 'b', item: { id: 'one', phase: 'todo' } },
      { tag: 'b', item: { id: 'two', phase: 'done' } },
      { tag: 'b', item: { id: 'three', phase: 'later' } },
    ],
  )))
  assert.equal(board.columns.length, 3)
  assert.deepEqual(board.columns[0].cards.map((card) => card.key), ['one'])
  assert.deepEqual(board.columns[1].cards.map((card) => card.key), ['two'])
  assert.deepEqual(board.columns[2].cards.map((card) => card.key), ['three'])

  const chart = JSON.parse(JSON.stringify(project(
    { id: 'c', kind: 'chart', spec: { x: { field: 'n' }, y: { field: 'v' } } },
    [
      { tag: 'c', item: { n: 1, v: 10 } },
      { tag: 'c', item: { n: 2, v: 30 } },
    ],
  )))
  assert.equal(chart.points.length, 2)
  assert.equal(chart.xMin, 1)
  assert.equal(chart.xMax, 2)
  assert.equal(chart.yMin, 10)
  assert.equal(chart.yMax, 30)
})

function findText(node, text) {
  if (node === null || node === undefined) return false
  if (Array.isArray(node)) return node.some((child) => findText(child, text))
  if (typeof node === 'string') return node.includes(text)
  if (typeof node !== 'object') return false
  if (typeof node.type === 'function') return findText(node.type(node.props ?? {}), text)
  if (typeof node.children === 'string' && node.children.includes(text)) return true
  for (const child of node.children || []) if (findText(child, text)) return true
  return false
}

function findButton(node, label) {
  if (node === null || node === undefined) return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, label)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof node !== 'object') return undefined
  if (typeof node.type === 'function') return findButton(node.type(node.props ?? {}), label)
  if (node.type === 'button') {
    const children = node.children || []
    if (children.some((child) => typeof child === 'string' && child === label)) return node
  }
  for (const child of node.children || []) {
    const found = findButton(child, label)
    if (found !== undefined) return found
  }
  return undefined
}

function confirmationFixture() {
  const card = {
    version: 1,
    task: {
      name: '发布 v0.2.0',
      purpose: '审查并发布版本',
      source: 'path',
      draftPath: 'workflows/release.dwf.ts',
      confirmationId: 'dwfcfm-test',
      expiresAt: '2026-12-05T03:00:00.000Z',
      phaseCount: 2,
      agentCount: 2,
      commandCount: 3,
      artifactCount: 1,
      holeCount: 0,
      modelCount: 0,
      scriptLines: 8,
    },
    impact: {
      level: 'high',
      summary: '本次运行将修改本地与远程状态',
      changes: [
        { label: '创建 Git 提交', tone: 'local' },
        { label: '推送远程', tone: 'remote' },
      ],
      risks: ['推送后通常无法自动回滚。'],
      permissions: [{ label: '执行 git', detail: '以当前用户权限运行。' }],
    },
    config: { maxConcurrency: 3, models: [], expiresAt: '2026-12-05T03:00:00.000Z' },
    phases: [
      {
        index: 1,
        name: '并行审查',
        description: '独立审查代码质量与发布流程',
        loop: false,
        parallel: true,
        agents: ['发布审查·代码', '发布审查·流程'],
        commands: [],
        artifacts: [],
        holes: [],
        dependsOn: [],
      },
      {
        index: 2,
        name: '合并主干并打标',
        description: '合并 main、创建 tag 并推送远程仓库',
        loop: false,
        parallel: false,
        agents: [],
        commands: [{ name: 'git', count: 1, samples: [{ args: ['push', 'origin', 'main'], dynamicArgs: false, line: 4, risk: 'remote', effects: [] }], risk: 'remote', effects: [] }],
        artifacts: [{ id: 'release-report', kind: 'markdown', primary: true, phase: '合并主干并打标' }],
        holes: [],
        dependsOn: ['并行审查'],
      },
    ],
    commands: [{ name: 'git', count: 2, samples: [{ args: ['commit', '-m', 'release'], dynamicArgs: false, line: 2 }], risk: 'remote', effects: ['推送 Git 提交或 tag 到远程仓库'] }],
    artifacts: [{ id: 'release-report', kind: 'markdown', primary: true, phase: '合并主干并打标' }],
    holes: [],
    script: 'phase("并行审查", "独立审查")\nphase("合并主干并打标", "合并并推送")\n',
    scriptLines: 2,
    actions: { approve: '批准运行', revise: '请求修改', cancel: '取消' },
  }
  return {
    card,
    detail: confirmationDetail(card),
  }
}

test('confirmation composer parses only its own structured question', () => {
  const contribution = loadClient()
  const { detail } = confirmationFixture()
  assert.match(detail, /\[dwfconfirmation\]: dwf-confirmation:v1:/)
  assert.ok(!detail.includes('<!-- dwf-confirmation'))
  const pending = {
    kind: 'question',
    key: 'question:session-1:call-1',
    questions: [{ id: 'confirm-workflow', header: '动态工作流确认', detail }],
    review: undefined,
  }
  assert.equal(contribution.module.__selectWorkflowConfirmation(pending), pending)
  const parsed = contribution.module.__parseConfirmationDetail(detail)
  assert.equal(parsed.task.name, '发布 v0.2.0')
  assert.equal(parsed.phases[0].parallel, true)
  assert.equal(parsed.phases[1].dependsOn[0], '并行审查')

  const legacyDetail = `${'## 旧版确认'}\n\n<!-- dwf-confirmation:v1:${Buffer.from(JSON.stringify(contribution.module.__parseConfirmationDetail(detail)), 'utf8').toString('base64')} -->`
  assert.equal(contribution.module.__selectWorkflowConfirmation({
    ...pending,
    questions: [{ id: 'confirm-workflow', header: '动态工作流确认', detail: legacyDetail }],
  }).kind, 'question')

  assert.equal(contribution.module.__selectWorkflowConfirmation({ ...pending, review: [] }), null)
  assert.equal(contribution.module.__selectWorkflowConfirmation({
    ...pending,
    questions: [{ id: 'other', header: '确认', detail: '普通问题' }],
  }), null)
  assert.equal(contribution.module.__selectWorkflowConfirmation({ ...pending, kind: 'approval' }), null)
})

test('confirmation dialog renders the structured plan and its actions', () => {
  const contribution = loadClient()
  const { detail } = confirmationFixture()
  assert.match(detail, /\[dwfconfirmation\]: dwf-confirmation:v1:/)
  assert.ok(!detail.includes('<!-- dwf-confirmation'))
  const pending = {
    kind: 'question',
    key: 'question:session-1:call-1',
    questions: [{ id: 'confirm-workflow', header: '动态工作流确认', detail }],
    review: undefined,
    answer: async () => undefined,
    engage: () => undefined,
  }
  const tree = contribution.module.__ConfirmationDialog({ matched: pending, sessionId: 'session-1' })
  assert.ok(findText(tree, '发布 v0.2.0'))
  assert.ok(findText(tree, '本次运行将修改本地与远程状态'))
  assert.ok(findText(tree, '阶段编排'))
  assert.ok(findText(tree, '并行审查'))
  assert.ok(findButton(tree, '批准运行'))
  assert.ok(findButton(tree, '请求修改'))
  assert.ok(findButton(tree, '取消'))
})
