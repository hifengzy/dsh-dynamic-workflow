/**
 * Client half: the settings panel for this bundle's row on the Plugins page.
 *
 * The Host half owns every behaviour; this module only renders the row's
 * configuration entry (`plugins.row.config`, keyed by `<package>#<row id>`) and
 * writes through the form the page hands it, so no Host RPC is invented here.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-dynamic-workflow',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ROW_KEY = 'dsh-plugin-dynamic-workflow#dynamic-workflow'

    const COLORS = {
      text: 'var(--dsw-alias-text-1, inherit)',
      muted: 'var(--dsw-alias-text-3, #808080)',
      line: 'var(--dsw-alias-border-1, rgba(128,128,128,.35))',
      accent: 'var(--dsw-alias-brand-1, #4c7dff)',
      danger: 'var(--dsw-alias-danger-1, #d9534f)',
      surface: 'var(--dsw-alias-surface-1, transparent)',
    }

    const FIELDS = [
      { key: 'commandName', kind: 'text', label: '斜杠命令名', help: '小写字母、数字、下划线或短横线；默认 workflow。重新启用插件后生效。' },
      {
        key: 'confirmation',
        kind: 'choice',
        label: '确认方式',
        options: [
          { value: 'dialog', label: '问题卡片（推荐）' },
          { value: 'chat', label: '对话确认' },
          { value: 'auto', label: '自动开始（调试）' },
        ],
        help: 'dialog 用宿主的问题卡片展示 phase 图、命令集与脚本；chat 让主 agent 在对话里征求同意；auto 不确认直接启动。',
      },
      { key: 'maxConcurrency', kind: 'number', min: 1, max: 8, label: '子代理并发上限', help: '同时在飞的模型会话数上限。' },
      { key: 'subagentModel', kind: 'text', label: '默认子代理模型', help: 'provider/model 或裸模型 id；留空继承会话模型。' },
      { key: 'notifyOnSettle', kind: 'boolean', label: '落定通知', help: '运行结束时投递完成通知；后台 job 已通知时不重复。' },
      { key: 'authoringGate', kind: 'boolean', label: '作者合约门控', help: '未加载作者合约时拒绝创作工具（PRD FR-301）。' },
    ]

    const styles = {
      root: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '4px 0', color: COLORS.text, fontSize: '13px' },
      row: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px', padding: '8px 0', borderBottom: `1px solid ${COLORS.line}` },
      label: { display: 'flex', flexDirection: 'column', gap: '2px' },
      help: { color: COLORS.muted, fontSize: '12px', lineHeight: '1.4' },
      control: { flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '6px' },
      input: { width: '180px', padding: '4px 6px', borderRadius: '6px', border: `1px solid ${COLORS.line}`, background: COLORS.surface, color: COLORS.text, fontSize: '13px' },
      footer: { display: 'flex', alignItems: 'center', gap: '10px', paddingTop: '8px' },
      button: { padding: '5px 14px', borderRadius: '7px', border: 'none', background: COLORS.accent, color: '#fff', cursor: 'pointer', fontSize: '13px' },
      buttonGhost: { padding: '5px 14px', borderRadius: '7px', border: `1px solid ${COLORS.line}`, background: 'transparent', color: COLORS.text, cursor: 'pointer', fontSize: '13px' },
      error: { color: COLORS.danger, fontSize: '12px' },
      note: { color: COLORS.muted, fontSize: '12px' },
    }

    function Switch({ checked, disabled, onChange, label }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked === true,
        'aria-label': label,
        disabled,
        onClick: () => onChange(checked !== true),
        style: {
          width: '38px', height: '22px', borderRadius: '11px', border: 'none', padding: '0',
          cursor: disabled ? 'not-allowed' : 'pointer', position: 'relative',
          background: checked === true ? COLORS.accent : COLORS.line, transition: 'background 120ms',
        },
      }, h('span', {
        style: {
          position: 'absolute', top: '3px', left: checked === true ? '19px' : '3px', width: '16px', height: '16px',
          borderRadius: '50%', background: '#fff', transition: 'left 120ms',
        },
      }))
    }

    function Field({ field, value, disabled, onChange }) {
      let control
      if (field.kind === 'boolean') {
        control = h(Switch, { checked: value === true, disabled, onChange: (next) => onChange(next), label: field.label })
      } else if (field.kind === 'choice') {
        control = h('select', {
          value: String(value ?? ''),
          disabled,
          onChange: (event) => onChange(event.target.value),
          style: styles.input,
        }, field.options.map((option) => h('option', { key: option.value, value: option.value }, option.label)))
      } else if (field.kind === 'number') {
        control = h('input', {
          type: 'number', min: field.min, max: field.max, value: value === undefined ? '' : String(value), disabled,
          onChange: (event) => {
            const raw = event.target.value
            onChange(raw === '' ? undefined : Number(raw))
          },
          style: { ...styles.input, width: '90px' },
        })
      } else {
        control = h('input', {
          type: 'text', value: value === undefined ? '' : String(value), disabled,
          onChange: (event) => onChange(event.target.value),
          style: styles.input,
        })
      }
      return h('div', { style: styles.row },
        h('div', { style: styles.label },
          h('span', null, field.label),
          field.help ? h('span', { style: styles.help }, field.help) : null,
        ),
        h('div', { style: styles.control }, control),
      )
    }

    function SettingsPanel(props) {
      // The row's one-line summary position (inside a <p>) must not receive the
      // full form: render a sentence there and the form only on the page.
      if (props.view === 'summary') {
        return h('span', null, '动态工作流设置：命令名、确认方式、并发、子代理模型、落定通知、作者合约门控。')
      }
      const form = props.form
      const state = form && form.state
      const [draft, setDraft] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [saved, setSaved] = React.useState(false)
      const revision = state && state.revision

      React.useEffect(() => {
        setDraft({})
        setSaved(false)
      }, [revision])

      if (!state) {
        return h('div', { style: styles.root },
          h('div', { style: styles.note }, '当前页面没有提供这一行的配置表单；设置仍可通过 profile 的 cordis.patch.yml 修改。'),
        )
      }
      if (state.status === 'loading') return h('div', { style: styles.note }, '正在读取设置…')
      if (state.status === 'unavailable') return h('div', { style: styles.note }, '这个配置命名空间在本客户端不可用。')

      const values = Object.assign({}, state.value || {}, draft)
      const dirty = Object.keys(draft).length > 0
      const disabled = state.writable === false || busy

      const setValue = (key, value) => {
        setSaved(false)
        setError('')
        setDraft((current) => {
          const next = Object.assign({}, current)
          if (value === undefined) delete next[key]
          else next[key] = value
          return next
        })
      }

      const save = async () => {
        const ops = Object.keys(draft).map((key) => {
          const value = draft[key]
          return value === undefined ? { op: 'unset', path: [key] } : { op: 'set', path: [key], value }
        })
        if (ops.length === 0) return
        setBusy(true)
        setError('')
        try {
          const ok = await form.mutate(ops, revision)
          if (ok) {
            setDraft({})
            setSaved(true)
          } else {
            setError('宿主拒绝了这次写入（可能已被并发修改）。')
          }
        } catch (caught) {
          setError(String((caught && caught.message) || caught))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: styles.root },
        FIELDS.map((field) => h(Field, {
          key: field.key,
          field,
          value: values[field.key],
          disabled,
          onChange: (next) => setValue(field.key, next),
        })),
        h('div', { style: styles.footer },
          h('button', {
            type: 'button', disabled: disabled || !dirty, onClick: save,
            style: Object.assign({}, styles.button, (disabled || !dirty) ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
          }, busy ? '保存中…' : '保存'),
          dirty ? h('button', {
            type: 'button', disabled: busy, onClick: () => { setDraft({}); setError('') }, style: styles.buttonGhost,
          }, '还原') : null,
          error ? h('span', { style: styles.error }, error) : null,
          !error && saved ? h('span', { style: styles.note }, '已保存') : null,
          state.writable === false ? h('span', { style: styles.note }, '这个 profile 不允许写入。') : null,
        ),
      )
    }

    // -----------------------------------------------------------------------
    // Run panel: live workflow state for this session's run, read from the
    // client jobs service (no plugin-private wire is invented).
    // -----------------------------------------------------------------------
    const PANEL_ID = 'dynamic-workflow-run'
    /** Resolved client jobs service; filled by the deferred `inject(['jobs'])`. */
    let jobsService
    const watchRowsVia = (sessionId) => (jobsService ? jobsService.watchRows(sessionId) : () => undefined)
    const observeVia = (sessionId, id) => (jobsService ? jobsService.observe(sessionId, id) : () => undefined)
    const killVia = async (sessionId, id) => {
      if (!jobsService || typeof jobsService.kill !== 'function') return false
      const result = await jobsService.kill(sessionId, id)
      return Boolean(result && result.ok)
    }
    /** One-shot render probe, so the console proves the entry mounted. */
    let panelRendered = false
    const STATUS_LABEL = {
      running: '运行中',
      completed: '已完成',
      errored: '出错',
      stopped: '已停止',
      superseded: '已取代',
      killed: '已终止',
      requested: '已受理',
    }

    function statusColor(status) {
      if (status === 'completed') return '#2e9e5b'
      if (status === 'errored') return COLORS.danger
      if (status === 'running') return COLORS.accent
      return COLORS.muted
    }

    /**
     * Split the tagged job lines the Host writes into panel sections. The Host
     * is the only writer, so the format is a private contract of this bundle.
     */
    function parseJobText(text) {
      const phases = []
      const agents = new Map()
      const artifacts = []
      const presets = []
      const reports = []
      const logs = []
      for (const raw of String(text || '').split('\n')) {
        const line = raw.trim()
        if (line === '') continue
        if (line.startsWith('[manifest] ')) {
          for (const name of line.slice(11).split('|')) if (name.trim() !== '') phases.push(name.trim())
          continue
        }
        if (line.startsWith('[phase] ')) {
          const name = line.slice(8).trim()
          if (name !== '' && phases.indexOf(name) === -1) phases.push(name)
          continue
        }
        if (line.startsWith('[agent] ')) {
          const rest = line.slice(8).trim()
          const space = rest.lastIndexOf(' ')
          if (space > 0) agents.set(rest.slice(0, space), rest.slice(space + 1))
          else agents.set(rest, 'idle')
          continue
        }
        if (line.startsWith('[artifact] ')) { artifacts.push(line.slice(11).trim()); continue }
        if (line.startsWith('[preset] ')) { presets.push(line.slice(9).trim()); continue }
        if (line.startsWith('[report]')) { reports.push(line.slice(8).trim()); continue }
        logs.push(line)
      }
      return {
        phases,
        agents: [...agents.entries()].map(([name, state]) => ({ name, state })),
        artifacts,
        presets,
        reports,
        logs,
      }
    }

    const panelStyles = {
      pill: {
        display: 'inline-flex', alignItems: 'center', gap: '6px', maxWidth: '260px',
        padding: '3px 8px', borderRadius: '999px', border: `1px solid ${COLORS.line}`,
        background: 'transparent', color: COLORS.text, cursor: 'pointer', fontSize: '12px',
        overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
      },
      dot: { width: '7px', height: '7px', borderRadius: '50%', flex: '0 0 auto' },
      backdrop: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.10)', zIndex: 9998 },
      sheet: {
        position: 'fixed', bottom: '112px', right: '16px', width: '340px', maxHeight: '60vh', overflow: 'auto',
        zIndex: 9999, background: 'var(--dsw-alias-surface-0, #fff)', color: COLORS.text,
        border: `1px solid ${COLORS.line}`, borderRadius: '10px', padding: '12px',
        boxShadow: '0 8px 28px rgba(0,0,0,0.18)', fontSize: '12px', lineHeight: '1.5',
      },
      sheetHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' },
      section: { marginTop: '10px' },
      sectionTitle: { color: COLORS.muted, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '4px' },
      row: { display: 'flex', alignItems: 'center', gap: '6px', padding: '2px 0' },
      chip: {
        display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '1px 7px', borderRadius: '999px',
        border: `1px solid ${COLORS.line}`, fontSize: '11px', margin: '0 4px 4px 0',
      },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '11px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      close: { border: 'none', background: 'transparent', color: COLORS.muted, cursor: 'pointer', fontSize: '14px', lineHeight: 1 },
    }

    function phaseIndex(phases, progress) {
      if (!progress) return -1
      return phases.indexOf(progress)
    }

    let createPortal
    try {
      const reactDom = require('react-dom')
      createPortal = reactDom && reactDom.createPortal
    } catch {
      createPortal = undefined
    }

    function useJobsSnapshot(source) {
      const [snapshot, setSnapshot] = React.useState(() => (source && typeof source.getSnapshot === 'function' ? source.getSnapshot() : { rows: {}, observed: {} }))
      React.useEffect(() => {
        if (!source || typeof source.subscribe !== 'function') return undefined
        return source.subscribe(() => setSnapshot(source.getSnapshot()))
      }, [source])
      return snapshot
    }

    function PanelBody(props) {
      const source = props.jobsSource || (jobsService && jobsService.state)
      const snapshot = useJobsSnapshot(source)
      const rowsBySession = (snapshot && snapshot.rows) || {}
      const observedById = (snapshot && snapshot.observed) || {}
      const sessionId = props.sessionId || (props.session && (props.session.id || props.session.sessionId))
      const [open, setOpen] = React.useState(false)
      const watched = Object.keys(rowsBySession)
      const allRows = []
      for (const id of watched) for (const row of rowsBySession[id] || []) allRows.push(row)
      const isOurs = (row) => row.kind === 'workflow' && String(row.label || '').indexOf('动态工作流') !== -1
      const scopedRows = (sessionId ? rowsBySession[sessionId] || [] : []).filter(isOurs)
      // The native job list keeps this session's roster open, so a workflow job
      // is visible even when this slot never learns its session id.
      const rows = scopedRows.length > 0 ? scopedRows : allRows.filter(isOurs)
      if (!panelRendered) {
        panelRendered = true
        const kinds = []
        for (const row of allRows) if (kinds.indexOf(row.kind) === -1) kinds.push(row.kind)
        console.info(
          '[dynamic-workflow] panel session=' + String(sessionId) + ' props=' + Object.keys(props).join(',') +
          ' watched=' + watched.join('|') +
          ' rows=' + String(allRows.length) + ' workflowRows=' + String(rows.length) + ' kinds=' + kinds.join(','),
        )
      }
      const running = rows.filter((row) => row.status === 'running')
      const active = running.length > 0 ? running[running.length - 1] : rows[rows.length - 1]

      React.useEffect(() => {
        if (!sessionId || typeof props.watchRows !== 'function') return undefined
        return (props.watchRows || watchRowsVia)(sessionId)
      }, [sessionId])
      React.useEffect(() => {
        if (!sessionId || !active || typeof props.observe !== 'function') return undefined
        return (props.observe || observeVia)(sessionId, active.id)
      }, [sessionId, active && active.id])

      if (!active) {
        const idle = h('button', {
          type: 'button',
          style: Object.assign({}, panelStyles.pill, { padding: '1px 7px', opacity: 0.85 }),
          'aria-label': '动态工作流（本会话暂无运行）',
          title: '动态工作流：本会话暂无运行',
          onClick: () => setOpen((value) => !value),
        },
          h('span', { style: Object.assign({}, panelStyles.dot, { background: COLORS.muted }) }),
          h('span', null, '动态工作流'),
          h('span', { style: { color: COLORS.muted } }, ' · 待运行'),
        )
        if (!open) return idle
        const hint = h('div', { style: Object.assign({}, panelStyles.sheet, { maxHeight: '160px' }), role: 'dialog', 'aria-label': '动态工作流' },
          h('div', { style: panelStyles.sheetHead },
            h('strong', { style: { fontSize: '13px' } }, '动态工作流'),
            h('button', { type: 'button', style: panelStyles.close, onClick: () => setOpen(false), 'aria-label': '关闭' }, '✕'),
          ),
          h('div', { style: { color: COLORS.muted } }, '本会话暂无工作流运行。用 /workflow 发起一次，运行中的 phase、子代理、条目与产物会显示在这里。'),
        )
        const idleLayer = h('div', null, h('div', { style: panelStyles.backdrop, onClick: () => setOpen(false) }), hint)
        return h(React.Fragment, null, idle, createPortal ? createPortal(idleLayer, document.body) : hint)
      }

      const observed = (observedById[active.id] && observedById[active.id].text) || ''
      const parsed = parseJobText(observed)
      const current = active.progress || ''
      const index = phaseIndex(parsed.phases, current)
      const statusText = active.status === 'running' ? (current || '运行中') : (STATUS_LABEL[active.status] || active.status)

      const pill = h('button', {
        type: 'button',
        style: panelStyles.pill,
        'aria-label': '动态工作流运行面板',
        'aria-expanded': open,
        onClick: () => setOpen((value) => !value),
        title: active.label,
      },
        h('span', { style: Object.assign({}, panelStyles.dot, { background: statusColor(active.status) }) }),
        h('span', null, '动态工作流'),
        h('span', { style: { color: COLORS.muted } }, ' · ' + statusText),
      )

      if (!open) return pill

      const sections = []
      if (parsed.phases.length > 0) {
        sections.push(h('div', { key: 'phases', style: panelStyles.section },
          h('div', { style: panelStyles.sectionTitle }, 'phase 进度'),
          parsed.phases.map((name, position) => {
            const done = index >= 0 ? position < index : active.status === 'completed'
            const here = index === position
            return h('div', { key: 'phase-' + position, style: panelStyles.row },
              h('span', { style: { color: here ? COLORS.accent : done ? '#2e9e5b' : COLORS.muted } }, here ? '▶' : done ? '✓' : '○'),
              h('span', null, name),
            )
          }),
        ))
      }
      if (parsed.agents.length > 0) {
        sections.push(h('div', { key: 'agents', style: panelStyles.section },
          h('div', { style: panelStyles.sectionTitle }, '子代理'),
          h('div', null, parsed.agents.map((agent) => h('span', { key: agent.name, style: panelStyles.chip },
            h('span', { style: Object.assign({}, panelStyles.dot, { background: agent.state === 'busy' ? COLORS.accent : COLORS.muted }) }),
            agent.name,
            h('span', { style: { color: COLORS.muted } }, ' · ' + agent.state),
          ))),
        ))
      }
      if (parsed.artifacts.length > 0) {
        sections.push(h('div', { key: 'artifacts', style: panelStyles.section },
          h('div', { style: panelStyles.sectionTitle }, 'artifact'),
          parsed.artifacts.map((line, position) => h('div', { key: 'artifact-' + position, style: Object.assign({}, panelStyles.row, panelStyles.mono) }, line)),
        ))
      }
      if (parsed.presets.length > 0) {
        sections.push(h('div', { key: 'presets', style: panelStyles.section },
          h('div', { style: panelStyles.sectionTitle }, '仪表盘'),
          parsed.presets.map((line, position) => h('div', { key: 'preset-' + position, style: Object.assign({}, panelStyles.row, panelStyles.mono) }, line)),
        ))
      }
      if (parsed.reports.length > 0) {
        sections.push(h('div', { key: 'reports', style: panelStyles.section },
          h('div', { style: panelStyles.sectionTitle }, '条目（' + parsed.reports.length + '）'),
          parsed.reports.slice(-5).map((line, position) => h('div', { key: 'report-' + position, style: Object.assign({}, panelStyles.row, panelStyles.mono) }, line)),
        ))
      }
      if (parsed.logs.length > 0) {
        sections.push(h('div', { key: 'logs', style: panelStyles.section },
          h('div', { style: panelStyles.sectionTitle }, 'log'),
          h('div', { style: panelStyles.mono }, parsed.logs.slice(-12).join('\n')),
        ))
      }

      const stop = active.status === 'running'
        ? h('button', {
            type: 'button',
            style: Object.assign({}, panelStyles.chip, { cursor: 'pointer', background: 'transparent', color: COLORS.danger }),
            onClick: async () => {
              try {
                await (props.killJob || killVia)(sessionId, active.id)
              } catch (error) {
                console.error('[dynamic-workflow] stop failed', error)
              }
            },
          }, '停止')
        : null
      const sheet = h('div', { style: panelStyles.sheet, role: 'dialog', 'aria-label': '动态工作流运行面板' },
        h('div', { style: panelStyles.sheetHead },
          h('strong', { style: { fontSize: '13px' } }, String(active.label || '动态工作流')),
          h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center' } }, stop,
            h('button', { type: 'button', style: panelStyles.close, onClick: () => setOpen(false), 'aria-label': '关闭' }, '✕'),
          ),
        ),
        h('div', { style: Object.assign({}, panelStyles.row, { color: statusColor(active.status) }) },
          h('span', { style: Object.assign({}, panelStyles.dot, { background: statusColor(active.status) }) }),
          STATUS_LABEL[active.status] || active.status,
          active.detail ? h('span', { style: { color: COLORS.muted } }, ' · ' + active.detail) : null,
        ),
        ...sections,
      )
      const overlay = h('div', { style: panelStyles.backdrop, onClick: () => setOpen(false) })
      const layer = h('div', null, overlay, sheet)
      if (createPortal) return h(React.Fragment, null, pill, createPortal(layer, document.body))
      return h('div', { style: { position: 'relative' } }, pill, h('div', { style: { position: 'absolute', top: '28px', right: 0, zIndex: 50 } }, sheet))
    }

    /**
     * Slot entry with a containment boundary: a crash inside the panel must not
     * take the composer dock (or the whole header band) down with it.
     */
    function RunPanel(props) {
      try {
        return PanelBody(props)
      } catch (error) {
        console.error('[dynamic-workflow] panel crashed', error)
        return h('span', { style: { fontSize: '12px', color: COLORS.danger } }, '动态工作流 · 渲染错误')
      }
    }

    /** Register every contribution; kept out of `apply` so a throw is contained. */
    function boot(ctx) {
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_KEY,
        }, SettingsPanel))

        // The run panel rides the client jobs service; a profile without it
        // keeps the settings panel and loses only the strip.
        // The client jobs service is only visible through a declared injection;
        // `ctx.get` does not expose it. Attaching late keeps the settings panel
        // alive in profiles that do not ship the jobs roster.
        let attached = false
        const attach = (service) => {
          if (attached) return
          attached = true
          jobsService = service
          console.info(
            '[dynamic-workflow] jobs service attached hasJobs=' + String(Boolean(service)) +
            ' canWatch=' + String(Boolean(service && typeof service.watchRows === 'function')) +
            ' hasState=' + String(Boolean(service && service.state)),
          )
        }
        if (typeof ctx.inject === 'function') {
          try {
            ctx.inject(['jobs'], (inner) => attach(inner.jobs))
          } catch (error) {
            console.error('[dynamic-workflow] jobs injection failed', error)
            attach(undefined)
          }
        } else {
          try {
            attach(ctx.jobs)
          } catch (error) {
            console.error('[dynamic-workflow] jobs access failed', error)
            attach(undefined)
          }
        }
        console.info('[dynamic-workflow] client loaded')

        // The dock entry registers even when the jobs service is absent, so the
        // marker doubles as a probe for slot registration itself.
        try {
          ctx.slots.inject('conversation.composer.dock', () => {
            console.info('[dynamic-workflow] dock entry registering')
            return ctx.slots.register({
              name: 'conversation.composer.dock',
              id: PANEL_ID,
              order: 1,
              inject: () => ({
                watchRows: watchRowsVia,
                observe: observeVia,
                killJob: killVia,
              }),
            }, RunPanel)
          })
        } catch (error) {
          console.error('[dynamic-workflow] dock registration failed', error)
        }
    }

    return {
      inject: ['slots'],
      // Test seam: the parsing contract is unit-tested without a browser.
      __parseJobText: parseJobText,
      apply(ctx) {
        console.info('[dynamic-workflow] apply start')
        try {
          boot(ctx)
        } catch (error) {
          console.error('[dynamic-workflow] apply failed', error)
        }
      },
    }
  },
})
