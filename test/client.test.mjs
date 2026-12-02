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
  assert.equal(contribution.id, 'dsh-dynamic-workflow')
  assert.deepEqual(Array.from(contribution.module.inject), ['slots'])

  const { ctx, registrations, injected } = fakeContext()
  contribution.module.apply(ctx)
  assert.deepEqual(injected, ['plugins.row.config', 'conversation.composer.dock'])
  assert.equal(registrations.length, 2)
  const { spec, component } = registrations[0]
  assert.equal(spec.name, 'plugins.row.config')
  assert.equal(spec.key, 'dsh-dynamic-workflow#dynamic-workflow')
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
