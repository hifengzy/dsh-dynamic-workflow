/**
 * Client half: the settings panel for this bundle's row on the Plugins page.
 *
 * The Host half owns every behaviour; this module only renders the row's
 * configuration entry (`plugins.row.config`, keyed by `<package>#<row id>`) and
 * writes through the form the page hands it, so no Host RPC is invented here.
 */
window.__ModuleLoader__.load({
  id: 'dsh-dynamic-workflow',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ROW_KEY = 'dsh-dynamic-workflow#dynamic-workflow'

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
    // client jobs service (no plugin-private wire is invented). The strip and
    // its popover reuse the Web UI's own primitives and theme tokens so they
    // read exactly like the native composer readings around them.
    // -----------------------------------------------------------------------
    const PANEL_ID = 'dynamic-workflow-run'
    /** Resolved client jobs service; filled by the deferred `inject(['jobs'])`. */
    let jobsService
    /** Right-sidebar navigation service, resolved lazily so previews are optional. */
    let sidebarService
    function openArtifact(sessionId, artifactPath) {
      try {
        if (!sidebarService || typeof sidebarService.openResource !== 'function') return false
        sidebarService.openResource('dsh-resource://file/session/' + String(sessionId) + '/' + artifactPath)
        return true
      } catch (error) {
        console.error('[dynamic-workflow] open artifact failed', error)
        return false
      }
    }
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
      stopping: '停止中',
      completed: '已完成',
      failed: '出错',
      errored: '出错',
      stopped: '已停止',
      superseded: '已取代',
      killed: '已终止',
      requested: '已受理',
    }

    /**
     * The Web UI's shared primitives are platform seeds: resolving them here
     * keeps the strip on the native surfaces instead of a lookalike. A profile
     * without them still renders a plain fallback.
     */
    let webUi = {}
    try {
      webUi = require('@deepseek-ai/dsh-client-ui-primitives') || {}
    } catch {
      webUi = {}
    }
    const NativeStateDot = webUi.StateDot
    const NativeTooltip = webUi.Tooltip
    const NativeMenuSurface = webUi.MenuSurface
    const NativeIconLayers = webUi.IconLayersOutlineRegular

    /** Native state-marker vocabulary for one run status. */
    function dotState(status) {
      switch (status) {
        case 'completed': return 'done'
        case 'failed':
        case 'errored': return 'error'
        case 'stopping':
        case 'stopped':
        case 'killed':
        case 'superseded': return 'warning'
        case 'running':
        case 'requested': return 'ongoing'
        default: return 'idle'
      }
    }

    /** The run name the Host writes as `工作流 · <name>`, with either prefix accepted. */
    function runName(label) {
      const text = String(label || '').trim()
      return text.replace(/^(?:动态工作流|工作流)\s*·\s*/, '') || '工作流'
    }

    /** Native dot when the primitive is present, a token-colored span otherwise. */
    function stateDot(state, size, className) {
      if (NativeStateDot) {
        const props = { state, size, className }
        if (size === undefined) delete props.size
        if (className === undefined) delete props.className
        return h(NativeStateDot, props)
      }
      return h('span', {
        className: 'dsh-dw-dot' + (className ? ' ' + className : ''),
        'data-state': state,
        'aria-hidden': true,
      })
    }

    /** Native tooltip wrapping one trigger; a plain child when the primitive is absent. */
    function withTooltip(label, child, disabled) {
      if (!NativeTooltip) return child
      return h(NativeTooltip, {
        label, side: 'top', portal: true, delayMs: 200, onlyWhenClipped: true, disabled,
      }, child)
    }

    /**
     * The strip + popover skin. Values mirror the native composer pill
     * (StatsPills.module.css) and the native anchored menu/dialog surfaces
     * (stat-dialog.module.css, MenuSurface, JobListAction.module.css).
     */
    const PANEL_CSS = `
      .dsh-dw-anchor{display:inline-flex;min-width:0;max-width:100%;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px))}
      .dsh-dw-pill{display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;max-width:100%;min-width:0;min-height:22px;overflow:hidden;padding:1px 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-variant-numeric:tabular-nums;line-height:inherit;white-space:nowrap;cursor:pointer}
      .dsh-dw-pill-label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
      .dsh-dw-pill-sep{flex:none;color:var(--dsw-alias-separator-primary)}
      .dsh-dw-pill-status{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
      .dsh-dw-pill:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
      .dsh-dw-pill[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
      @media (hover:hover){.dsh-dw-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
      .dsh-dw-dot{display:inline-block;flex:none;width:7px;height:7px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-state-idle-primary)}
      .dsh-dw-dot[data-state="ongoing"]{background:var(--dsw-alias-state-business-primary)}
      .dsh-dw-dot[data-state="done"]{background:var(--dsw-alias-state-success-primary)}
      .dsh-dw-dot[data-state="warning"]{background:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-dot[data-state="error"]{background:var(--dsw-alias-state-error-primary)}
      .dsh-dw-menu{position:fixed;z-index:1100;box-sizing:border-box;width:max-content;min-width:min(300px,calc(100vw - 24px));max-width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 12px - max(12px,var(--dsh-frame-overlay-top,12px)));padding:16px;overflow-x:hidden;overflow-y:auto;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:default;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:max(12px,calc(anchor(top) + 8px));left:max(12px,anchor(left));right:12px;position-try-fallbacks:--dsh-dw-window,--dsh-dw-below,--dsh-dw-wide-below,--dsh-dw-tall,--dsh-dw-viewport;align-self:end;justify-self:start;height:fit-content;min-height:0;margin:0}
      .dsh-dw-menu[data-fallback="true"]{border:.5px solid var(--dsw-alias-border-l1)}
      .dsh-dw-fallback{position:absolute;right:0;bottom:calc(100% + 8px);z-index:50}
      .dsh-dw-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:8px;color:var(--dsw-alias-label-primary);font-weight:500}
      .dsh-dw-title{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:12px;line-height:18px}
      .dsh-dw-title svg{width:14px;height:14px;flex:none}
      .dsh-dw-head-tail{display:inline-flex;flex:none;align-items:center;gap:8px}
      .dsh-dw-head-status{display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-label-primary);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}
      .dsh-dw-run{margin:-2px 0 6px;overflow:hidden;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-rule{margin-bottom:10px;border-top:.5px solid var(--dsw-alias-border-l2)}
      .dsh-dw-section{margin-top:14px}
      .dsh-dw-section-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:400;line-height:16px}
      .dsh-dw-count{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
      .dsh-dw-row{display:flex;align-items:center;gap:8px;min-height:26px;color:var(--dsw-alias-label-secondary)}
      .dsh-dw-row-main{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-row-tail{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;white-space:nowrap}
      .dsh-dw-kind{flex:none;padding:0 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-fill-l2);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px}
      .dsh-dw-badge{flex:none;padding:0 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-size:10px;line-height:16px}
      .dsh-dw-action{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:24px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:16px;cursor:pointer}
      .dsh-dw-action:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
      .dsh-dw-action[disabled]{opacity:.4;cursor:default}
      @media (hover:hover){.dsh-dw-action:hover:not([disabled]){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
      .dsh-dw-action-danger{color:var(--dsw-alias-state-error-primary)}
      @media (hover:hover){.dsh-dw-action-danger:hover:not([disabled]){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}}
      .dsh-dw-notice{display:flex;align-items:center;gap:6px;margin-bottom:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-artifact{margin-bottom:6px;padding:7px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-fill-l1)}
      .dsh-dw-artifact-line{display:flex;align-items:center;gap:6px;min-width:0}
      .dsh-dw-artifact-id{overflow:hidden;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-mono);font-size:11px;line-height:17px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-artifact-meta{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-path{margin-top:2px;overflow-wrap:anywhere;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:15px}
      .dsh-dw-artifact-actions{display:flex;gap:4px;margin-top:4px}
      .dsh-dw-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:6px}
      .dsh-dw-metric{padding:6px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-fill-l1)}
      .dsh-dw-metric-value{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:500;line-height:20px;font-variant-numeric:tabular-nums}
      .dsh-dw-metric-label{margin-top:1px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-table-wrap{overflow-x:auto;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-table{width:100%;border-collapse:collapse;font-size:11px;line-height:17px}
      .dsh-dw-table th{padding:3px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-weight:400;text-align:left}
      .dsh-dw-table td{padding:3px 6px;border-bottom:.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;vertical-align:top}
      .dsh-dw-board{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px}
      .dsh-dw-board-column{flex:0 0 104px;padding:5px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-fill-l1)}
      .dsh-dw-board-head{margin-bottom:4px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-card{margin-bottom:4px;padding:3px 5px;border-radius:var(--dsw-radius-sm);background:var(--dsw-specific-menu);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-preset{margin-bottom:10px}
      .dsh-dw-preset:last-child{margin-bottom:0}
      .dsh-dw-preset-head{display:flex;align-items:center;gap:6px;margin-bottom:4px;color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:500;line-height:16px}
      .dsh-dw-preset-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-mono{overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono);font-size:10px;line-height:16px;white-space:pre-wrap;word-break:break-word}
      .dsh-dw-log{max-height:180px;margin:0;overflow:auto;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-empty{max-width:268px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
      @position-try --dsh-dw-window{position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:12px;left:12px;right:12px;margin:0;align-self:safe end;justify-self:safe end}
      @position-try --dsh-dw-below{top:max(12px,calc(anchor(bottom) + 8px));bottom:12px;align-self:start}
      @position-try --dsh-dw-wide-below{top:max(12px,calc(anchor(bottom) + 8px));bottom:12px;left:12px;right:12px;align-self:start;justify-self:safe end}
      @position-try --dsh-dw-tall{position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:12px;left:max(12px,anchor(left));right:12px;margin:0;align-self:safe start;justify-self:start}
      @position-try --dsh-dw-viewport{position-area:none;inset:max(12px,var(--dsh-frame-overlay-top,12px)) 12px 12px;margin:0;align-self:safe start;justify-self:safe end}
    `

    /** Component-local stylesheet: unmounting the strip removes it with it. */
    function PanelStyle() {
      return h('style', { 'data-plugin': 'dsh-dynamic-workflow' }, PANEL_CSS)
    }

    /**
     * Native dialog seat: CSS-anchored popover state, outside-pointer/click and
     * Escape dismissal, mirroring the Web UI's stat dialog and job menu.
     */
    function useDockDialog(sessionKey) {
      const [open, setOpen] = React.useState(false)
      const rootRef = React.useRef ? React.useRef(null) : { current: null }
      const panelRef = React.useRef ? React.useRef(null) : { current: null }
      const rawId = React.useId ? React.useId() : 'fallback'
      const anchorName = '--dsh-dw-' + String(rawId).replace(/:/g, '')
      React.useEffect(() => { setOpen(false) }, [sessionKey])
      React.useEffect(() => {
        if (!open) return undefined
        const contains = (node) => Boolean(node && (
          (rootRef.current && rootRef.current.contains && rootRef.current.contains(node)) ||
          (panelRef.current && panelRef.current.contains && panelRef.current.contains(node))
        ))
        const closeOutside = (event) => { if (!contains(event.target)) setOpen(false) }
        const closeOnEscape = (event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          setOpen(false)
          const trigger = rootRef.current && rootRef.current.querySelector ? rootRef.current.querySelector('button') : null
          if (trigger && typeof trigger.focus === 'function') trigger.focus()
        }
        document.addEventListener('pointerdown', closeOutside, true)
        document.addEventListener('click', closeOutside, true)
        document.addEventListener('keydown', closeOnEscape)
        return () => {
          document.removeEventListener('pointerdown', closeOutside, true)
          document.removeEventListener('click', closeOutside, true)
          document.removeEventListener('keydown', closeOnEscape)
        }
      }, [open])
      return { open, setOpen, rootRef, panelRef, anchorName }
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
      let provider = ''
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
        if (line.startsWith('[artifact] ')) { artifacts.push(parseArtifactLine(line.slice(11).trim())); continue }
        if (line.startsWith('[preset] ')) {
          const rest = line.slice(9).trim()
          const first = rest.indexOf(' ')
          const second = first >= 0 ? rest.indexOf(' ', first + 1) : -1
          const id = first >= 0 ? rest.slice(0, first) : rest
          const kind = second >= 0 ? rest.slice(first + 1, second) : first >= 0 ? rest.slice(first + 1) : ''
          const specText = second >= 0 ? rest.slice(second + 1) : ''
          let spec
          try {
            spec = specText === '' ? undefined : JSON.parse(specText)
          } catch {
            spec = undefined
          }
          presets.push({ id, kind, spec, raw: rest })
          continue
        }
        if (line.startsWith('[provider] ')) { provider = line.slice(11).trim(); continue }
        if (line.startsWith('[report] ')) {
          const rest = line.slice(9).trim()
          const space = rest.indexOf(' ')
          const tag = space >= 0 ? rest.slice(0, space) : '-'
          const itemText = space >= 0 ? rest.slice(space + 1) : ''
          let item
          try {
            item = JSON.parse(itemText)
          } catch {
            item = itemText
          }
          reports.push({ tag, item, raw: itemText })
          continue
        }
        logs.push(line)
      }
      return {
        phases,
        agents: [...agents.entries()].map(([name, state]) => ({ name, state })),
        artifacts,
        presets,
        reports,
        provider,
        logs,
      }
    }

    let createPortal
    try {
      const reactDom = require('react-dom')
      createPortal = reactDom && reactDom.createPortal
    } catch {
      createPortal = undefined
    }

    /**
     * `[artifact] id kind vN <primary 0|1> <bytes> <encoded artifactPath> <title…>`
     * — the Host writes a fixed prefix so a title with spaces stays unambiguous.
     */
    function parseArtifactLine(text) {
      const parts = text.split(' ')
      const id = parts[0] || ''
      const kind = parts[1] || ''
      const version = (parts[2] || '').replace(/^v/, '')
      const primary = parts[3] === '1'
      const bytes = Number(parts[4] || 0) || 0
      let artifactPath = ''
      try {
        artifactPath = parts[5] ? decodeURIComponent(parts[5]) : ''
      } catch {
        artifactPath = parts[5] || ''
      }
      const title = parts.slice(6).join(' ').trim()
      return { id, kind, version, primary, bytes, title, artifactPath, raw: text }
    }

    /** Read a dot path from a reported item (`timing.after`). */
    function fieldValue(item, field) {
      if (item === null || typeof item !== 'object') return undefined
      let cursor = item
      for (const key of String(field).split('.')) {
        if (cursor === null || typeof cursor !== 'object') return undefined
        cursor = cursor[key]
      }
      return cursor
    }

    function displayValue(value, unit) {
      if (value === undefined) return '—'
      if (value === null) return 'null'
      if (typeof value === 'number') return unit ? `${Number(value.toFixed(3))}${unit}` : String(Number(value.toFixed(3)))
      if (typeof value === 'object') return JSON.stringify(value)
      return unit ? `${String(value)}${unit}` : String(value)
    }

    function phaseIndex(phases, progress) {
      if (!progress) return -1
      return phases.indexOf(progress)
    }

    /**
     * Fold report items tagged with one preset into the shape its spec draws:
     * metrics read the latest item that has the field, tables/boards key rows,
     * charts collect numeric points. Unknown specs degrade to a raw list.
     */
    function presetData(preset, reports) {
      const items = []
      for (const report of reports) {
        if (report.tag !== preset.id) continue
        items.push(report.item)
      }
      const spec = preset.spec && typeof preset.spec === 'object' ? preset.spec : {}
      const data = { items, kind: preset.kind, spec, metrics: [], rows: [], columns: [], points: [] }
      if (preset.kind === 'metrics' && Array.isArray(spec.metrics)) {
        for (const field of spec.metrics) {
          let latest
          for (const item of items) {
            const value = fieldValue(item, field.field)
            if (value !== undefined) latest = value
          }
          data.metrics.push({ label: field.label || field.field, value: latest, unit: field.unit })
        }
        return data
      }
      if (preset.kind === 'table' && Array.isArray(spec.columns)) {
        data.columns = spec.columns
        const rows = []
        const byKey = new Map()
        for (const item of items) {
          const key = spec.key === undefined ? undefined : fieldValue(item, spec.key)
          const row = { item, key: key === undefined ? undefined : String(key), cells: spec.columns.map((column) => fieldValue(item, column.field)) }
          if (row.key !== undefined && byKey.has(row.key)) {
            rows[byKey.get(row.key)] = row
          } else {
            if (row.key !== undefined) byKey.set(row.key, rows.length)
            rows.push(row)
          }
        }
        data.rows = rows.slice(-50)
        return data
      }
      if (preset.kind === 'board') {
        const columns = Array.isArray(spec.columns) ? spec.columns : []
        const cards = new Map()
        for (const item of items) {
          const key = String(fieldValue(item, spec.key) ?? '')
          const status = String(fieldValue(item, spec.status) ?? '')
          const title = spec.cardTitle === undefined ? key : displayValue(fieldValue(item, spec.cardTitle))
          cards.set(key, { key, title, status })
        }
        data.columns = columns.map((name) => ({
          name,
          cards: [...cards.values()].filter((card) => card.status === name),
        }))
        const other = [...cards.values()].filter((card) => columns.indexOf(card.status) === -1)
        if (other.length > 0) data.columns.push({ name: '其他', cards: other })
        return data
      }
      if (preset.kind === 'chart') {
        const xs = []
        const series = Array.isArray(spec.y) ? spec.y : spec.y === undefined ? [] : [spec.y]
        for (const item of items) {
          const x = Number(fieldValue(item, spec.x && spec.x.field))
          if (!Number.isFinite(x)) continue
          xs.push(x)
          for (const field of series) {
            const y = Number(fieldValue(item, field.field))
            data.points.push({ x, y: Number.isFinite(y) ? y : null, field: field.field })
          }
        }
        data.xMin = xs.length > 0 ? Math.min(...xs) : 0
        data.xMax = xs.length > 0 ? Math.max(...xs) : 1
        const ys = data.points.map((point) => point.y).filter((y) => y !== null)
        data.yMin = ys.length > 0 ? Math.min(...ys) : 0
        data.yMax = ys.length > 0 ? Math.max(...ys) : 1
        return data
      }
      return data
    }

    function useJobsSnapshot(source) {
      const [snapshot, setSnapshot] = React.useState(() => (source && typeof source.getSnapshot === 'function' ? source.getSnapshot() : { rows: {}, observed: {} }))
      React.useEffect(() => {
        if (!source || typeof source.subscribe !== 'function') return undefined
        return source.subscribe(() => setSnapshot(source.getSnapshot()))
      }, [source])
      return snapshot
    }

    /** Draw one declared preset from its tagged report items. */
    function renderPreset(preset, reports) {
      const data = presetData(preset, reports)
      const head = h('div', { className: 'dsh-dw-preset-head' },
        h('span', { className: 'dsh-dw-preset-title' }, data.spec.title || preset.id),
        h('span', { className: 'dsh-dw-kind' }, preset.kind),
      )
      let body
      if (data.metrics.length > 0) {
        body = h('div', { className: 'dsh-dw-metrics' }, data.metrics.map((metric) => h('div', { key: metric.label, className: 'dsh-dw-metric' },
          h('div', { className: 'dsh-dw-metric-value' }, displayValue(metric.value, metric.unit)),
          h('div', { className: 'dsh-dw-metric-label' }, metric.label),
        )))
      } else if (data.columns.length > 0 && preset.kind === 'table') {
        body = h('div', { className: 'dsh-dw-table-wrap' },
          h('table', { className: 'dsh-dw-table' },
            h('thead', null, h('tr', null, data.columns.map((column) => h('th', { key: column.field }, column.label || column.field)))),
            h('tbody', null, data.rows.map((row, position) => h('tr', { key: 'row-' + position },
              row.cells.map((cell, index) => h('td', { key: 'cell-' + index }, displayValue(cell, data.columns[index].unit))),
            ))),
          ),
        )
      } else if (data.columns.length > 0 && preset.kind === 'board') {
        body = h('div', { className: 'dsh-dw-board' }, data.columns.map((column) => h('div', { key: column.name, className: 'dsh-dw-board-column' },
          h('div', { className: 'dsh-dw-board-head' }, column.name + ' · ' + column.cards.length),
          column.cards.map((card) => h('div', { key: card.key, className: 'dsh-dw-card', title: card.key }, card.title)),
        )))
      } else if (preset.kind === 'chart' && data.points.length > 0) {
        const width = 300
        const height = 110
        const pad = 8
        const spanX = data.xMax - data.xMin || 1
        const spanY = data.yMax - data.yMin || 1
        const points = data.points.filter((point) => point.y !== null)
        const xOf = (value) => pad + ((value - data.xMin) / spanX) * (width - pad * 2)
        const yOf = (value) => height - pad - ((value - data.yMin) / spanY) * (height - pad * 2)
        const polyline = points.map((point) => xOf(point.x) + ',' + yOf(point.y)).join(' ')
        body = h('svg', { width, height, viewBox: '0 0 ' + width + ' ' + height, style: { display: 'block' } },
          h('polyline', { points: polyline, fill: 'none', stroke: 'var(--dsw-alias-state-business-primary)', strokeWidth: 1.5 }),
          points.map((point, position) => h('circle', { key: 'point-' + position, cx: xOf(point.x), cy: yOf(point.y), r: 2, fill: 'var(--dsw-alias-state-business-primary)' })),
        )
      } else {
        body = h('div', { className: 'dsh-dw-mono' }, data.items.map((item) => JSON.stringify(item)).join('\n') || '（暂无条目）')
      }
      return h('div', { key: 'preset-' + preset.id, className: 'dsh-dw-preset' }, head, body)
    }

    /** Stop action with the native pending posture; the row disappears when the job settles. */
    function StopButton({ onStop }) {
      const [pending, setPending] = React.useState(false)
      return h('button', {
        type: 'button',
        className: 'dsh-dw-action dsh-dw-action-danger',
        disabled: pending,
        onClick: () => {
          setPending(true)
          Promise.resolve()
            .then(onStop)
            .catch((error) => { console.error('[dynamic-workflow] stop failed', error) })
            .then(() => { setPending(false) })
        },
      }, pending ? '停止中…' : '停止')
    }

    function PanelBody(props) {
      const source = props.jobsSource || (jobsService && jobsService.state)
      const snapshot = useJobsSnapshot(source)
      const rowsBySession = (snapshot && snapshot.rows) || {}
      const observedById = (snapshot && snapshot.observed) || {}
      const sessionId = props.sessionId || (props.session && (props.session.id || props.session.sessionId))
      const dialog = useDockDialog(sessionId)
      const open = dialog.open
      const watched = Object.keys(rowsBySession)
      const allRows = []
      for (const id of watched) for (const row of rowsBySession[id] || []) allRows.push(row)
      const isOurs = (row) => row.kind === 'workflow' && /^(?:动态工作流|工作流)\s*·/.test(String(row.label || ''))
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

      const observed = active ? ((observedById[active.id] && observedById[active.id].text) || '') : ''
      const parsed = active ? parseJobText(observed) : { phases: [], agents: [], artifacts: [], presets: [], reports: [], provider: '', logs: [] }
      const current = active ? (active.progress || '') : ''
      const index = phaseIndex(parsed.phases, current)
      const statusText = !active
        ? '待运行'
        : active.status === 'running'
          ? (parsed.provider.indexOf('waiting') === 0 ? '等待 provider' : current || '运行中')
          : (STATUS_LABEL[active.status] || active.status)
      const state = active ? dotState(active.status) : 'idle'
      const accessibilityLabel = '工作流 · ' + statusText

      const triggerButton = h('button', {
        type: 'button',
        className: 'dsh-dw-pill',
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-label': accessibilityLabel,
        onClick: () => dialog.setOpen(!open),
      },
        stateDot(state, 10),
        h('span', { className: 'dsh-dw-pill-label' }, '工作流'),
        h('span', { className: 'dsh-dw-pill-sep', 'aria-hidden': true }, '·'),
        h('span', { className: 'dsh-dw-pill-status' }, statusText),
      )
      const trigger = h('span', {
        ref: dialog.rootRef,
        className: 'dsh-dw-anchor',
        style: { anchorName: dialog.anchorName },
      }, withTooltip(accessibilityLabel, triggerButton, open))

      const sections = []
      if (active) {
        if (parsed.provider !== '') {
          const waiting = parsed.provider.indexOf('waiting') === 0
          sections.push(h('div', { key: 'provider', className: 'dsh-dw-notice' },
            stateDot(waiting ? 'warning' : 'done', 10),
            waiting ? '等待 provider（无需行动，恢复后自动继续）' : 'provider 已恢复',
          ))
        }
        if (parsed.phases.length > 0) {
          sections.push(h('section', { key: 'phases', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' },
              h('span', null, 'phase 进度'),
              h('span', { className: 'dsh-dw-count' }, String(parsed.phases.length)),
            ),
            parsed.phases.map((name, position) => {
              const done = index >= 0 ? position < index : active.status === 'completed'
              const here = index === position
              return h('div', { key: 'phase-' + position, className: 'dsh-dw-row' },
                stateDot(here ? 'ongoing' : done ? 'done' : 'idle', 10),
                h('span', { className: 'dsh-dw-row-main' }, name),
                h('span', { className: 'dsh-dw-row-tail' }, here ? '进行中' : done ? '已完成' : '待执行'),
              )
            }),
          ))
        }
        if (parsed.agents.length > 0) {
          sections.push(h('section', { key: 'agents', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' },
              h('span', null, '子代理'),
              h('span', { className: 'dsh-dw-count' }, String(parsed.agents.length)),
            ),
            parsed.agents.map((agent) => h('div', { key: agent.name, className: 'dsh-dw-row' },
              stateDot(agent.state === 'busy' ? 'ongoing' : 'done', 10),
              h('span', { className: 'dsh-dw-row-main' }, agent.name),
              h('span', { className: 'dsh-dw-row-tail' }, agent.state === 'busy' ? '运行中' : '空闲'),
            )),
          ))
        }
        if (parsed.artifacts.length > 0) {
          sections.push(h('section', { key: 'artifacts', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' },
              h('span', null, 'artifact'),
              h('span', { className: 'dsh-dw-count' }, String(parsed.artifacts.length)),
            ),
            parsed.artifacts.map((artifact, position) => {
              const path = artifact.artifactPath
              return h('div', { key: 'artifact-' + position, className: 'dsh-dw-artifact' },
                h('div', { className: 'dsh-dw-artifact-line' },
                  h('span', { className: 'dsh-dw-kind' }, artifact.kind || 'artifact'),
                  h('span', { className: 'dsh-dw-artifact-id' }, artifact.id),
                  artifact.primary ? h('span', { className: 'dsh-dw-badge' }, 'primary') : null,
                ),
                h('div', { className: 'dsh-dw-artifact-meta' }, 'v' + artifact.version + ' · ' + artifact.bytes + 'B' + (artifact.title ? ' · ' + artifact.title : '')),
                path ? h('div', { className: 'dsh-dw-path', title: path }, path) : null,
                path ? h('div', { className: 'dsh-dw-artifact-actions' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-dw-action',
                    title: '在右侧栏预览：' + path,
                    onClick: () => openArtifact(sessionId, path),
                  }, '打开'),
                  h('button', {
                    type: 'button',
                    className: 'dsh-dw-action',
                    title: '复制路径：' + path,
                    onClick: () => {
                      try {
                        navigator.clipboard.writeText(path)
                      } catch (error) {
                        console.error('[dynamic-workflow] copy failed', error)
                      }
                    },
                  }, '复制路径'),
                ) : null,
              )
            }),
          ))
        }
        if (parsed.presets.length > 0) {
          sections.push(h('section', { key: 'presets', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' }, h('span', null, '仪表盘')),
            parsed.presets.map((preset) => renderPreset(preset, parsed.reports)),
          ))
        }
        if (parsed.reports.length > 0) {
          sections.push(h('section', { key: 'reports', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' },
              h('span', null, '条目'),
              h('span', { className: 'dsh-dw-count' }, String(parsed.reports.length)),
            ),
            parsed.reports.slice(-5).map((line, position) => h('div', { key: 'report-' + position, className: 'dsh-dw-mono' }, line.raw || JSON.stringify(line.item))),
          ))
        }
        if (parsed.logs.length > 0) {
          sections.push(h('section', { key: 'logs', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' }, h('span', null, 'log')),
            h('pre', { className: 'dsh-dw-mono dsh-dw-log' }, parsed.logs.slice(-12).join('\n')),
          ))
        }
      }

      const panel = h(NativeMenuSurface || 'div', {
        ref: dialog.panelRef,
        className: 'dsh-dw-menu',
        'data-fallback': NativeMenuSurface ? undefined : 'true',
        'data-status': active ? active.status : 'idle',
        role: 'dialog',
        'aria-label': '工作流运行面板',
        style: { positionAnchor: dialog.anchorName },
      },
        h('div', { className: 'dsh-dw-head' },
          h('span', { className: 'dsh-dw-title' },
            NativeIconLayers ? h(NativeIconLayers, { size: 14 }) : null,
            '工作流',
          ),
          h('span', { className: 'dsh-dw-head-tail' },
            active && active.status === 'running'
              ? h(StopButton, {
                  onStop: () => (props.killJob || killVia)(sessionId, active.id),
                })
              : null,
            h('span', { className: 'dsh-dw-head-status' },
              stateDot(state, 10),
              statusText,
            ),
          ),
        ),
        active ? h('div', { className: 'dsh-dw-run', title: String(active.label || '') }, runName(active.label)) : null,
        h('div', { className: 'dsh-dw-rule', 'aria-hidden': true }),
        active
          ? sections
          : h('div', { className: 'dsh-dw-empty' }, '本会话暂无工作流运行。用 /workflow 发起一次，运行中的 phase、子代理、条目与产物会显示在这里。'),
      )

      if (open) {
        if (createPortal) return h(React.Fragment, null, trigger, createPortal(panel, document.body))
        return h('div', { className: 'dsh-dw-anchor', style: { position: 'relative' } }, trigger, h('div', { className: 'dsh-dw-fallback' }, panel))
      }
      return trigger
    }

    /**
     * Slot entry with a containment boundary: a crash inside the panel must not
     * take the composer dock (or the whole header band) down with it.
     */
    function RunPanel(props) {
      try {
        return h(React.Fragment, null, PanelStyle(), PanelBody(props))
      } catch (error) {
        console.error('[dynamic-workflow] panel crashed', error)
        return h('span', { style: { fontSize: '12px', color: COLORS.danger } }, '工作流 · 渲染错误')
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
        if (typeof ctx.inject === 'function') {
          try {
            ctx.inject(['sidebarRight'], (inner) => {
              sidebarService = inner.sidebarRight
              console.info('[dynamic-workflow] sidebar service attached=' + String(Boolean(sidebarService)))
            })
          } catch (error) {
            console.error('[dynamic-workflow] sidebar injection failed', error)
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
              order: 2,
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
      // Test seam: the parsing/projection contracts are unit-tested without a browser.
      __parseJobText: parseJobText,
      __presetData: presetData,
      __parseArtifactLine: parseArtifactLine,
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
