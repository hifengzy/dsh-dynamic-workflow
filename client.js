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

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_KEY,
        }, SettingsPanel))
      },
    }
  },
})
