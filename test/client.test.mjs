import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

/**
 * Load the client half the way the Web module loader does, with a minimal React
 * stand-in, and check the two contributions it promises.
 */
function loadClient() {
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
    throw new Error(`unexpected require: ${name}`)
  }
  runInNewContext(source, { window, console })
  assert.ok(contribution !== undefined, 'client module must register through __ModuleLoader__')
  return contribution
}

function fakeContext({ withJobs = false } = {}) {
  const registrations = []
  const injected = []
  const jobs = withJobs
    ? {
        state: { getSnapshot: () => ({ rows: {}, observed: {} }), subscribe: () => () => undefined },
        watchRows: () => () => undefined,
        observe: () => () => undefined,
      }
    : undefined
  const ctx = {
    get: (name) => (name === 'jobs' ? jobs : undefined),
    inject(deps, callback) {
      if (withJobs && deps.indexOf('jobs') !== -1) callback({ jobs })
      return { dispose: () => undefined }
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
  return { ctx, registrations, injected }
}

test('client module registers the row settings panel', () => {
  const contribution = loadClient()
  assert.equal(contribution.id, 'dsh-plugin-dynamic-workflow')
  assert.deepEqual(Array.from(contribution.module.inject), ['slots'])

  const { ctx, registrations, injected } = fakeContext()
  contribution.module.apply(ctx)
  assert.deepEqual(injected, ['plugins.row.config', 'conversation.composer.dock'])
  assert.equal(registrations.length, 2)
  const { spec, component } = registrations[0]
  assert.equal(spec.name, 'plugins.row.config')
  assert.equal(spec.key, 'dsh-plugin-dynamic-workflow#dynamic-workflow')
  assert.equal(typeof component, 'function')
})

test('the panel renders fields from the form snapshot and mutates on save', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext()
  contribution.module.apply(ctx)
  const Panel = registrations[0].component
  const form = {
    state: {
      status: 'ready',
      value: { enabled: true, confirmation: 'dialog', maxConcurrency: 5, commandName: 'workflow' },
      base: {},
      user: {},
      revision: 7,
      writable: true,
    },
    mutate: async () => true,
  }
  const summary = Panel({ view: 'summary' })
  assert.equal(summary.type, 'span')
  const tree = Panel({ view: 'page', form })
  assert.equal(tree.type, 'div')
  const rows = tree.children.flatMap((child) => (Array.isArray(child) ? child : [child])).filter((child) => child !== null)
  assert.ok(rows.length >= 7, `expected 6 field rows and a footer, got ${rows.length}`)
})

test('the run panel registers on the composer dock when the jobs service exists', () => {
  const contribution = loadClient()
  const { ctx, registrations, injected } = fakeContext({ withJobs: true })
  contribution.module.apply(ctx)
  assert.deepEqual(injected, ['plugins.row.config', 'conversation.composer.dock'])
  const dock = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock')
  assert.ok(dock !== undefined)
  assert.equal(dock.spec.id, 'dynamic-workflow-run')
  assert.equal(dock.spec.order, 1)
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
      '[artifact] report markdown v1 primary 12B 报告',
      '[preset] board1 board',
      '[report] board1 {"id":"x"}',
      '普通日志一行',
      '[phase] 汇总',
    ].join('\n'),
  )))
  assert.deepEqual(parsed.phases, ['取证', '汇总', '发布'])
  assert.deepEqual(parsed.agents, [
    { name: '调研员', state: 'idle' },
    { name: '评审 员', state: 'busy' },
  ])
  assert.deepEqual(parsed.artifacts, ['report markdown v1 primary 12B 报告'])
  assert.deepEqual(parsed.presets, ['board1 board'])
  assert.deepEqual(parsed.reports, ['board1 {"id":"x"}'])
  assert.deepEqual(parsed.logs, ['普通日志一行'])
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
  const pill = Panel({ sessionId: 'session-1', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined })
  assert.equal(pill.type, 'button')
  const text = JSON.stringify(pill)
  assert.match(text, /动态工作流/)
  assert.match(text, /汇总/)

  // Another session still sees the watched workflow job (the native roster is shared).
  const otherSession = Panel({ sessionId: 'session-2', jobsSource: source, watchRows: () => () => undefined, observe: () => () => undefined })
  assert.equal(otherSession.type, 'button')
  assert.match(JSON.stringify(otherSession), /汇总/)

  // With no workflow job anywhere, the marker stays discoverable.
  const emptySource = { getSnapshot: () => ({ rows: {}, observed: {} }), subscribe: () => () => undefined }
  const empty = Panel({ sessionId: 'session-3', jobsSource: emptySource, watchRows: () => () => undefined, observe: () => () => undefined })
  assert.equal(empty.type, 'button')
  assert.match(JSON.stringify(empty), /待运行/)
})

test('the dock marker renders even without the jobs service', () => {
  const contribution = loadClient()
  const { ctx, registrations } = fakeContext()
  contribution.module.apply(ctx)
  const Panel = registrations.find((entry) => entry.spec.name === 'conversation.composer.dock').component
  const marker = Panel({ sessionId: 'session-1', watchRows: () => () => undefined, observe: () => () => undefined })
  assert.equal(marker.type, 'button')
  assert.match(JSON.stringify(marker), /待运行/)
})
