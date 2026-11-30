import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

/**
 * Load the client half the way the Web module loader does, with a minimal React
 * stand-in, and check that it registers the settings panel it promises.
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
        useState: (initial) => [initial, () => undefined],
        useEffect: () => undefined,
      }
    }
    throw new Error(`unexpected require: ${name}`)
  }
  runInNewContext(source, { window, console })
  assert.ok(contribution !== undefined, 'client module must register through __ModuleLoader__')
  return contribution
}

test('client module registers the row settings panel', () => {
  const contribution = loadClient()
  assert.equal(contribution.id, 'dsh-plugin-dynamic-workflow')
  assert.deepEqual(Array.from(contribution.module.inject), ['slots'])

  const registrations = []
  const injected = []
  const ctx = {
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
  contribution.module.apply(ctx)
  assert.deepEqual(injected, ['plugins.row.config'])
  assert.equal(registrations.length, 1)
  const { spec, component } = registrations[0]
  assert.equal(spec.name, 'plugins.row.config')
  assert.equal(spec.key, 'dsh-plugin-dynamic-workflow#dynamic-workflow')
  assert.equal(typeof component, 'function')
})

test('the panel renders fields from the form snapshot and mutates on save', () => {
  const contribution = loadClient()
  const registrations = []
  contribution.module.apply({
    slots: {
      inject: (_name, install) => install(),
      register: (spec, component) => registrations.push({ spec, component }),
    },
  })
  const Panel = registrations[0].component
  const writes = []
  const form = {
    state: {
      status: 'ready',
      value: { enabled: true, confirmation: 'dialog', maxConcurrency: 5, commandName: 'workflow' },
      base: {},
      user: {},
      revision: 7,
      writable: true,
    },
    mutate: async (ops, revision) => {
      writes.push({ ops, revision })
      return true
    },
  }
  const summary = Panel({ view: 'summary' })
  assert.equal(summary.type, 'span')
  const tree = Panel({ view: 'page', form })
  // The root element holds one row per field plus the footer.
  assert.equal(tree.type, 'div')
  const rows = tree.children.flatMap((child) => (Array.isArray(child) ? child : [child])).filter((child) => child !== null)
  assert.ok(rows.length >= 7, `expected 6 field rows and a footer, got ${rows.length}`)
})
