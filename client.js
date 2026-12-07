/**
 * Client half: the shared-form settings section on this bundle's Plugins page
 * (above `包含的组件`, not behind its row), the run panel, the rich
 * confirmation window, and the native `/workflow` command row.
 *
 * The Host owns runs and authoring. This module renders the Web-facing command
 * row because DSH only gives first-party Host commands a localized label,
 * alias and icon. An independent slash source supplies that face after the
 * session catalog confirms that the Host owns neither the name nor the entry.
 */
window.__ModuleLoader__.load({
  id: 'dsh-dynamic-workflow',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const WORKFLOW_DEFINITION_ID = 'dsh-dynamic-workflow'
    const WORKFLOW_COMMAND_NAME = 'workflow'
    const WORKFLOW_COMMAND_LABEL = '工作流'
    const WORKFLOW_COMMAND_DESCRIPTION = '用脚本编排子代理'
    const WORKFLOW_CATALOG_TIMEOUT_MS = 3000

    const COLORS = {
      text: 'var(--dsw-alias-text-1, inherit)',
      muted: 'var(--dsw-alias-text-3, #808080)',
      line: 'var(--dsw-alias-border-1, rgba(128,128,128,.35))',
      accent: 'var(--dsw-alias-brand-1, #4c7dff)',
      danger: 'var(--dsw-alias-danger-1, #d9534f)',
      surface: 'var(--dsw-alias-surface-1, transparent)',
    }

    /** Bundle page whose configuration section this client half fills. */
    const PACKAGE_NAME = 'dsh-dynamic-workflow'
    /** Settings namespaces this bundle can own: the ordinary entry id first, the package name as a fallback. */
    const CONFIG_NAMESPACES = ['dynamic-workflow', PACKAGE_NAME]

    /**
     * One editable setting. `kind` picks the native control the page renders:
     * a text input, a numeric input, a segmented control, or a switch.
     */
    const SETTINGS_FIELDS = [
      {
        key: 'commandName',
        kind: 'text',
        label: '斜杠命令名',
        hint: '小写字母、数字、下划线或短横线；默认 workflow。自定义名称会保留旧式斜杠命令，不显示原生行。重新启用插件后生效。',
        invalidLabel: '只能使用小写字母、数字、下划线或短横线。',
        placeholder: 'workflow',
      },
      {
        key: 'menuEntry',
        kind: 'choice',
        label: '命令菜单来源',
        hint: '自动：Web 显示图标 +「工作流」+ workflow 的原生行，其他宿主保留斜杠命令；原生行：优先 Web 原生行；旧式命令：始终用斜杠命令。重新启用插件后生效。',
        defaultValue: 'auto',
        options: [
          { value: 'auto', label: '自动' },
          { value: 'client', label: '原生行' },
          { value: 'host', label: '旧式命令' },
        ],
      },
      {
        key: 'confirmation',
        kind: 'choice',
        label: '确认方式',
        hint: '问题卡片：用宿主的问题卡片展示阶段图、命令集与脚本；对话确认：主 agent 在对话里征求同意；自动开始：不确认直接启动，仅用于调试。',
        defaultValue: 'dialog',
        options: [
          { value: 'dialog', label: '问题卡片' },
          { value: 'chat', label: '对话确认' },
          { value: 'auto', label: '自动开始' },
        ],
      },
      {
        key: 'maxConcurrency',
        kind: 'number',
        label: '子代理并发上限',
        hint: '同时在飞的模型会话数上限，范围 1–8。',
        invalidLabel: '请输入 1–8 的整数。',
        placeholder: '5',
      },
      {
        key: 'subagentModel',
        kind: 'text',
        label: '默认子代理模型',
        hint: 'provider/model 或裸模型 id；留空继承会话模型。',
        placeholder: '继承会话模型',
      },
      {
        key: 'notifyOnSettle',
        kind: 'boolean',
        label: '落定通知',
        hint: '运行结束时投递完成通知；后台 job 已通知时不重复。',
      },
      {
        key: 'authoringGate',
        kind: 'boolean',
        label: '作者合约门控',
        hint: '未加载作者合约时拒绝创作工具（PRD FR-301）。',
      },
    ]

    /** Native settings pages group fields under short headings; three groups stay scannable. */
    const SETTINGS_SECTIONS = [
      { title: '命令入口', keys: ['commandName', 'menuEntry'] },
      { title: '确认与执行', keys: ['confirmation', 'maxConcurrency', 'subagentModel'] },
      { title: '通知与门控', keys: ['notifyOnSettle', 'authoringGate'] },
    ]

    const SETTINGS_FIELD_BY_KEY = {}
    for (const field of SETTINGS_FIELDS) SETTINGS_FIELD_BY_KEY[field.key] = field

    /** Copy the shared native settings form renders around our fields. */
    const SETTINGS_FORM_LABELS = {
      unavailable: '配置表单当前不可用。',
      readOnly: '当前 profile 的设置为只读。',
      saveFailed: '宿主没有接受这些值，已保留供修改。',
      save: '保存',
      saving: '保存中…',
    }

    let workflowEntry

    function workflowDirective(request) {
      const value = typeof request === 'string'
        ? request
        : request === undefined || request === null
          ? ''
          : String(request)
      const goal = value.trim() === '' ? '（用户没有写需求；先用一句话问清要做什么，再继续。）' : value.trim()
      return [
        '用户通过 `/workflow` 触发了动态工作流。',
        '',
        `需求：${goal}`,
        '',
        '按以下顺序执行：',
        '1. 调用 `load_workflow_authoring` 加载作者合约。未加载时创作工具会拒绝执行。',
        '2. 依据合约 §2 设计子代理拓扑：彼此独立的条目并行（`map` 内 `agent()`），需要统一口径的打分/排序共享同一子代理；名字用会话语言、run 内唯一；凡能由命令裁决的检查用 `world.run` 读退出码。为每个 `phase()` 写一句话说明，并给 `create_workflow` 传 `purpose`。',
        '3. 用 `create_workflow` 提交脚本。第一次可内联 `script`；若返回编译诊断，编辑草稿文件后以 `path` 重新提交，不要重发全文。',
        '4. 编译干净后把确认载荷（任务概览、影响与权限、阶段计划、命令与脚本）给用户看，得到明确同意后才让运行开始；宿主提供问题卡片时会直接问你。用户选择「请求修改」时，按返回的修改意见编辑草稿后重新提交，不要启动运行。',
        '5. 运行在后台，完成会自动通知；不要轮询。运行中需要生长脚本时用 `fill_workflow_hole`，需要看现场时用 `get_workflow_run`。',
      ].join('\n')
    }

    /** Workflow glyph: two source nodes feeding one sink node. */
    function WorkflowCommandIcon({ size = 14 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('circle', { cx: 3.4, cy: 3.6, r: 1.5 }),
        h('circle', { cx: 12.6, cy: 3.6, r: 1.5 }),
        h('circle', { cx: 8, cy: 12.4, r: 1.5 }),
        h('path', { d: 'M4.8 4.4 7.1 11.1' }),
        h('path', { d: 'M11.2 4.4 8.9 11.1' }),
      )
    }

    function workflowErrorText(error) {
      if (error && typeof error.message === 'string' && error.message !== '') return error.message
      return String(error)
    }

    function workflowBinding(sessionId) {
      const sessions = workflowEntry && workflowEntry.sessions
      if (!sessions || typeof sessions.binding !== 'function') return undefined
      try {
        return sessions.binding(sessionId)
      } catch {
        return undefined
      }
    }

    /** The session's composer facade, when one is mounted. */
    function workflowInput(sessionId) {
      try {
        const sessions = workflowEntry && workflowEntry.sessions
        const scope = sessions && typeof sessions.scope === 'function' ? sessions.scope(sessionId) : undefined
        const conversation = scope && typeof scope.get === 'function' ? scope.get('conversation') : undefined
        return conversation && conversation.input && typeof conversation.input.for === 'function'
          ? conversation.input.for(scope)
          : undefined
      } catch {
        return undefined
      }
    }

    /**
     * Enter command-input mode instead of sending the directive immediately.
     * A bare `/workflow` Enter lands here; the user then types the requirement
     * and presses Enter once, which submits the claim.
     */
    function enterWorkflowInputMode(sessionId) {
      const input = workflowInput(sessionId)
      if (!input || typeof input.setDraft !== 'function') return false
      const apply = () => {
        try {
          input.setDraft('/' + WORKFLOW_COMMAND_NAME + ' ')
          if (typeof input.focus === 'function') input.focus()
        } catch {
          // The session may have closed between the gesture and the deferred write.
        }
      }
      const state = input.state && typeof input.state.getSnapshot === 'function' ? input.state.getSnapshot() : undefined
      if (state && state.phase !== undefined && state.phase !== 'plain') {
        // A bare Enter is adjudicating while this runs; write after the input
        // machine returns to plain so the editor is writable.
        setTimeout(apply, 0)
        return true
      }
      apply()
      return true
    }

    /** Surface a failure where the composer shows command notices. */
    function workflowNotify(sessionId, level, text) {
      const input = workflowInput(sessionId)
      if (input && typeof input.notify === 'function') {
        input.notify(level, text)
        return
      }
      console.warn('[dynamic-workflow] ' + text)
    }

    /** The Host command refused attachments; the client row keeps that rule. */
    function workflowHasAttachments(sessionId) {
      const input = workflowInput(sessionId)
      const state = input && input.state && typeof input.state.getSnapshot === 'function'
        ? input.state.getSnapshot()
        : undefined
      return Boolean(state && Array.isArray(state.attachmentIds) && state.attachmentIds.length > 0)
    }

    /** Queue the authoring directive exactly as the Host command would. */
    async function startWorkflowFromClient(sessionId, request) {
      const binding = workflowBinding(sessionId)
      const face = binding && binding.session
      if (!face || typeof face.prompt !== 'function') {
        throw new Error('当前会话未就绪，无法启动工作流。')
      }
      const result = await face.prompt([{ type: 'text', text: workflowDirective(request) }], 'queue')
      if (!result || result.ok !== true) {
        const failure = result && result.error
        const detail = failure && (failure.message || failure.code) ? (failure.message || failure.code) : '宿主拒绝了这条消息'
        throw new Error('启动工作流失败：' + detail)
      }
    }

    /** The English name and the Chinese row title are both accepted spellings. */
    function workflowSpelling(token) {
      const spelling = String(token || '')
      if (spelling === '/' + WORKFLOW_COMMAND_NAME) return spelling
      if (spelling === '/' + WORKFLOW_COMMAND_LABEL) return spelling
      return undefined
    }

    /** Parse a leading `/workflow <request>` (or `/工作流 <需求>`) line. */
    function parseWorkflowLine(line) {
      const trimmed = String(line || '').trim()
      for (const token of ['/' + WORKFLOW_COMMAND_NAME, '/' + WORKFLOW_COMMAND_LABEL]) {
        if (trimmed === token) return { token, request: '' }
        if (!trimmed.startsWith(token)) continue
        const rest = trimmed.slice(token.length)
        if (rest !== '' && /^\s/.test(rest)) return { token, request: rest.trim() }
      }
      return undefined
    }

    /** Claim the command input; the composer then submits args on Enter. */
    function workflowClaim(session, token) {
      const spelling = token === undefined ? '/' + WORKFLOW_COMMAND_NAME : token
      return {
        name: WORKFLOW_COMMAND_NAME,
        token: spelling + ' ',
        hint: '<需求>',
        submit: async (args, actx, attachments) => {
          if (String(args || '').trim() === '') {
            return { kind: 'error', text: '请先输入工作流需求。' }
          }
          if (Array.isArray(attachments) && attachments.length > 0) {
            return { kind: 'error', text: '工作流命令不支持附件。' }
          }
          try {
            await startWorkflowFromClient(session.sessionId, args)
            return { kind: 'success' }
          } catch (error) {
            return { kind: 'error', text: workflowErrorText(error) }
          }
        },
      }
    }

    function workflowCatalog(entry, sessionId) {
      const binding = workflowBinding(sessionId)
      const commands = entry.commands
      if (entry.disposed || !binding || !commands || typeof commands.list !== 'function') return undefined
      if (entry.sessions.subagentAddress?.(sessionId) !== undefined) return undefined
      const face = binding.session
      const cached = entry.catalogs.get(face)
      if (cached) return cached

      const catalogs = entry.catalogs
      const generation = entry.catalogGeneration.signal
      const record = { clientOwns: undefined, ready: undefined }
      catalogs.set(face, record)
      record.ready = new Promise((resolve) => {
        let settled = false
        const finish = (clientOwns) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          generation.removeEventListener('abort', invalidate)
          record.clientOwns = clientOwns
          // Leave failed probes retryable when the user opens the menu again.
          if (clientOwns === undefined) catalogs.delete(face)
          resolve(clientOwns)
        }
        const invalidate = () => finish(undefined)
        const timer = setTimeout(invalidate, WORKFLOW_CATALOG_TIMEOUT_MS)
        generation.addEventListener('abort', invalidate, { once: true })
        // DSH 0.2.2's commands.list takes only a session id. Bound the
        // local wait and discard obsolete replies without cancelling the RPC.
        Promise.resolve()
          .then(() => settled ? undefined : commands.list(sessionId))
          .then((result) => {
            if (settled) return
            if (!result || result.ok !== true || !Array.isArray(result.value)) {
              finish(undefined)
              return
            }
            const hostOwns = result.value.some((descriptor) => descriptor
              && (descriptor.definitionId === WORKFLOW_DEFINITION_ID || descriptor.name === WORKFLOW_COMMAND_NAME))
            finish(!hostOwns)
          }, invalidate)
      })
      return record
    }

    async function workflowEntryOwner(entry, sessionId, signal) {
      // A catalog change invalidates the previous response, even if its RPC
      // never settles. An open menu can continue with the new generation.
      while (!entry.disposed && !signal?.aborted) {
        const generation = entry.catalogGeneration
        const record = workflowCatalog(entry, sessionId)
        if (!record) return undefined
        const clientOwns = await record.ready
        if (generation === entry.catalogGeneration) return signal?.aborted ? undefined : clientOwns
      }
      return undefined
    }

    function ensureWorkflowSource(entry) {
      if (entry.disposed || entry.sourceDisposer !== undefined) return
      if (!entry.inputTriggers || !entry.sessions || !entry.commands) return
      // A separate slash source uses the same menu renderer without entering
      // DSH's Host/contribution name merge, where a stale Host row can throw.
      entry.sourceDisposer = entry.inputTriggers.registerSource({
        trigger: '/',
        name: WORKFLOW_DEFINITION_ID,
        showGroupTitle: false,
        order: 1,
        warm(session) {
          workflowCatalog(entry, session.sessionId)
        },
        async candidates(session, request) {
          if (request.position !== 'leading') return []
          const query = request.query.trim().toLowerCase()
          if (!WORKFLOW_COMMAND_NAME.includes(query) && !WORKFLOW_COMMAND_LABEL.includes(query)) return []
          if (await workflowEntryOwner(entry, session.sessionId, request.signal) !== true) return []
          return [{
            name: WORKFLOW_COMMAND_NAME,
            label: WORKFLOW_COMMAND_LABEL,
            description: WORKFLOW_COMMAND_DESCRIPTION,
            icon: WorkflowCommandIcon,
          }]
        },
        onPick({ session }) {
          if (!workflowClientOwns(entry, session.sessionId)) return undefined
          if (workflowHasAttachments(session.sessionId)) {
            workflowNotify(session.sessionId, 'error', '工作流命令不支持附件，请先移除附件。')
            return 'handled'
          }
          // The composer applies a guarded text replacement to the picked span.
          // If the editor is gone or the span is stale, it leaves the draft alone.
          return { text: '/' + WORKFLOW_COMMAND_NAME + ' ' }
        },
        matchSpace(session, token) {
          const spelling = workflowSpelling(token)
          if (spelling === undefined || !workflowClientOwns(entry, session.sessionId)) return undefined
          return { claim: workflowClaim(session, spelling) }
        },
        async matchEnter(session, line, signal, envelope) {
          const parsed = parseWorkflowLine(line)
          if (parsed === undefined) return undefined
          const clientOwns = await workflowEntryOwner(entry, session.sessionId, signal)
          if (signal?.aborted || entry.disposed || clientOwns === false) return undefined
          if (clientOwns === undefined) throw new Error('工作流命令目录暂不可用，请重试。')
          if (envelope && envelope.attachments > 0) throw new Error('工作流命令不支持附件。')
          if (parsed.request === '' && enterWorkflowInputMode(session.sessionId)) return 'handled'
          return { claim: workflowClaim(session, parsed.token) }
        },
        async matchClaim(session, token, signal) {
          const spelling = workflowSpelling(token)
          if (spelling === undefined || await workflowEntryOwner(entry, session.sessionId, signal) !== true) return undefined
          return workflowClaim(session, spelling)
        },
      })
    }

    function workflowClientOwns(entry, sessionId) {
      const binding = workflowBinding(sessionId)
      return !entry.disposed && entry.catalogs.get(binding?.session)?.clientOwns === true
    }

    function invalidateWorkflowCatalogs(entry) {
      const previous = entry.catalogGeneration
      entry.catalogs = new WeakMap()
      entry.catalogGeneration = new AbortController()
      previous.abort()
    }

    function disposeWorkflowEntry(entry) {
      entry.disposed = true
      entry.catalogGeneration.abort()
      entry.sourceDisposer?.()
      for (const unsubscribe of entry.unsubscribes) unsubscribe()
      if (workflowEntry === entry) workflowEntry = undefined
    }

    function installWorkflowEntry(ctx) {
      if (workflowEntry !== undefined) disposeWorkflowEntry(workflowEntry)
      const entry = {
        inputTriggers: undefined,
        sessions: undefined,
        remote: undefined,
        commands: undefined,
        catalogs: new WeakMap(),
        catalogGeneration: new AbortController(),
        disposed: false,
        sourceDisposer: undefined,
        unsubscribes: [],
      }
      workflowEntry = entry

      const attach = (service, key = service) => {
        const onReady = (inner) => {
          if (entry.disposed) return
          const value = inner?.get?.(service) ?? inner?.[service]
          if (value === undefined || entry[key] === value) return
          invalidateWorkflowCatalogs(entry)
          entry[key] = value
          if (key === 'remote' && typeof value.$on === 'function') {
            const invalidate = () => invalidateWorkflowCatalogs(entry)
            for (const event of ['commands/change', 'agent-preset/selected']) {
              const off = value.$on(event, invalidate)
              if (typeof off === 'function') entry.unsubscribes.push(off)
            }
          }
          ensureWorkflowSource(entry)
        }
        try {
          if (typeof ctx.inject === 'function') ctx.inject([service], onReady)
          else if (typeof ctx.get === 'function') onReady(ctx)
        } catch (error) {
          console.warn('[dynamic-workflow] ' + key + ' unavailable: ' + workflowErrorText(error))
        }
      }

      for (const key of ['inputTriggers', 'sessions', 'remote']) attach(key)
      attach('remote.commands', 'commands')
      if (typeof ctx.on === 'function') {
        const off = ctx.on('connection/reset', () => invalidateWorkflowCatalogs(entry))
        if (typeof off === 'function') entry.unsubscribes.push(off)
      }
      return () => disposeWorkflowEntry(entry)
    }

    // Native settings surface: the official pages render their configuration
    // inside the shared `SettingsForm` and its field vocabulary. Resolving the
    // primitives here keeps this page on the same form, switch, segmented
    // control, and tag instead of a lookalike.
    let settingsUi = {}
    try {
      settingsUi = require('@deepseek-ai/dsh-client-ui-primitives') || {}
    } catch {
      settingsUi = {}
    }
    const NativeSettingsForm = settingsUi.SettingsForm
    const NativeSwitch = settingsUi.Switch
    const NativeSegmentedControl = settingsUi.SegmentedControl
    const NativeTag = settingsUi.Tag

    const SETTINGS_CSS = `
      .dsh-dw-cfg-title { margin: 0 0 2px; font-size: 14px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .dsh-dw-cfg-intro { margin: 0 0 8px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
      .dsh-dw-cfg-section { display: flex; flex-direction: column; }
      .dsh-dw-cfg-section + .dsh-dw-cfg-section { margin-top: 28px; }
      .dsh-dw-cfg-section-title { margin: 0; font-size: 14px; font-weight: 500; line-height: 20px; color: var(--dsw-alias-label-primary); }
      .dsh-dw-cfg-field { display: flex; flex-direction: column; gap: 6px; padding: 12px 0; }
      .dsh-dw-cfg-field + .dsh-dw-cfg-field { border-top: .5px solid var(--dsw-alias-border-l2); }
      .dsh-dw-cfg-head { display: flex; align-items: center; gap: 8px; }
      .dsh-dw-cfg-label { flex: 1; min-width: 0; font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }
      .dsh-dw-cfg-badges { display: flex; align-items: center; gap: 8px; flex: none; }
      .dsh-dw-cfg-reset { padding: 0; border: 0; background: none; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; }
      .dsh-dw-cfg-reset:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
      .dsh-dw-cfg-reset:disabled { cursor: default; opacity: .4; }
      .dsh-dw-cfg-control { display: flex; align-items: center; }
      .dsh-dw-cfg-inline-control { display: flex; align-items: center; flex: none; }
      .dsh-dw-cfg-input { box-sizing: border-box; width: 100%; height: 34px; padding: 0 12px; border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); font: inherit; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary); }
      .dsh-dw-cfg-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
      .dsh-dw-cfg-input:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
      .dsh-dw-cfg-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
      .dsh-dw-cfg-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
      .dsh-dw-cfg-invalid { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }
      .dsh-dw-cfg-note { margin: 0 0 12px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
      .dsh-dw-cfg-form { display: flex; flex-direction: column; }
      .dsh-dw-cfg-footer { display: flex; align-items: center; gap: 8px; padding-top: 16px; }
      .dsh-dw-cfg-save { appearance: none; border: 1px solid transparent; border-radius: var(--dsw-radius-md); padding: 5px 14px; font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
      .dsh-dw-cfg-save:disabled { opacity: .4; cursor: default; }
      .dsh-dw-cfg-save:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
    `

    function SettingsStyle() {
      return h('style', {
        'data-plugin': 'dsh-dynamic-workflow',
        'data-plugin-css': 'dsh-dynamic-workflow/settings.css',
      }, SETTINGS_CSS)
    }

    /** String codecs behind the shared staged-form model: text, number, choice, and boolean. */
    const TEXT_FIELD_SPEC = {
      format: (value) => (value === undefined || value === null ? '' : String(value)),
      parse: (text) => {
        const trimmed = text.trim()
        return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
      },
    }

    const NUMBER_FIELD_SPEC = {
      format: (value) => (typeof value === 'number' && Number.isFinite(value) ? String(value) : ''),
      parse: (text) => {
        const trimmed = text.trim()
        if (trimmed === '') return { kind: 'clear' }
        const value = Number(trimmed)
        if (!Number.isInteger(value) || value < 1 || value > 8) return undefined
        return { kind: 'set', value }
      },
    }

    /** The Host strips unsupported characters; refuse them here instead of silently rewriting the name. */
    const COMMAND_NAME_FIELD_SPEC = {
      format: TEXT_FIELD_SPEC.format,
      parse: (text) => {
        const trimmed = text.trim()
        if (trimmed === '') return { kind: 'clear' }
        return /^[a-z0-9_-]+$/.test(trimmed) ? { kind: 'set', value: trimmed } : undefined
      },
    }

    const BOOLEAN_FIELD_SPEC = {
      format: (value) => (value === true ? 'true' : value === false ? 'false' : ''),
      parse: (text) => {
        if (text === 'true') return { kind: 'set', value: true }
        if (text === 'false') return { kind: 'set', value: false }
        return undefined
      },
    }

    function choiceFieldSpec(options) {
      const allowed = new Set(options.map((option) => option.value))
      return {
        format: (value) => (typeof value === 'string' ? value : ''),
        parse: (text) => {
          const trimmed = text.trim()
          if (trimmed === '') return { kind: 'clear' }
          return allowed.has(trimmed) ? { kind: 'set', value: trimmed } : undefined
        },
      }
    }

    /**
     * Stage edits over one shared configuration form.
     *
     * The Host values, base layer, user layer, and revision stay owned by the
     * shared `configForms` controller. This model only keeps the unsaved text
     * per field, decides which operations a save sends, and exposes the state
     * the native `SettingsForm` and its controls expect. Every write carries the
     * revision read at the first edit, matching the official cards, so a
     * concurrent profile edit is refused instead of silently overwritten.
     */
    function createSettingsController(form) {
      const specs = {}
      for (const field of SETTINGS_FIELDS) {
        if (field.key === 'commandName') specs[field.key] = COMMAND_NAME_FIELD_SPEC
        else if (field.kind === 'number') specs[field.key] = NUMBER_FIELD_SPEC
        else if (field.kind === 'choice') specs[field.key] = choiceFieldSpec(field.options)
        else if (field.kind === 'boolean') specs[field.key] = BOOLEAN_FIELD_SPEC
        else specs[field.key] = TEXT_FIELD_SPEC
      }
      const listeners = new Set()
      let draft = new Map()
      let baseline
      let saving = false
      let failed = false
      let current

      const snapshot = () => form.getSnapshot()
      const layerValue = (layer, key) => {
        const layerValue = snapshot()[layer]
        return layerValue !== null && typeof layerValue === 'object' ? layerValue[key] : undefined
      }
      const stored = (key) => {
        const user = snapshot().user
        return user !== null && typeof user === 'object' && Object.prototype.hasOwnProperty.call(user, key)
      }

      function fieldState(key) {
        const spec = specs[key]
        const staged = draft.get(key)
        if (staged === undefined) {
          return { text: spec.format(layerValue('value', key)), overridden: stored(key), invalid: false }
        }
        const parsed = staged.clear ? { kind: 'clear' } : spec.parse(staged.text)
        return {
          text: staged.text,
          overridden: parsed !== undefined && parsed.kind === 'set',
          invalid: parsed === undefined,
        }
      }

      function plan() {
        const entries = []
        let invalid = false
        for (const [key, staged] of draft) {
          const spec = specs[key]
          if (staged.clear) {
            if (stored(key)) entries.push({ key, op: { op: 'unset', path: [key] } })
            continue
          }
          if (staged.text === spec.format(layerValue('value', key))) continue
          const parsed = spec.parse(staged.text)
          if (parsed === undefined) {
            invalid = true
            entries.push({ key })
            continue
          }
          if (parsed.kind === 'clear') {
            if (stored(key)) entries.push({ key, op: { op: 'unset', path: [key] } })
          } else {
            entries.push({ key, op: { op: 'set', path: [key], value: parsed.value } })
          }
        }
        return { entries, invalid }
      }

      function shell() {
        const view = snapshot()
        const pending = plan()
        return {
          status: view.status,
          available: view.status === 'ready',
          writable: view.writable === true,
          dirty: pending.entries.length > 0,
          invalid: pending.invalid,
          saving,
          failed,
        }
      }

      function project() {
        const fields = {}
        for (const field of SETTINGS_FIELDS) fields[field.key] = fieldState(field.key)
        return { shell: shell(), fields }
      }

      function publish() {
        current = project()
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch (error) {
            console.error('[dynamic-workflow] settings listener failed', error)
          }
        }
      }

      const unsubscribe = form.subscribe(publish)
      current = project()

      return {
        store: {
          getSnapshot: () => current,
          subscribe(listener) {
            listeners.add(listener)
            return () => {
              listeners.delete(listener)
            }
          },
        },
        field: fieldState,
        edit(key, text) {
          if (specs[key] === undefined) return
          if (baseline === undefined) baseline = snapshot()
          draft.set(key, { text: String(text), clear: false })
          failed = false
          publish()
        },
        reset(key) {
          const spec = specs[key]
          if (spec === undefined) return
          if (baseline === undefined) baseline = snapshot()
          draft.set(key, { text: spec.format(layerValue('base', key)), clear: true })
          failed = false
          publish()
        },
        discard() {
          if (draft.size === 0 && !failed) return
          draft = new Map()
          baseline = undefined
          failed = false
          publish()
        },
        async save() {
          const pending = plan()
          if (pending.entries.length === 0 || saving || snapshot().writable !== true || pending.invalid) return
          const ops = []
          for (const entry of pending.entries) if (entry.op !== undefined) ops.push(entry.op)
          saving = true
          failed = false
          publish()
          try {
            const accepted = await form.mutate(ops, baseline === undefined ? undefined : baseline.revision)
            if (accepted) {
              draft = new Map()
              baseline = undefined
            }
            failed = !accepted
          } catch (error) {
            console.error('[dynamic-workflow] settings save failed', error)
            failed = true
          } finally {
            saving = false
            publish()
          }
        },
        dispose() {
          unsubscribe()
          listeners.clear()
        },
      }
    }

    /** React view over the controller store; older clients without useSyncExternalStore keep a subscription. */
    function useSettingsStore(store) {
      if (typeof React.useSyncExternalStore === 'function') {
        return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      }
      const [value, setValue] = React.useState(store.getSnapshot())
      React.useEffect(() => {
        const unsubscribe = store.subscribe(() => setValue(store.getSnapshot()))
        return typeof unsubscribe === 'function' ? unsubscribe : undefined
      }, [store])
      return value
    }

    /** The native switch when the platform ships it, and a token-styled fallback otherwise. */
    function SettingsSwitch({ checked, disabled, onChange, label }) {
      if (typeof NativeSwitch === 'function') {
        return h(NativeSwitch, { checked: checked === true, disabled, onChange, label })
      }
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

    /**
     * One native field row: label, override badge and reset on the right, the
     * control below, then the hint or validation message. Switch rows put the
     * control on the label line, as the official pages do.
     */
    function SettingsField({ field, state, disabled, inline, onReset, children }) {
      const id = 'dsh-dw-cfg-' + field.key
      const badges = state.overridden
        ? h('span', { className: 'dsh-dw-cfg-badges' },
            h(NativeTag || 'span', NativeTag ? { tone: 'neutral' } : { className: 'dsh-dw-cfg-tag' }, '已覆盖'),
            h('button', {
              type: 'button',
              className: 'dsh-dw-cfg-reset',
              disabled,
              onClick: onReset,
            }, '恢复默认'),
          )
        : null
      const label = inline || field.kind === 'choice'
        ? h('span', { className: 'dsh-dw-cfg-label' }, field.label)
        : h('label', { className: 'dsh-dw-cfg-label', htmlFor: id }, field.label)
      return h('div', { className: 'dsh-dw-cfg-field' },
        h('div', { className: 'dsh-dw-cfg-head' },
          label,
          badges,
          inline ? h('span', { className: 'dsh-dw-cfg-inline-control' }, children) : null,
        ),
        inline ? null : h('div', { className: 'dsh-dw-cfg-control' }, children),
        field.hint ? h('p', { className: 'dsh-dw-cfg-hint', id: id + '-hint' }, field.hint) : null,
        state.invalid ? h('p', { className: 'dsh-dw-cfg-invalid', id: id + '-invalid' }, field.invalidLabel || '请输入有效值。') : null,
      )
    }

    function renderSettingField(key, controller, state, disabled) {
      const field = SETTINGS_FIELD_BY_KEY[key]
      const fieldState = state.fields[key]
      const reset = () => controller.reset(key)
      if (field.kind === 'boolean') {
        return h(SettingsField, {
          key, field, state: fieldState, disabled, inline: true, onReset: reset,
        }, h(SettingsSwitch, {
          checked: fieldState.text === 'true',
          disabled,
          label: field.label,
          onChange: (next) => controller.edit(key, next ? 'true' : 'false'),
        }))
      }
      if (field.kind === 'choice') {
        const value = fieldState.text || field.defaultValue
        const control = typeof NativeSegmentedControl === 'function'
          ? h(NativeSegmentedControl, {
              id: 'dsh-dw-cfg-' + key,
              value,
              options: field.options,
              label: field.label,
              disabled,
              onChange: (next) => controller.edit(key, next),
            })
          : h('select', {
              id: 'dsh-dw-cfg-' + key,
              className: 'dsh-dw-cfg-input',
              value,
              disabled,
              onChange: (event) => controller.edit(key, event.target.value),
            }, field.options.map((option) => h('option', { key: option.value, value: option.value }, option.label)))
        return h(SettingsField, {
          key, field, state: fieldState, disabled, onReset: reset,
        }, control)
      }
      return h(SettingsField, {
        key, field, state: fieldState, disabled, onReset: reset,
      }, h('input', {
        id: 'dsh-dw-cfg-' + key,
        className: 'dsh-dw-cfg-input',
        type: 'text',
        inputMode: field.kind === 'number' ? 'numeric' : undefined,
        value: fieldState.text,
        placeholder: field.placeholder || '',
        disabled,
        'aria-invalid': fieldState.invalid ? true : undefined,
        'aria-describedby': fieldState.invalid ? 'dsh-dw-cfg-' + key + '-invalid' : field.hint ? 'dsh-dw-cfg-' + key + '-hint' : undefined,
        onChange: (event) => controller.edit(key, event.target.value),
      }))
    }

    /** Stand-in form for clients that do not ship the native settings primitives. */
    function FallbackSettingsForm({ labels, state, onSave, onDiscard, children }) {
      if (!state.available) {
        return h('div', { className: 'dsh-dw-cfg-form' },
          h('p', { className: 'dsh-dw-cfg-note', role: 'status' }, labels.unavailable),
        )
      }
      const blocked = !state.dirty || state.invalid || state.saving || !state.writable
      return h('div', { className: 'dsh-dw-cfg-form' },
        state.writable ? null : h('p', { className: 'dsh-dw-cfg-note', role: 'status' }, labels.readOnly),
        children,
        h('div', { className: 'dsh-dw-cfg-footer' },
          h('button', {
            type: 'button', className: 'dsh-dw-cfg-save', disabled: blocked, onClick: onSave,
          }, state.saving ? labels.saving : labels.save),
          state.dirty && !state.saving
            ? h('button', { type: 'button', className: 'dsh-dw-cfg-reset', onClick: onDiscard }, '还原')
            : null,
          state.failed ? h('p', { className: 'dsh-dw-cfg-invalid', role: 'status' }, labels.saveFailed) : null,
        ),
      )
    }

    /** The bundle page's configuration section, rendered with one shared form controller. */
    function SettingsPanel({ controller }) {
      const state = useSettingsStore(controller.store)
      // Native SettingsForm discards on unmount too; the fallback form needs the
      // same rule, so the shared controller owns it either way.
      React.useEffect(() => () => controller.discard(), [controller])
      if (state.shell.status === 'loading') {
        return h(React.Fragment, null,
          h(SettingsStyle),
          h('p', { className: 'dsh-dw-cfg-note', role: 'status' }, '正在读取设置…'),
        )
      }
      const disabled = !state.shell.writable || state.shell.saving
      const sections = SETTINGS_SECTIONS.map((section) => h('section', {
        key: section.title,
        className: 'dsh-dw-cfg-section',
      },
        h('h4', { className: 'dsh-dw-cfg-section-title' }, section.title),
        section.keys.map((key) => renderSettingField(key, controller, state, disabled)),
      ))
      const Form = typeof NativeSettingsForm === 'function' ? NativeSettingsForm : FallbackSettingsForm
      return h(React.Fragment, null,
        h(SettingsStyle),
        h(Form, {
          labels: SETTINGS_FORM_LABELS,
          state: state.shell,
          onSave: () => { void controller.save() },
          onDiscard: () => controller.discard(),
        },
          h('h4', { key: 'title', className: 'dsh-dw-cfg-title' }, '设置'),
          h('p', { key: 'intro', className: 'dsh-dw-cfg-intro' }, '这些设置保存后立即生效；命令名与菜单来源需重新启用插件后生效。'),
          sections,
        ),
      )
    }

    /**
     * The slot entry. The bundle page asks for `page`; `summary` remains a
     * sentence for hosts that put the entry under a row's one-liner.
     */
    function BundleSettingsPanel(props) {
      if (props.view === 'summary') {
        return h('span', null, '命令入口、确认方式、并发、子代理模型与通知设置。')
      }
      if (!props.controller) {
        return h(React.Fragment, null,
          h(SettingsStyle),
          h('p', { className: 'dsh-dw-cfg-note' }, '配置表单当前不可用；设置仍可通过 profile 的 cordis.patch.yml 修改。'),
        )
      }
      return h(SettingsPanel, { controller: props.controller })
    }

    /**
     * Register the bundle's configuration section above its `包含的组件` rows.
     *
     * `plugins.bundle.config` is keyed by package name and only renders while
     * the Host serves this entry's settings namespace. The old
     * `plugins.row.config` entry is deliberately absent: it made the row
     * `动态工作流` open a second page, and the page now edits the same fields
     * inline. Registration follows the served namespace so a Host without this
     * plugin's volatile config shows no empty section.
     */
    function registerBundleSettings(ctx) {
      if (typeof ctx.inject !== 'function') {
        console.warn('[dynamic-workflow] ctx.inject is unavailable; bundle settings stay unregistered')
        return
      }
      const start = (configForms) => {
        if (configForms === undefined || configForms === null
          || typeof configForms.get !== 'function' || typeof configForms.whileServed !== 'function') {
          console.warn('[dynamic-workflow] configForms service is unavailable; bundle settings stay unregistered')
          return
        }
        const watch = () => configForms.whileServed(CONFIG_NAMESPACES, (served) => {
          const namespace = CONFIG_NAMESPACES.find((candidate) => served.has(candidate))
          if (namespace === undefined) return () => undefined
          const form = configForms.get(namespace)
          const controller = createSettingsController(form)
          let disposeSlot
          try {
            disposeSlot = ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
              name: 'plugins.bundle.config',
              key: PACKAGE_NAME,
            }, (props) => h(BundleSettingsPanel, Object.assign({}, props, { controller }))))
          } catch (error) {
            console.error('[dynamic-workflow] bundle settings registration failed', error)
            controller.dispose()
            return () => undefined
          }
          console.info('[dynamic-workflow] bundle settings registered for namespace ' + namespace)
          return () => {
            try {
              if (typeof disposeSlot === 'function') disposeSlot()
            } catch (error) {
              console.error('[dynamic-workflow] bundle settings disposal failed', error)
            }
            controller.dispose()
          }
        })
        if (typeof ctx.effect === 'function') ctx.effect(watch, 'dynamic-workflow: bundle settings')
        else watch()
      }
      try {
        ctx.inject(['configForms'], (inner) => start(inner && inner.configForms))
      } catch (error) {
        console.error('[dynamic-workflow] configForms injection failed', error)
      }
    }

    // -----------------------------------------------------------------------
    // Run panel: live workflow state for this session's run, read from the
    // client jobs service (no plugin-private wire is invented). The strip and
    // its popover reuse the Web UI's own primitives and theme tokens so they
    // read exactly like the native composer readings around them.
    // -----------------------------------------------------------------------
    const PANEL_ID = 'dynamic-workflow-run'
    /** Right-sidebar tab type owned by this bundle: one independent page per phase. */
    const DETAIL_TAB_ID = 'dsh-dynamic-workflow/phase-detail'
    const DETAIL_TAB_KIND = 'dynamic-workflow-phase'
    /** Resolved client jobs service; filled by the deferred `inject(['jobs'])`. */
    let jobsService
    /** Right-sidebar navigation service, resolved lazily so previews are optional. */
    let sidebarService
    /** Observers waiting for the deferred jobs service, so late mounts still render. */
    const jobsAttachListeners = new Set()
    /** Palette for decorative agent avatars; a deterministic name hash picks one. */
    const AGENT_COLORS = ['#4d6bfe', '#ef8a21', '#8b5cf6', '#0f9f6e', '#d6538f', '#0e9fc0']
    const PHASE_STATE_LABEL = {
      done: '已完成',
      active: '进行中',
      interrupted: '已中断',
      pending: '待开始',
    }
    const AGENT_STATE_LABEL = {
      running: '运行中',
      done: '已完成',
      pending: '待开始',
      interrupted: '已中断',
    }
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
    /** Open one phase's details in a new right-sidebar tab; false keeps the popover open. */
    function openPhaseTab(sessionId, jobId, phase) {
      try {
        if (!sidebarService || typeof sidebarService.openTab !== 'function') return false
        sidebarService.openTab(DETAIL_TAB_KIND, {
          params: { jobId: String(jobId || ''), phase: String(phase || ''), sessionId: String(sessionId || '') },
        })
        return true
      } catch (error) {
        console.error('[dynamic-workflow] open phase detail failed', error)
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
      .dsh-dw-menu{position:fixed;z-index:1100;box-sizing:border-box;width:max-content;min-width:min(300px,calc(100vw - 24px));max-width:min(400px,calc(100vw - 24px));max-height:calc(100dvh - 12px - max(12px,var(--dsh-frame-overlay-top,12px)));padding:16px;overflow-x:hidden;overflow-y:auto;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:default;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:max(12px,calc(anchor(top) + 8px));left:max(12px,anchor(left));right:12px;position-try-fallbacks:--dsh-dw-window,--dsh-dw-below,--dsh-dw-wide-below,--dsh-dw-tall,--dsh-dw-viewport;align-self:end;justify-self:start;height:fit-content;min-height:0;margin:0}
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
      .dsh-dw-kind{flex:none;padding:0 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px}
      .dsh-dw-badge{flex:none;padding:0 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-size:10px;line-height:16px}
      .dsh-dw-action{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:24px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:16px;cursor:pointer}
      .dsh-dw-action:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
      .dsh-dw-action[disabled]{opacity:.4;cursor:default}
      @media (hover:hover){.dsh-dw-action:hover:not([disabled]){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
      .dsh-dw-action-danger{color:var(--dsw-alias-state-error-primary)}
      @media (hover:hover){.dsh-dw-action-danger:hover:not([disabled]){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}}
      .dsh-dw-notice{display:flex;align-items:center;gap:6px;margin-bottom:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-artifact{margin-bottom:6px;padding:7px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .dsh-dw-artifact-line{display:flex;align-items:center;gap:6px;min-width:0}
      .dsh-dw-artifact-id{overflow:hidden;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-mono);font-size:11px;line-height:17px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-artifact-meta{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-path{margin-top:2px;overflow-wrap:anywhere;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:15px}
      .dsh-dw-artifact-actions{display:flex;gap:4px;margin-top:4px}
      .dsh-dw-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:6px}
      .dsh-dw-metric{padding:6px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .dsh-dw-metric-value{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:500;line-height:20px;font-variant-numeric:tabular-nums}
      .dsh-dw-metric-label{margin-top:1px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-table-wrap{overflow-x:auto;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-table{width:100%;border-collapse:collapse;font-size:11px;line-height:17px}
      .dsh-dw-table th{padding:3px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-weight:400;text-align:left}
      .dsh-dw-table td{padding:3px 6px;border-bottom:.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;vertical-align:top}
      .dsh-dw-board{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px}
      .dsh-dw-board-column{flex:0 0 104px;padding:5px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .dsh-dw-board-head{margin-bottom:4px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-card{margin-bottom:4px;padding:3px 5px;border-radius:var(--dsw-radius-sm);background:var(--dsw-specific-menu);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-preset{margin-bottom:10px}
      .dsh-dw-preset:last-child{margin-bottom:0}
      .dsh-dw-preset-head{display:flex;align-items:center;gap:6px;margin-bottom:4px;color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:500;line-height:16px}
      .dsh-dw-preset-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-mono{overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono);font-size:10px;line-height:16px;white-space:pre-wrap;word-break:break-word}
      .dsh-dw-log{max-height:180px;margin:0;overflow:auto;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-empty{max-width:268px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
      .dsh-dw-plan-meta{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 8px;min-width:0}
      .dsh-dw-plan-meta .dsh-dw-run{flex:1;min-width:0;margin:0}
      .dsh-dw-plan-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap}
      .dsh-dw-progress{position:relative;height:3px;margin:0 0 12px;overflow:hidden;border-radius:999px;background:var(--dsw-alias-border-l2)}
      .dsh-dw-progress-fill{display:block;height:100%;border-radius:999px;background:var(--dsw-alias-state-success-primary);transition:width 240ms ease}
      .dsh-dw-timeline{display:flex;flex-direction:column;min-width:0}
      .dsh-dw-stage-item{display:block;min-width:0}
      .dsh-dw-stage{display:flex;align-items:stretch;gap:10px;box-sizing:border-box;width:100%;margin:0;padding:6px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .dsh-dw-stage:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
      @media (hover:hover){.dsh-dw-stage:hover{background:var(--dsw-alias-interactive-bg-hover)}}
      .dsh-dw-rail{display:flex;flex-direction:column;align-items:center;align-self:stretch;flex:none;width:20px}
      .dsh-dw-node{display:inline-flex;align-items:center;justify-content:center;flex:none;box-sizing:border-box;width:20px;height:20px;border-radius:50%;font-size:10px;line-height:1;font-variant-numeric:tabular-nums}
      .dsh-dw-node[data-state="done"]{background:var(--dsw-alias-state-success-primary);color:#fff}
      .dsh-dw-node[data-state="active"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 16%,transparent)}
      .dsh-dw-node[data-state="active"]::after{content:"";display:block;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}
      .dsh-dw-node[data-state="pending"]{border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);background:transparent}
      .dsh-dw-node[data-state="interrupted"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary);font-weight:500}
      .dsh-dw-line{flex:1;width:2px;min-height:12px;margin:3px 0;border-radius:1px;background:var(--dsw-alias-border-l2)}
      .dsh-dw-line[data-state="done"]{background:var(--dsw-alias-state-success-primary)}
      .dsh-dw-line[data-state="interrupted"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,transparent)}
      .dsh-dw-stage-main{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0;padding:1px 0 9px}
      .dsh-dw-stage-item:last-child .dsh-dw-stage-main{padding-bottom:1px}
      .dsh-dw-stage-head{display:flex;align-items:center;gap:8px;min-width:0;min-height:20px}
      .dsh-dw-stage-title{flex:1;min-width:0;overflow:hidden;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-stage[data-state="pending"] .dsh-dw-stage-title{color:var(--dsw-alias-label-secondary);font-weight:400}
      .dsh-dw-stage-tail{display:inline-flex;flex:none;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-stage-count{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap}
      .dsh-dw-stage-tail svg{display:block;flex:none;color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-chips{display:flex;flex-wrap:wrap;gap:5px;min-width:0}
      .dsh-dw-chip{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;padding:1px 8px 1px 2px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px}
      .dsh-dw-chip[data-state="pending"]{opacity:.78}
      .dsh-dw-chip-avatar{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;border-radius:5px;color:#fff}
      .dsh-dw-chip-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-chip-dot{flex:none;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}
      .dsh-dw-stage-note{overflow:hidden;color:var(--dsw-alias-state-business-primary);font-size:11px;line-height:16px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-stage[data-state="interrupted"] .dsh-dw-stage-note{color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-stage[data-state="pending"] .dsh-dw-stage-note{color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-more{display:flex;align-items:center;gap:6px;margin-top:12px;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l1)}
      .dsh-dw-more summary{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;cursor:pointer;list-style:none}
      .dsh-dw-more summary::-webkit-details-marker{display:none}
      .dsh-dw-more[open] summary{color:var(--dsw-alias-label-secondary)}
      .dsh-dw-more .dsh-dw-mono{margin-top:6px;max-height:180px;overflow:auto;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-other-head{margin:14px 0 6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-detail{box-sizing:border-box;display:flex;flex-direction:column;gap:18px;min-height:100%;padding:18px 16px 24px;overflow-y:auto;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-detail-head{display:flex;flex-direction:column;gap:4px;min-width:0}
      .dsh-dw-detail-eyebrow{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
      .dsh-dw-detail-title-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0}
      .dsh-dw-detail-title{flex:1;min-width:0;margin:0;color:var(--dsw-alias-label-primary);font-size:16px;font-weight:600;line-height:24px;overflow-wrap:anywhere}
      .dsh-dw-detail-run{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-state-badge{display:inline-flex;flex:none;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;white-space:nowrap}
      .dsh-dw-state-badge[data-state="done"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}
      .dsh-dw-state-badge[data-state="active"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-state-badge[data-state="interrupted"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-detail-section{display:flex;flex-direction:column;gap:8px;min-width:0}
      .dsh-dw-detail-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px}
      .dsh-dw-detail-section-head .dsh-dw-count{color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:400;font-variant-numeric:tabular-nums}
      .dsh-dw-detail-empty{padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
      .dsh-dw-agent-row{display:flex;align-items:center;gap:8px;min-width:0;padding:6px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .dsh-dw-agent-row .dsh-dw-chip-avatar{width:18px;height:18px;border-radius:6px}
      .dsh-dw-agent-name{flex:1;min-width:0;overflow:hidden;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-agent-state{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-agent-state[data-state="running"]{color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-agent-state[data-state="done"]{color:var(--dsw-alias-state-success-primary)}
      .dsh-dw-agent-state[data-state="interrupted"]{color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-detail-item{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .dsh-dw-detail-item-head{display:flex;align-items:center;gap:6px;min-width:0}
      .dsh-dw-detail-item-index{color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:16px}
      .dsh-dw-detail-fields{display:grid;grid-template-columns:minmax(64px,max-content) minmax(0,1fr);gap:5px 12px}
      .dsh-dw-detail-key{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;overflow-wrap:anywhere}
      .dsh-dw-detail-value{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere;white-space:pre-wrap}
      .dsh-dw-detail-code{margin:0;max-height:220px;overflow:auto;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono);font-size:10px;line-height:16px;white-space:pre-wrap;word-break:break-word;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-detail-list{margin:0;padding-left:18px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
      .dsh-dw-detail-list li{overflow-wrap:anywhere}
      .dsh-dw-detail-list li+li{margin-top:3px}
      .dsh-dw-detail-list .dsh-dw-detail-fields{gap:2px 10px}
      .dsh-dw-detail-fields .dsh-dw-detail-fields{grid-template-columns:minmax(48px,max-content) minmax(0,1fr);gap:2px 10px;padding:3px 0}
      .dsh-dw-detail-fields .dsh-dw-detail-empty{padding:4px 0;background:transparent}
      .dsh-dw-detail-text{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere;white-space:pre-wrap}
      .dsh-dw-detail-artifact{display:flex;align-items:center;gap:6px;min-width:0;padding:7px 9px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .dsh-dw-detail-artifact-main{flex:1;min-width:0;overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-detail-artifact .dsh-dw-action{flex:none}
      .dsh-dw-detail-title-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;border-radius:5px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 15%,transparent);color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-detail-title-icon svg{display:block}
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
     * Confirmation window skin. It reuses the native dialog geometry and theme
     * tokens (layer-2 surface, mask, elevation) and stays a document-level
     * overlay so the conversation underneath is never reflowed.
     */
    const CONFIRM_CSS = `
      .dsh-dw-confirm-layer{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:max(24px,var(--dsh-frame-overlay-top,24px)) 20px;pointer-events:auto}
      .dsh-dw-confirm-mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}
      .dsh-dw-confirm-dialog{position:relative;z-index:1;display:flex;flex-direction:column;box-sizing:border-box;width:min(780px,100%);max-height:min(92dvh,980px);overflow:hidden;border:0;border-radius:var(--dsw-radius-panel,var(--dsw-radius-lg));background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;animation:dsh-dw-confirm-in .16s ease-out}
      @keyframes dsh-dw-confirm-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
      @media(prefers-reduced-motion:reduce){.dsh-dw-confirm-dialog{animation:none}}
      .dsh-dw-confirm-dialog:focus{outline:none}
      .dsh-dw-confirm-head{flex:none;padding:22px 24px 16px}
      .dsh-dw-confirm-eyebrow{display:flex;align-items:center;gap:6px;margin-bottom:6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-confirm-eyebrow-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}
      .dsh-dw-confirm-title{margin:0;color:var(--dsw-alias-label-primary);font-size:20px;font-weight:600;line-height:28px;overflow-wrap:anywhere}
      .dsh-dw-confirm-purpose{margin:6px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;overflow-wrap:anywhere}
      .dsh-dw-confirm-purpose[data-empty="true"]{color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-confirm-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-top:12px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
      .dsh-dw-confirm-meta-item{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
      .dsh-dw-confirm-draft{display:flex;align-items:center;gap:4px;max-width:100%;margin-top:8px;overflow:hidden;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:15px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-confirm-impact{flex:none;margin:0 24px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 20%,transparent);border-radius:var(--dsw-radius-lg);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,transparent)}
      .dsh-dw-confirm-impact[data-level="low"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,transparent)}
      .dsh-dw-confirm-impact-head{display:flex;align-items:flex-start;gap:7px;min-width:0}
      .dsh-dw-confirm-impact-icon{flex:none;margin-top:2px;color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-confirm-impact[data-level="low"] .dsh-dw-confirm-impact-icon{color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-confirm-impact-title{min-width:0;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600;line-height:20px;overflow-wrap:anywhere}
      .dsh-dw-confirm-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:9px}
      .dsh-dw-confirm-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:1px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;white-space:nowrap}
      .dsh-dw-confirm-chip[data-tone="remote"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 13%,transparent);color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-confirm-chip[data-tone="network"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-confirm-chip[data-tone="model"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 9%,transparent);color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-confirm-chip[data-tone="artifact"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 11%,transparent);color:var(--dsw-alias-state-success-primary)}
      .dsh-dw-confirm-chip-action{border:0;font:inherit;cursor:pointer}
      @media(hover:hover){.dsh-dw-confirm-chip-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
      .dsh-dw-confirm-impact-note{margin-top:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-confirm-tabs{flex:none;display:flex;gap:4px;margin-top:16px;padding:0 24px;border-bottom:.5px solid var(--dsw-alias-border-l2);overflow-x:auto;scrollbar-width:none}
      .dsh-dw-confirm-tabs::-webkit-scrollbar{display:none}
      .dsh-dw-confirm-tab{flex:none;height:30px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;font-weight:500;white-space:nowrap;cursor:pointer}
      .dsh-dw-confirm-tab[data-active="true"]{background:var(--dsw-alias-markdown-tag);color:var(--dsw-alias-label-primary)}
      .dsh-dw-confirm-tab:focus-visible,.dsh-dw-confirm-button:focus-visible,.dsh-dw-confirm-row:focus-visible,.dsh-dw-confirm-link:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
      @media(hover:hover){.dsh-dw-confirm-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
      .dsh-dw-confirm-body{flex:1;min-height:0;padding:16px 24px 18px;overflow-y:auto;overscroll-behavior:contain;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-confirm-section{margin-bottom:20px}
      .dsh-dw-confirm-section:last-child{margin-bottom:0}
      .dsh-dw-confirm-section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
      .dsh-dw-confirm-section-title{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;line-height:18px}
      .dsh-dw-confirm-count{color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:400;font-variant-numeric:tabular-nums}
      .dsh-dw-confirm-link{padding:2px 6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:16px;cursor:pointer}
      @media(hover:hover){.dsh-dw-confirm-link:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
      .dsh-dw-confirm-plan{display:flex;flex-direction:column;min-width:0}
      .dsh-dw-confirm-phase{display:flex;gap:10px;min-width:0}
      .dsh-dw-confirm-rail{display:flex;flex:none;flex-direction:column;align-items:center;width:22px;padding-top:8px}
      .dsh-dw-confirm-number{display:inline-flex;flex:none;align-items:center;justify-content:center;box-sizing:border-box;width:22px;height:22px;border:1px solid var(--dsw-alias-border-l2);border-radius:50%;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:1;font-variant-numeric:tabular-nums}
      .dsh-dw-confirm-phase[data-expanded="true"] .dsh-dw-confirm-number{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,var(--dsw-alias-border-l2));color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-confirm-connector{flex:1;width:1px;min-height:14px;margin:4px 0;background:var(--dsw-alias-border-l2)}
      .dsh-dw-confirm-phase-cell{flex:1;min-width:0;padding-bottom:8px}
      .dsh-dw-confirm-row{display:block;box-sizing:border-box;width:100%;margin:0;padding:7px 9px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      @media(hover:hover){.dsh-dw-confirm-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}
      .dsh-dw-confirm-row-head{display:flex;align-items:flex-start;gap:8px;min-width:0}
      .dsh-dw-confirm-row-main{flex:1;min-width:0}
      .dsh-dw-confirm-phase-title{display:flex;align-items:center;flex-wrap:wrap;gap:6px;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600;line-height:20px;overflow-wrap:anywhere}
      .dsh-dw-confirm-phase-desc{margin-top:2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
      .dsh-dw-confirm-phase-meta{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-top:7px;min-width:0}
      .dsh-dw-confirm-chevron{display:inline-flex;flex:none;align-items:center;justify-content:center;width:22px;height:22px;border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);transition:transform .14s ease}
      .dsh-dw-confirm-phase[data-expanded="true"] .dsh-dw-confirm-chevron{transform:rotate(90deg)}
      .dsh-dw-confirm-agent{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:1px 8px 1px 2px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px}
      .dsh-dw-confirm-agent-avatar{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;height:16px;border-radius:5px;color:#fff}
      .dsh-dw-confirm-agent-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-confirm-code-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:1px 7px;border-radius:var(--dsw-radius-sm);background:var(--dsw-specific-input-major,var(--dsw-alias-interactive-bg-hover));color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono);font-size:10px;line-height:17px;white-space:nowrap}
      .dsh-dw-confirm-badge{display:inline-flex;flex:none;align-items:center;gap:3px;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary);font-size:10px;line-height:17px;white-space:nowrap}
      .dsh-dw-confirm-badge[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-confirm-badge[data-tone="success"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 13%,transparent);color:var(--dsw-alias-state-success-primary)}
      .dsh-dw-confirm-badge[data-tone="muted"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-confirm-phase-detail{margin:6px 9px 10px 31px;padding:11px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
      .dsh-dw-confirm-detail-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px 18px}
      .dsh-dw-confirm-detail-item{min-width:0}
      .dsh-dw-confirm-detail-label{margin-bottom:3px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-confirm-detail-value{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;overflow-wrap:anywhere}
      .dsh-dw-confirm-detail-value[data-empty="true"]{color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-confirm-command{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-top:4px;min-width:0}
      .dsh-dw-confirm-command-name{color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-mono);font-size:10px;line-height:16px}
      .dsh-dw-confirm-command-args{min-width:0;overflow:hidden;color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-mono);font-size:10px;line-height:16px;text-overflow:ellipsis;white-space:nowrap}
      .dsh-dw-confirm-config{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
      .dsh-dw-confirm-config-item{padding:9px 10px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
      .dsh-dw-confirm-config-label{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-confirm-config-value{margin-top:2px;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
      .dsh-dw-confirm-list{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
      .dsh-dw-confirm-list-item{display:flex;align-items:flex-start;gap:7px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;overflow-wrap:anywhere}
      .dsh-dw-confirm-list-item-icon{flex:none;margin-top:2px;color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-confirm-list-item[data-risk="true"]{color:var(--dsw-alias-label-secondary)}
      .dsh-dw-confirm-list-item[data-risk="true"] .dsh-dw-confirm-list-item-icon{color:var(--dsw-alias-state-warn-primary)}
      .dsh-dw-confirm-entity{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;padding:7px 9px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
      .dsh-dw-confirm-entity-main{flex:1;min-width:0;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono);font-size:11px;line-height:17px;overflow-wrap:anywhere;white-space:normal}
      .dsh-dw-confirm-code{overflow:hidden;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
      .dsh-dw-confirm-code-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}
      .dsh-dw-confirm-code pre{max-height:46dvh;margin:0;padding:12px;overflow:auto;color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-mono);font-size:11px;line-height:17px;white-space:pre;tab-size:2;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .dsh-dw-confirm-empty{padding:12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
      .dsh-dw-confirm-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 24px 18px;border-top:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
      .dsh-dw-confirm-foot-note{min-width:0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-confirm-actions{display:flex;flex:none;align-items:center;gap:8px}
      .dsh-dw-confirm-button{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:32px;padding:0 14px;border:1px solid transparent;border-radius:var(--dsw-radius-md);font:inherit;font-size:12px;line-height:18px;font-weight:500;white-space:nowrap;cursor:pointer}
      .dsh-dw-confirm-button[data-variant="primary"]{background:var(--dsw-alias-state-business-primary);color:#fff}
      .dsh-dw-confirm-button[data-variant="secondary"]{border-color:var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary)}
      .dsh-dw-confirm-button[data-variant="ghost"]{background:transparent;color:var(--dsw-alias-label-tertiary)}
      .dsh-dw-confirm-button[disabled]{opacity:.45;cursor:default}
      @media(hover:hover){.dsh-dw-confirm-button:not([disabled]):hover{filter:brightness(1.06)}.dsh-dw-confirm-button[data-variant="secondary"]:not([disabled]):hover,.dsh-dw-confirm-button[data-variant="ghost"]:not([disabled]):hover{background:var(--dsw-alias-interactive-bg-hover);filter:none}}
      .dsh-dw-confirm-revise{flex:none;padding:12px 24px 0;border-top:.5px solid var(--dsw-alias-border-l2)}
      .dsh-dw-confirm-revise-label{display:block;margin-bottom:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-weight:500}
      .dsh-dw-confirm-textarea{display:block;box-sizing:border-box;width:100%;min-height:78px;max-height:180px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;resize:vertical}
      .dsh-dw-confirm-textarea:focus{outline:none;border-color:var(--dsw-alias-state-business-primary)}
      .dsh-dw-confirm-revise-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
      .dsh-dw-confirm-error{margin-top:8px;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}
      .dsh-dw-confirm-status{margin-top:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
      .dsh-dw-confirm-inline{position:relative;padding:12px}
      .dsh-dw-confirm-placeholder{min-height:120px}
      @media(max-width:640px){.dsh-dw-confirm-layer{padding:12px}.dsh-dw-confirm-dialog{max-height:calc(100dvh - 24px)}.dsh-dw-confirm-head{padding:16px 16px 12px}.dsh-dw-confirm-title{font-size:18px;line-height:26px}.dsh-dw-confirm-impact{margin:0 16px}.dsh-dw-confirm-tabs{padding:0 16px}.dsh-dw-confirm-body{padding:14px 16px}.dsh-dw-confirm-phase-detail{margin-left:0}.dsh-dw-confirm-foot{flex-wrap:wrap;padding:12px 16px 14px}.dsh-dw-confirm-actions{width:100%;justify-content:flex-end}.dsh-dw-confirm-foot-note{order:2;width:100%}.dsh-dw-confirm-revise{padding:10px 16px 0}}
    `

    function ConfirmationStyle() {
      return h('style', { 'data-plugin': 'dsh-dynamic-workflow-confirm' }, CONFIRM_CSS)
    }

    // -----------------------------------------------------------------------
    // Confirmation window: a rich composer takeover for this plugin's
    // `askConfirmation` question. The Host appends a link reference definition
    // (`[dwfconfirmation]: dwf-confirmation:v1:<base64>`) to the detail; Markdown
    // does not render definitions, so a session without this client half sees
    // only the readable fallback. The old HTML-comment form is still parsed.
    // -----------------------------------------------------------------------
    const CONFIRM_LINK_RE = /(?:^|\n)\[dwfconfirmation\]:\s*dwf-confirmation:v1:([A-Za-z0-9+/=]+)\s*(?:\n|$)/
    const CONFIRM_LEGACY_MARKER = '<!-- dwf-confirmation:v1:'
    /** Parsed cards by detail string; one dialog can re-render many times. */
    const confirmationCards = new Map()
    const CONFIRM_TABS = [
      ['plan', '执行计划'],
      ['commands', '命令与权限'],
      ['script', '脚本'],
    ]

    function decodeBase64Utf8(value) {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      const clean = String(value || '').replace(/[^A-Za-z0-9+/=]/g, '')
      let bits = 0
      let accumulator = 0
      let binary = ''
      for (let index = 0; index < clean.length; index += 1) {
        const char = clean.charAt(index)
        if (char === '=') break
        const six = alphabet.indexOf(char)
        if (six < 0) continue
        accumulator = (accumulator << 6) | six
        bits += 6
        if (bits >= 8) {
          bits -= 8
          binary += String.fromCharCode((accumulator >> bits) & 0xff)
        }
      }
      if (typeof TextDecoder === 'function') {
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
        return new TextDecoder().decode(bytes)
      }
      let text = ''
      for (let index = 0; index < binary.length;) {
        const code = binary.charCodeAt(index)
        index += 1
        if (code < 0x80) {
          text += String.fromCharCode(code)
        } else if (code < 0xe0) {
          text += String.fromCharCode(((code & 0x1f) << 6) | (binary.charCodeAt(index) & 0x3f))
          index += 1
        } else if (code < 0xf0) {
          text += String.fromCharCode(((code & 0x0f) << 12) | ((binary.charCodeAt(index) & 0x3f) << 6) | (binary.charCodeAt(index + 1) & 0x3f))
          index += 2
        } else {
          const point = ((code & 0x07) << 18) | ((binary.charCodeAt(index) & 0x3f) << 12) | ((binary.charCodeAt(index + 1) & 0x3f) << 6) | (binary.charCodeAt(index + 2) & 0x3f)
          const shifted = point - 0x10000
          text += String.fromCharCode(0xd800 + (shifted >> 10), 0xdc00 + (shifted & 0x3ff))
          index += 3
        }
      }
      return text
    }

    /**
     * Parse the structured card out of a question detail. Undefined means the
     * Host's generic question flow should own the card.
     */
    function parseConfirmationDetail(detail) {
      if (typeof detail !== 'string') return undefined
      if (confirmationCards.has(detail)) return confirmationCards.get(detail)
      let encoded
      const link = CONFIRM_LINK_RE.exec(detail)
      if (link !== null) {
        encoded = link[1]
      } else {
        // Backward compatibility: confirmations created before the marker moved
        // to a hidden link definition used an HTML comment.
        const start = detail.lastIndexOf(CONFIRM_LEGACY_MARKER)
        if (start >= 0) {
          const from = start + CONFIRM_LEGACY_MARKER.length
          const end = detail.indexOf(' -->', from)
          if (end >= 0) encoded = detail.slice(from, end)
        }
      }
      let card
      if (encoded !== undefined) {
        try {
          const parsed = JSON.parse(decodeBase64Utf8(encoded))
          if (parsed && typeof parsed === 'object' && parsed.version === 1 && parsed.task && parsed.impact && parsed.config && parsed.actions && Array.isArray(parsed.phases) && Array.isArray(parsed.commands) && Array.isArray(parsed.artifacts) && Array.isArray(parsed.holes)) card = parsed
        } catch {
          card = undefined
        }
      }
      if (confirmationCards.size >= 8) {
        const oldest = confirmationCards.keys().next()
        if (!oldest.done) confirmationCards.delete(oldest.value)
      }
      confirmationCards.set(detail, card)
      return card
    }

    /** Pure chain selector: elect only our own answerable confirmation card. */
    function selectWorkflowConfirmation(pending) {
      if (!pending || pending.kind !== 'question' || pending.review !== undefined) return null
      if (!Array.isArray(pending.questions) || pending.questions.length !== 1) return null
      const question = pending.questions[0]
      if (!question || typeof question.detail !== 'string') return null
      return parseConfirmationDetail(question.detail) === undefined ? null : pending
    }

    function confirmationTime(iso) {
      try {
        const date = new Date(iso)
        if (Number.isNaN(date.getTime())) return ''
        return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      } catch {
        return ''
      }
    }

    function sourceLabel(source) {
      if (source === 'saved') return '已保存工作流'
      if (source === 'path') return '脚本文件'
      if (source === 'inline') return '内联脚本'
      return '未知来源'
    }

    function riskLabel(risk) {
      if (risk === 'mixed') return '混合影响'
      if (risk === 'remote') return '远程影响'
      if (risk === 'network') return '网络访问'
      if (risk === 'local') return '本地影响'
      return '只读'
    }

    function riskTone(risk) {
      if (risk === 'mixed') return 'warn'
      if (risk === 'remote') return 'warn'
      if (risk === 'network') return 'business'
      if (risk === 'local') return 'business'
      return 'muted'
    }

    function confirmationMetaText(phase) {
      const parts = []
      if (phase.agents.length > 0) parts.push(phase.agents.length + ' 个子代理')
      if (phase.commands.length > 0) parts.push(phase.commands.length + ' 类命令')
      if (phase.artifacts.length > 0) parts.push(phase.artifacts.length + ' 个产物')
      if (phase.holes.length > 0) parts.push(phase.holes.length + ' 个洞')
      return parts.length > 0 ? parts.join(' · ') : '脚本逻辑阶段'
    }

    function warningGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M8 2.4 14 13H2L8 2.4Z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
        h('path', { d: 'M8 6.1v3.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('circle', { cx: 8, cy: 11.3, r: 0.75, fill: 'currentColor' }),
      )
    }

    function fileGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M4 2.5h5l3 3V13.5H4Z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('path', { d: 'M9 2.5v3.2h3', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
      )
    }

    function terminalGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('rect', { x: 2.2, y: 3.2, width: 11.6, height: 9.6, rx: 1.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'm5 6 2 2-2 2M8.8 10h2.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function copyGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }),
      )
    }

    function ConfirmationAvatar({ name }) {
      return h('span', {
        className: 'dsh-dw-confirm-agent-avatar',
        style: { background: agentColor(name) },
        'aria-hidden': true,
      }, robotGlyph(11))
    }

    function ConfirmationAgentChip({ name }) {
      return h('span', { className: 'dsh-dw-confirm-agent', title: '负责子代理：' + name },
        h(ConfirmationAvatar, { name }),
        h('span', { className: 'dsh-dw-confirm-agent-name' }, name),
      )
    }

    function ConfirmationCommandChip({ name }) {
      return h('span', { className: 'dsh-dw-confirm-code-chip', title: 'world.run 命令：' + name },
        terminalGlyph(10),
        name,
      )
    }

    function ConfirmationArtifactChip({ artifact }) {
      return h('span', {
        className: 'dsh-dw-confirm-code-chip',
        title: '预期产物：' + artifact.id + '（' + artifact.kind + (artifact.primary ? '，primary' : '') + '）',
      },
        fileGlyph(10),
        artifact.id,
      )
    }

    function ConfirmationRiskBadge({ risk }) {
      return h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': riskTone(risk) }, riskLabel(risk))
    }

    function ConfirmationPhaseDetail({ phase }) {
      const commandRows = phase.commands.length > 0
        ? phase.commands.map((command, index) => h('div', { key: 'command-' + index, className: 'dsh-dw-confirm-command' },
            h('span', { className: 'dsh-dw-confirm-command-name' }, command.name),
            command.samples.map((sample, sampleIndex) => h('span', { key: 'sample-' + sampleIndex, className: 'dsh-dw-confirm-command-args' },
              [ ...sample.args, ...(sample.dynamicArgs ? ['…'] : []) ].join(' ') || '（无参数）',
            )),
            h(ConfirmationRiskBadge, { risk: command.mixed ? 'mixed' : command.risk }),
          ))
        : h('span', { className: 'dsh-dw-confirm-detail-value', 'data-empty': 'true' }, '无 world.run 命令')

      const artifactRows = phase.artifacts.length > 0
        ? h('div', { className: 'dsh-dw-confirm-entity-list' }, phase.artifacts.map((artifact, index) => h('div', { key: 'artifact-' + index, className: 'dsh-dw-confirm-entity' },
            h('span', { className: 'dsh-dw-confirm-entity-main' }, artifact.id),
            h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': artifact.primary ? 'success' : 'muted' }, artifact.kind + (artifact.primary ? ' · primary' : '')),
          )))
        : h('span', { className: 'dsh-dw-confirm-detail-value', 'data-empty': 'true' }, '无')

      const prereq = phase.dependsOn.length > 0
        ? phase.dependsOn.join('、') + (phase.loopBack ? '（循环回边）' : '')
        : '无数据流依赖（执行顺序由脚本控制）'

      return h('div', { className: 'dsh-dw-confirm-phase-detail' },
        h('div', { className: 'dsh-dw-confirm-detail-grid' },
          h('div', { className: 'dsh-dw-confirm-detail-item' },
            h('div', { className: 'dsh-dw-confirm-detail-label' }, '阶段说明'),
            h('div', { className: 'dsh-dw-confirm-detail-value', 'data-empty': phase.description ? 'false' : 'true' },
              phase.description || '本阶段未写说明；可依据子代理、命令与产物判断。'),
          ),
          h('div', { className: 'dsh-dw-confirm-detail-item' },
            h('div', { className: 'dsh-dw-confirm-detail-label' }, '负责子代理'),
            phase.agents.length > 0
              ? h('div', { className: 'dsh-dw-confirm-chips' }, phase.agents.map((name) => h(ConfirmationAgentChip, { key: name, name })))
              : h('div', { className: 'dsh-dw-confirm-detail-value', 'data-empty': 'true' }, '本阶段没有声明子代理'),
          ),
          h('div', { className: 'dsh-dw-confirm-detail-item' },
            h('div', { className: 'dsh-dw-confirm-detail-label' }, '主要前置阶段'),
            h('div', { className: 'dsh-dw-confirm-detail-value' }, prereq),
          ),
          h('div', { className: 'dsh-dw-confirm-detail-item' },
            h('div', { className: 'dsh-dw-confirm-detail-label' }, '命令'),
            commandRows,
          ),
          h('div', { className: 'dsh-dw-confirm-detail-item' },
            h('div', { className: 'dsh-dw-confirm-detail-label' }, '预期产物'),
            artifactRows,
          ),
          phase.holes.length > 0 ? h('div', { className: 'dsh-dw-confirm-detail-item' },
            h('div', { className: 'dsh-dw-confirm-detail-label' }, '待补写的洞'),
            h('div', { className: 'dsh-dw-confirm-chips' }, phase.holes.map((hole, index) => h('span', {
              key: 'hole-' + index,
              className: 'dsh-dw-confirm-badge',
              'data-tone': hole.filled ? 'success' : 'warn',
            }, hole.name + '：' + hole.type + (hole.filled ? '（已填）' : '')))),
          ) : null,
        ),
      )
    }

    function ConfirmationPhaseRow({ phase, last, expanded, onToggle }) {
      const rowRef = React.useRef ? React.useRef(null) : { current: null }
      React.useEffect(() => {
        if (!expanded || !rowRef.current || typeof rowRef.current.scrollIntoView !== 'function') return
        rowRef.current.scrollIntoView({ block: 'nearest' })
      }, [expanded])
      const meta = []
      for (const name of phase.agents) meta.push(h(ConfirmationAgentChip, { key: 'agent-' + name, name }))
      if (phase.parallel) meta.push(h('span', { key: 'parallel', className: 'dsh-dw-confirm-badge' }, '并行'))
      if (phase.loop) meta.push(h('span', { key: 'loop', className: 'dsh-dw-confirm-badge', 'data-tone': 'warn' }, '循环'))
      for (const command of phase.commands) meta.push(h(ConfirmationCommandChip, { key: 'cmd-' + command.name, name: command.name }))
      for (const artifact of phase.artifacts) meta.push(h(ConfirmationArtifactChip, { key: 'artifact-' + artifact.id, artifact }))
      if (phase.holes.length > 0) meta.push(h('span', { key: 'holes', className: 'dsh-dw-confirm-badge', 'data-tone': 'warn' }, phase.holes.length + ' 个洞'))

      return h('div', { ref: rowRef, className: 'dsh-dw-confirm-phase', 'data-expanded': expanded, role: 'listitem' },
        h('div', { className: 'dsh-dw-confirm-rail' },
          h('span', { className: 'dsh-dw-confirm-number', 'aria-hidden': true }, String(phase.index)),
          last ? null : h('span', { className: 'dsh-dw-confirm-connector', 'aria-hidden': true }),
        ),
        h('div', { className: 'dsh-dw-confirm-phase-cell' },
          h('button', {
            type: 'button',
            className: 'dsh-dw-confirm-row',
            'aria-expanded': expanded,
            'aria-label': (expanded ? '收起阶段：' : '展开阶段：') + phase.name,
            onClick: onToggle,
          },
            h('div', { className: 'dsh-dw-confirm-row-head' },
              h('div', { className: 'dsh-dw-confirm-row-main' },
                h('div', { className: 'dsh-dw-confirm-phase-title' }, phase.name),
                h('div', { className: 'dsh-dw-confirm-phase-desc' }, phase.description || confirmationMetaText(phase)),
                meta.length > 0 ? h('div', { className: 'dsh-dw-confirm-phase-meta' }, meta) : null,
              ),
              h('span', { className: 'dsh-dw-confirm-chevron', 'aria-hidden': true }, chevronGlyph(14)),
            ),
          ),
          expanded ? h(ConfirmationPhaseDetail, { phase }) : null,
        ),
      )
    }

    function ConfirmationPlan({ card, expanded, onExpandedChange }) {
      const allExpanded = card.phases.length > 0 && card.phases.every((phase) => expanded[phase.index] === true)
      const toggleAll = () => {
        const next = {}
        if (!allExpanded) for (const phase of card.phases) next[phase.index] = true
        onExpandedChange(next)
      }
      const toggleOne = (index) => {
        onExpandedChange((current) => {
          const next = Object.assign({}, current)
          if (next[index]) delete next[index]
          else next[index] = true
          return next
        })
      }
      return h('section', { className: 'dsh-dw-confirm-section', 'aria-label': '阶段编排' },
        h('div', { className: 'dsh-dw-confirm-section-head' },
          h('span', { className: 'dsh-dw-confirm-section-title' },
            '阶段编排',
            h('span', { className: 'dsh-dw-confirm-count' }, card.phases.length + ' 个阶段'),
          ),
          card.phases.length > 0
            ? h('button', { type: 'button', className: 'dsh-dw-confirm-link', onClick: toggleAll }, allExpanded ? '全部收起' : '全部展开')
            : null,
        ),
        card.phases.length === 0
          ? h('div', { className: 'dsh-dw-confirm-empty' }, '脚本没有 phase 标记；运行会按脚本顺序执行，无法生成阶段编排。')
          : h('div', { className: 'dsh-dw-confirm-plan', role: 'list' }, card.phases.map((phase) => h(ConfirmationPhaseRow, {
              key: phase.index,
              phase,
              last: phase.index === card.phases.length,
              expanded: expanded[phase.index] === true,
              onToggle: () => toggleOne(phase.index),
            }))));
    }

    function ConfirmationCommands({ card }) {
      const config = [
        ['并发上限', String(card.config.maxConcurrency) + ' 个并发'],
        ['子代理模型', card.config.subagentModel || '继承会话模型'],
        ['确认有效期', confirmationTime(card.task.expiresAt) || card.task.expiresAt],
        ['来源', sourceLabel(card.task.source)],
      ]
      if (card.config.models.length > 0) config.push(['声明模型', card.config.models.join('、')])

      const commandRows = card.commands.length > 0
        ? card.commands.map((command) => {
            const phases = card.phases.filter((phase) => phase.commands.some((entry) => entry.name === command.name)).map((phase) => phase.name)
            const argsSamples = command.samples
              .map((sample) => [ ...sample.args, ...(sample.dynamicArgs ? ['…'] : []) ].join(' '))
              .filter((text) => text !== '')
            const fullCommand = command.name + (argsSamples.length > 0 ? ' ' + argsSamples.join(' · ') : '')
            return h('div', { key: command.name, className: 'dsh-dw-confirm-entity' },
              h('span', { className: 'dsh-dw-confirm-entity-main', title: fullCommand + '\n' + command.effects.join('；') },
                fullCommand,
              ),
              h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': riskTone(command.mixed ? 'mixed' : command.risk) }, riskLabel(command.mixed ? 'mixed' : command.risk)),
              phases.length > 0 ? h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': 'muted' }, phases.join('、')) : null,
            )
          })
        : h('div', { className: 'dsh-dw-confirm-empty' }, '本次运行没有 world.run 命令；不会在机器上执行外部命令。')

      const artifacts = card.artifacts.length > 0
        ? card.artifacts.map((artifact) => h('div', { key: artifact.id + artifact.kind, className: 'dsh-dw-confirm-entity' },
            h('span', { className: 'dsh-dw-confirm-entity-main' }, artifact.id),
            h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': artifact.primary ? 'success' : 'muted' }, artifact.kind + (artifact.primary ? ' · primary' : '')),
            artifact.phase ? h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': 'muted' }, artifact.phase) : null,
          ))
        : h('div', { className: 'dsh-dw-confirm-empty' }, '脚本没有声明 artifact。')

      const holes = card.holes.length > 0
        ? card.holes.map((hole) => h('div', { key: hole.name, className: 'dsh-dw-confirm-entity' },
            h('span', { className: 'dsh-dw-confirm-entity-main' }, hole.name + '：' + hole.type),
            h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': hole.filled ? 'success' : 'warn' }, hole.filled ? '已填' : '等待补写'),
            hole.phase ? h('span', { className: 'dsh-dw-confirm-badge', 'data-tone': 'muted' }, hole.phase) : null,
          ))
        : null

      return h(React.Fragment, null,
        h('section', { className: 'dsh-dw-confirm-section' },
          h('div', { className: 'dsh-dw-confirm-section-head' }, h('span', { className: 'dsh-dw-confirm-section-title' }, '运行配置')),
          h('div', { className: 'dsh-dw-confirm-config' }, config.map(([label, value]) => h('div', { key: label, className: 'dsh-dw-confirm-config-item' },
            h('div', { className: 'dsh-dw-confirm-config-label' }, label),
            h('div', { className: 'dsh-dw-confirm-config-value' }, value),
          ))),
        ),
        h('section', { className: 'dsh-dw-confirm-section' },
          h('div', { className: 'dsh-dw-confirm-section-head' },
            h('span', { className: 'dsh-dw-confirm-section-title' }, '执行影响'),
            h('span', { className: 'dsh-dw-confirm-count' }, card.impact.summary),
          ),
          h('div', { className: 'dsh-dw-confirm-chips' }, card.impact.changes.map((chip, index) => h('span', {
            key: 'change-' + index,
            className: 'dsh-dw-confirm-chip',
            'data-tone': chip.tone,
          }, chip.label))),
          h('div', { className: 'dsh-dw-confirm-chips' }, card.impact.permissions.map((permission, index) => h('span', {
            key: 'permission-' + index,
            className: 'dsh-dw-confirm-chip',
            title: permission.detail || '',
          }, '权限：' + permission.label))),
        ),
        h('section', { className: 'dsh-dw-confirm-section' },
          h('div', { className: 'dsh-dw-confirm-section-head' },
            h('span', { className: 'dsh-dw-confirm-section-title' }, '风险'),
            h('span', { className: 'dsh-dw-confirm-count' }, card.impact.risks.length + ' 条'),
          ),
          h('ul', { className: 'dsh-dw-confirm-list' }, card.impact.risks.map((risk, index) => h('li', {
            key: 'risk-' + index,
            className: 'dsh-dw-confirm-list-item',
            'data-risk': 'true',
          }, h('span', { className: 'dsh-dw-confirm-list-item-icon' }, warningGlyph(12)), h('span', null, risk)))),
        ),
        h('section', { className: 'dsh-dw-confirm-section' },
          h('div', { className: 'dsh-dw-confirm-section-head' },
            h('span', { className: 'dsh-dw-confirm-section-title' }, '命令白名单'),
            h('span', { className: 'dsh-dw-confirm-count' }, card.commands.length + ' 类'),
          ),
          h('div', { className: 'dsh-dw-confirm-list' }, commandRows),
        ),
        h('section', { className: 'dsh-dw-confirm-section' },
          h('div', { className: 'dsh-dw-confirm-section-head' },
            h('span', { className: 'dsh-dw-confirm-section-title' }, '预期产物'),
            h('span', { className: 'dsh-dw-confirm-count' }, card.artifacts.length + ' 个'),
          ),
          h('div', { className: 'dsh-dw-confirm-list' }, artifacts),
        ),
        holes !== null ? h('section', { className: 'dsh-dw-confirm-section' },
          h('div', { className: 'dsh-dw-confirm-section-head' },
            h('span', { className: 'dsh-dw-confirm-section-title' }, '待补写的洞'),
            h('span', { className: 'dsh-dw-confirm-count' }, card.holes.length + ' 个'),
          ),
          h('div', { className: 'dsh-dw-confirm-list' }, holes),
        ) : null,
      )
    }

    function ConfirmationScript({ card }) {
      const [copied, setCopied] = React.useState(false)
      const copy = () => {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(card.script).then(() => setCopied(true)).catch(() => setCopied(false))
          }
        } catch {
          setCopied(false)
        }
      }
      return h('section', { className: 'dsh-dw-confirm-section' },
        h('div', { className: 'dsh-dw-confirm-section-head' },
          h('span', { className: 'dsh-dw-confirm-section-title' }, '脚本全文'),
          h('button', { type: 'button', className: 'dsh-dw-confirm-link', onClick: copy }, copied ? '已复制' : '复制脚本'),
        ),
        h('div', { className: 'dsh-dw-confirm-code' },
          h('div', { className: 'dsh-dw-confirm-code-head' },
            h('span', null, 'TypeScript · ' + card.scriptLines + ' 行 · ' + card.task.draftPath),
            h('span', null, '只读'),
          ),
          h('pre', { tabIndex: 0, 'aria-label': '工作流脚本全文' }, card.script),
        ),
      )
    }

    function ConfirmationDialog(props) {
      const matched = props && props.matched
      const question = matched && Array.isArray(matched.questions) ? matched.questions[0] : undefined
      const card = question ? parseConfirmationDetail(question.detail) : undefined

      const [activeTab, setActiveTab] = React.useState('plan')
      const [expandedPhases, setExpandedPhases] = React.useState({})
      const [revising, setRevising] = React.useState(false)
      const [feedback, setFeedback] = React.useState('')
      const [submitting, setSubmitting] = React.useState(false)
      const [submitted, setSubmitted] = React.useState(false)
      const [error, setError] = React.useState('')
      const dialogRef = React.useRef ? React.useRef(null) : { current: null }

      React.useEffect(() => {
        setRevising(false)
        setFeedback('')
        setSubmitting(false)
        setSubmitted(false)
        setError('')
        setActiveTab('plan')
        setExpandedPhases({})
      }, [matched && matched.key])

      React.useEffect(() => {
        const dialog = dialogRef.current
        if (dialog && typeof dialog.focus === 'function') dialog.focus()
        if (typeof document === 'undefined' || !document.body) return undefined
        const previous = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => { document.body.style.overflow = previous }
      }, [])

      if (!card || !question || !matched) return null

      const actions = card.actions || {}

      const send = async (selected, custom) => {
        if (typeof matched.answer !== 'function') {
          setError('当前客户端无法提交这张确认卡；请在对话中回复主 agent。')
          return
        }
        setSubmitting(true)
        setError('')
        const answer = { id: question.id, selected: selected || [] }
        if (custom !== undefined && custom !== '') answer.custom = custom
        try {
          await matched.answer({ answers: [answer] })
          setSubmitted(true)
        } catch (reason) {
          setError(reason && reason.message ? String(reason.message) : '提交失败，请重试。')
        } finally {
          setSubmitting(false)
        }
      }

      const startRevise = () => {
        setRevising(true)
        if (typeof matched.engage === 'function') matched.engage()
      }

      const submitRevise = () => {
        const text = feedback.trim()
        if (text === '') void send([actions.revise])
        else void send([], text)
      }

      const onDialogKeyDown = (event) => {
        if (event.key === 'Escape') {
          if (revising) {
            event.preventDefault()
            setRevising(false)
          }
          return
        }
        if (event.key !== 'Tab' || !dialogRef.current || typeof document === 'undefined') return
        const focusable = dialogRef.current.querySelectorAll('button:not([disabled]),textarea:not([disabled]),input:not([disabled]),[href],[tabindex]:not([tabindex="-1"])')
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }

      const expires = confirmationTime(card.task.expiresAt)
      const meta = [['阶段', card.task.phaseCount]]
      if (card.task.agentCount > 0) meta.push(['子代理', card.task.agentCount])
      if (card.task.commandCount > 0) meta.push(['命令', card.task.commandCount])
      if (card.task.artifactCount > 0) meta.push(['产物', card.task.artifactCount])
      if (card.task.modelCount > 0) meta.push(['模型', card.task.modelCount])
      if (card.task.holeCount > 0) meta.push(['洞', card.task.holeCount])
      if (expires !== '') meta.push(['有效至', expires])

      const head = h('div', { className: 'dsh-dw-confirm-head' },
        h('div', { className: 'dsh-dw-confirm-eyebrow' },
          h('span', { className: 'dsh-dw-confirm-eyebrow-dot', 'aria-hidden': true }),
          '动态工作流 · 待确认',
        ),
        h('h2', { id: 'dsh-dw-confirm-title', className: 'dsh-dw-confirm-title' }, card.task.name),
        h('p', { className: 'dsh-dw-confirm-purpose', 'data-empty': card.task.purpose ? 'false' : 'true' },
          card.task.purpose || '作者未填写运行目的；请通过阶段、命令与脚本判断。'),
        h('div', { className: 'dsh-dw-confirm-meta' },
          meta.map(([label, value]) => h('span', { key: label, className: 'dsh-dw-confirm-meta-item' }, label + ' ' + value)),
          h('span', { className: 'dsh-dw-confirm-meta-item' }, sourceLabel(card.task.source)),
        ),
        h('div', { className: 'dsh-dw-confirm-draft', title: card.task.draftPath },
          fileGlyph(11),
          card.task.draftPath,
        ),
      )

      const impact = h('section', {
        className: 'dsh-dw-confirm-impact',
        'data-level': card.impact.level,
        'aria-label': '执行影响与权限',
      },
        h('div', { className: 'dsh-dw-confirm-impact-head' },
          h('span', { className: 'dsh-dw-confirm-impact-icon', 'aria-hidden': true }, warningGlyph(17)),
          h('div', { className: 'dsh-dw-confirm-impact-title' }, card.impact.summary),
        ),
        (() => {
          // Keep the banner balanced: remote/model/artifact impacts first, then
          // the remaining local ones, with a shortcut to the full list.
          const prioritized = []
          for (const tone of ['remote', 'model', 'artifact']) {
            for (const chip of card.impact.changes) if (chip.tone === tone) prioritized.push(chip)
          }
          const rest = card.impact.changes.filter((chip) => prioritized.indexOf(chip) === -1)
          const shown = prioritized.concat(rest).slice(0, 8)
          const hidden = card.impact.changes.length - shown.length
          return h('div', { className: 'dsh-dw-confirm-chips' },
            shown.map((chip, index) => h('span', {
              key: 'impact-' + index,
              className: 'dsh-dw-confirm-chip',
              'data-tone': chip.tone,
              title: chip.detail || '',
            }, chip.label)),
            hidden > 0 ? h('button', {
              type: 'button',
              className: 'dsh-dw-confirm-chip dsh-dw-confirm-chip-action',
              onClick: () => setActiveTab('commands'),
            }, '还有 ' + hidden + ' 项 · 查看详情') : null,
          )
        })(),
        h('div', { className: 'dsh-dw-confirm-impact-note' },
          '影响根据脚本静态推断；命令参数中的运行时值要在运行时才确定。批准后运行在后台开始，完成会自动通知，运行中不再逐条询问。'),
      )

      const tabs = h('div', { className: 'dsh-dw-confirm-tabs', role: 'tablist', 'aria-label': '确认详情' },
        CONFIRM_TABS.map(([key, label]) => h('button', {
          key,
          type: 'button',
          role: 'tab',
          id: 'dsh-dw-confirm-tab-' + key,
          'aria-selected': activeTab === key,
          'aria-controls': 'dsh-dw-confirm-panel-' + key,
          'data-active': activeTab === key,
          className: 'dsh-dw-confirm-tab',
          onClick: () => setActiveTab(key),
        }, label)),
      )

      const body = h('div', {
        className: 'dsh-dw-confirm-body',
        role: 'tabpanel',
        id: 'dsh-dw-confirm-panel-' + activeTab,
        'aria-labelledby': 'dsh-dw-confirm-tab-' + activeTab,
      }, activeTab === 'commands'
        ? h(ConfirmationCommands, { card })
        : activeTab === 'script'
          ? h(ConfirmationScript, { card })
          : h(ConfirmationPlan, { card, expanded: expandedPhases, onExpandedChange: setExpandedPhases }))

      const revise = revising ? h('div', { className: 'dsh-dw-confirm-revise' },
        h('label', { className: 'dsh-dw-confirm-revise-label', htmlFor: 'dsh-dw-confirm-feedback' }, actions.revise || '请求修改'),
        h('textarea', {
          id: 'dsh-dw-confirm-feedback',
          className: 'dsh-dw-confirm-textarea',
          value: feedback,
          placeholder: '说明要改什么：阶段拆分、命令、子代理、产物或脚本逻辑…',
          disabled: submitting || submitted,
          onFocus: () => { if (typeof matched.engage === 'function') matched.engage() },
          onChange: (event) => {
            setFeedback(event.target.value)
          },
        }),
        h('div', { className: 'dsh-dw-confirm-revise-actions' },
          h('button', { type: 'button', className: 'dsh-dw-confirm-button', 'data-variant': 'ghost', disabled: submitting || submitted, onClick: () => setRevising(false) }, '返回'),
          h('button', { type: 'button', className: 'dsh-dw-confirm-button', 'data-variant': 'primary', disabled: submitting || submitted, onClick: submitRevise },
            submitting ? '提交中…' : '提交修改意见'),
        ),
        h('div', { className: 'dsh-dw-confirm-status' }, '提交修改意见不会启动运行；反馈会回到主 agent，脚本改完后再弹出确认。'),
      ) : null

      const footer = h('div', { className: 'dsh-dw-confirm-foot' },
        h('div', { className: 'dsh-dw-confirm-foot-note' },
          submitted
            ? '已提交，等待宿主处理…'
            : revising
              ? '当前未运行任何东西；填写修改意见或返回。'
              : '待确认 · 批准后后台运行，完成会自动通知。'),
        submitted || revising
          ? null
          : h('div', { className: 'dsh-dw-confirm-actions' },
              h('button', { type: 'button', className: 'dsh-dw-confirm-button', 'data-variant': 'ghost', disabled: submitting, onClick: () => void send([actions.cancel]) }, actions.cancel || '取消'),
              h('button', { type: 'button', className: 'dsh-dw-confirm-button', 'data-variant': 'secondary', disabled: submitting, onClick: startRevise }, actions.revise || '请求修改'),
              h('button', { type: 'button', className: 'dsh-dw-confirm-button', 'data-variant': 'primary', disabled: submitting, onClick: () => void send([actions.approve]) },
                submitting ? '处理中…' : (actions.approve || '批准运行')),
            ),
      )

      const dialog = h('div', {
        ref: dialogRef,
        className: 'dsh-dw-confirm-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'dsh-dw-confirm-title',
        tabIndex: -1,
        onKeyDown: onDialogKeyDown,
      },
        head,
        impact,
        tabs,
        body,
        revise,
        error !== '' ? h('div', { className: 'dsh-dw-confirm-error', role: 'alert' }, error) : null,
        submitted ? h('div', { className: 'dsh-dw-confirm-status', role: 'status' }, '已提交，等待宿主处理…') : null,
        footer,
      )

      const layer = h('div', { className: 'dsh-dw-confirm-layer' },
        h('div', { className: 'dsh-dw-confirm-mask', 'aria-hidden': true }),
        dialog,
      )

      const content = h(React.Fragment, null, ConfirmationStyle(), layer)
      if (createPortal && typeof document !== 'undefined' && document.body) {
        return h(React.Fragment, null,
          createPortal(content, document.body),
          h('div', { className: 'dsh-dw-confirm-placeholder', 'aria-hidden': true }),
        )
      }
      return h('div', { className: 'dsh-dw-confirm-inline' }, content)
    }

    /**
     * Native dialog seat: measured placement above the pill and left-aligned
     * with it (the CSS anchor is only the pre-measure fallback), outside-pointer
     * /click and Escape dismissal, mirroring the Web UI's stat dialog and job
     * menu.
     */
    function useDockDialog(sessionKey) {
      const [open, setOpen] = React.useState(false)
      const rootRef = React.useRef ? React.useRef(null) : { current: null }
      const panelRef = React.useRef ? React.useRef(null) : { current: null }
      const rawId = React.useId ? React.useId() : 'fallback'
      const anchorName = '--dsh-dw-' + String(rawId).replace(/:/g, '')
      React.useEffect(() => { setOpen(false) }, [sessionKey])
      // Place against the pill's measured rect instead of trusting the CSS
      // anchor fallback: a tall panel next to the composer otherwise lands on
      // the pill (the anchor chain resolves to the window fallback on some
      // layouts). Right-align to the pill and open upward with an 8px gap.
      const usePlacement = React.useLayoutEffect || React.useEffect
      usePlacement(() => {
        if (!open || typeof window === 'undefined') return undefined
        const panel = panelRef.current
        const root = rootRef.current
        if (!panel || !root) return undefined
        const place = () => {
          const trigger = root.querySelector ? root.querySelector('.dsh-dw-pill') : null
          if (!trigger || typeof trigger.getBoundingClientRect !== 'function') return
          const rect = trigger.getBoundingClientRect()
          const width = window.innerWidth
          const height = window.innerHeight
          if (!(rect.width > 0) || !(rect.height > 0)) return
          const margin = 12
          const gap = 8
          const above = rect.top - margin - gap
          const below = height - rect.bottom - margin - gap
          panel.style.maxWidth = Math.min(400, width - margin * 2) + 'px'
          const panelWidth = panel.getBoundingClientRect ? panel.getBoundingClientRect().width : 0
          // Native composer popovers align their left edge with the trigger's
          // left edge. Clamp only when the measured width would leave the
          // viewport (the same job as native position-try fallbacks).
          const left = panelWidth > 0
            ? Math.max(margin, Math.min(rect.left, width - panelWidth - margin))
            : Math.max(margin, Math.min(rect.left, width - margin))
          panel.style.right = 'auto'
          panel.style.left = left + 'px'
          if (above >= 160 || above >= below) {
            panel.style.top = 'auto'
            panel.style.bottom = (height - rect.top + gap) + 'px'
            panel.style.maxHeight = Math.max(120, above) + 'px'
          } else {
            panel.style.bottom = 'auto'
            panel.style.top = (rect.bottom + gap) + 'px'
            panel.style.maxHeight = Math.max(120, below) + 'px'
          }
          try {
            panel.style.setProperty('position-try-fallbacks', 'none')
          } catch {
            // Older engines without position-try simply keep the inline sides.
          }
        }
        place()
        const frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(place) : 0
        window.addEventListener('resize', place)
        document.addEventListener('scroll', place, true)
        let observer
        try {
          const trigger = root.querySelector ? root.querySelector('.dsh-dw-pill') : null
          if (typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(() => place())
            if (trigger !== null) observer.observe(trigger)
            observer.observe(panel)
          }
        } catch {
          // Placement is still correct for the current geometry.
        }
        return () => {
          if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
          if (observer !== undefined) observer.disconnect()
          window.removeEventListener('resize', place)
          document.removeEventListener('scroll', place, true)
        }
      }, [open])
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
      const phaseAgents = Object.create(null)
      const timeline = new Map()
      const unassignedReports = []
      let provider = ''
      let currentPhase = ''
      let lastPhase = ''
      const touchPhase = (name) => {
        const clean = String(name || '').trim()
        if (clean === '') return undefined
        if (phases.indexOf(clean) === -1) phases.push(clean)
        let entry = timeline.get(clean)
        if (entry === undefined) {
          entry = { name: clean, agents: [], reports: [], logs: [], artifacts: [] }
          timeline.set(clean, entry)
        }
        return entry
      }
      const phaseEntry = (name) => {
        const entry = touchPhase(name)
        if (entry !== undefined && currentPhase === '') currentPhase = entry.name
        return entry
      }
      const setPhaseAgent = (entry, name, state) => {
        const existing = entry.agents.find((agent) => agent.name === name)
        if (existing !== undefined) existing.state = state
        else entry.agents.push({ name, state })
      }
      for (const raw of String(text || '').split('\n')) {
        const line = raw.trim()
        if (line === '') continue
        if (line.startsWith('[manifest] ')) {
          for (const name of line.slice(11).split('|')) if (name.trim() !== '') touchPhase(name.trim())
          continue
        }
        if (line.startsWith('[phase-agents] ')) {
          // JSON keeps phase names with spaces or pipes intact; older runs have
          // no such line and the timeline falls back to runtime agent events.
          try {
            const declared = JSON.parse(line.slice(15).trim())
            if (Array.isArray(declared)) {
              for (const item of declared) {
                if (item === null || typeof item !== 'object') continue
                const name = typeof item.phase === 'string' ? item.phase : ''
                if (name.trim() === '' || !Array.isArray(item.agents)) continue
                phaseAgents[name] = item.agents.filter((agent) => typeof agent === 'string' && agent !== '')
                touchPhase(name)
              }
            }
          } catch {
            // A malformed declaration line is not worth failing the whole panel.
          }
          continue
        }
        if (line.startsWith('[phase] ')) {
          const name = line.slice(8).trim()
          const entry = phaseEntry(name)
          if (entry !== undefined) {
            currentPhase = entry.name
            lastPhase = entry.name
          }
          continue
        }
        if (line.startsWith('[agent] ')) {
          const rest = line.slice(8).trim()
          const space = rest.lastIndexOf(' ')
          const name = space > 0 ? rest.slice(0, space) : rest
          const state = space > 0 ? rest.slice(space + 1) : 'idle'
          agents.set(name, state)
          if (currentPhase !== '') setPhaseAgent(phaseEntry(currentPhase), name, state)
          continue
        }
        if (line.startsWith('[artifact] ')) {
          const artifact = parseArtifactLine(line.slice(11).trim())
          artifacts.push(artifact)
          if (currentPhase !== '') phaseEntry(currentPhase).artifacts.push(artifact)
          continue
        }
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
          const report = { tag, item, raw: itemText }
          reports.push(report)
          if (currentPhase !== '') phaseEntry(currentPhase).reports.push(report)
          else unassignedReports.push(report)
          continue
        }
        logs.push(line)
        if (currentPhase !== '') phaseEntry(currentPhase).logs.push(line)
      }
      // Declared agents that never produced a runtime event stay visible as
      // pending responsibilities (a phase that has not started yet).
      for (const name of Object.keys(phaseAgents)) {
        const entry = touchPhase(name)
        if (entry === undefined) continue
        for (const agentName of phaseAgents[name]) {
          if (!entry.agents.some((agent) => agent.name === agentName)) entry.agents.push({ name: agentName, state: 'pending' })
        }
      }
      return {
        phases,
        agents: [...agents.entries()].map(([name, state]) => ({ name, state })),
        artifacts,
        presets,
        reports,
        provider,
        logs,
        phaseAgents,
        lastPhase,
        timeline: phases.map((name) => timeline.get(name)),
        unassignedReports,
      }
    }

    /**
     * Turn the parsed projection into the plan the timeline draws.
     *
     * Phase identity is the runtime progress name; agent states are the latest
     * per-phase event, and a phase that never started shows its statically
     * declared agents as pending. A completed phase implies all of its
     * responsible agents finished, because the engine only advances on settle.
     */
    /** The job's settlement detail can be truer than its five-value status. */
    function runStatusOf(row) {
      if (row === undefined || row === null) return ''
      const status = String(row.status || '')
      if (status === 'completed' && (row.detail === 'stopped' || row.detail === 'superseded')) return row.detail
      return status
    }

    function derivePlan(parsed, active) {
      const status = active !== undefined && active !== null ? runStatusOf(active) : ''
      // Settlement clears the live progress line, so the last entered phase
      // from the tagged stream is the durable fallback (notably for stopped runs).
      const progress = active !== undefined && active !== null && typeof active.progress === 'string' && active.progress !== ''
        ? active.progress
        : parsed.lastPhase || ''
      const currentIndex = parsed.phases.indexOf(progress)
      const completedAll = status === 'completed'
      const interrupted = status === 'failed' || status === 'errored' || status === 'killed' || status === 'superseded' || status === 'stopping' || status === 'stopped'
      const running = status === 'running' || status === 'requested'
      const entries = parsed.timeline && parsed.timeline.length > 0
        ? parsed.timeline
        : parsed.phases.map((name) => ({ name, agents: [], reports: [], logs: [], artifacts: [] }))
      const phases = entries.map((entry, position) => {
        let state
        if (completedAll) {
          // A run can return before a declared phase was ever entered; those
          // phases stay pending instead of being painted done. With no phase
          // event at all (an older run), keep the historical all-done reading.
          state = currentIndex < 0 || position <= currentIndex ? 'done' : 'pending'
        } else if (currentIndex >= 0 && position < currentIndex) state = 'done'
        else if (currentIndex >= 0 && position === currentIndex) state = running ? 'active' : interrupted ? 'interrupted' : 'active'
        else state = 'pending'
        const declared = (parsed.phaseAgents && parsed.phaseAgents[entry.name]) || []
        const observed = new Map((entry.agents || []).map((agent) => [agent.name, agent.state]))
        const names = []
        for (const name of declared) if (!names.includes(name)) names.push(name)
        for (const agent of entry.agents || []) if (!names.includes(agent.name)) names.push(agent.name)
        const agents = names.map((name) => {
          const raw = observed.get(name)
          let agentState
          if (state === 'done') agentState = 'done'
          else if (state === 'pending') agentState = 'pending'
          else if (state === 'interrupted') agentState = raw === 'busy' ? 'interrupted' : (raw === 'idle' || raw === 'done') ? 'done' : 'pending'
          else agentState = raw === 'busy' ? 'running' : (raw === 'idle' || raw === 'done') ? 'done' : 'pending'
          return { name, state: agentState }
        })
        return {
          name: entry.name,
          index: position,
          state,
          agents,
          doneAgents: agents.filter((agent) => agent.state === 'done').length,
          totalAgents: agents.length,
          reports: entry.reports || [],
          logs: entry.logs || [],
          artifacts: entry.artifacts || [],
        }
      })
      return {
        phases,
        completed: phases.filter((phase) => phase.state === 'done').length,
        total: phases.length,
        currentIndex,
        running,
        interrupted,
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
        if (!source || typeof source.getSnapshot !== 'function') return undefined
        // A reader that mounted before the deferred jobs service attached must
        // pick up the first snapshot even when no later update arrives.
        setSnapshot(source.getSnapshot())
        if (typeof source.subscribe !== 'function') return undefined
        return source.subscribe(() => setSnapshot(source.getSnapshot()))
      }, [source])
      return snapshot
    }

    /** Re-render once the deferred jobs service attaches, for late-mounted readers. */
    function useJobsAttach() {
      const [version, setVersion] = React.useState(0)
      React.useEffect(() => {
        const listener = () => setVersion((value) => value + 1)
        jobsAttachListeners.add(listener)
        return () => { jobsAttachListeners.delete(listener) }
      }, [])
      return version
    }

    function robotGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M8 2v1.6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('circle', { cx: 8, cy: 1.6, r: 1, fill: 'currentColor' }),
        h('rect', { x: 2.4, y: 3.6, width: 11.2, height: 8.8, rx: 2.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
        h('circle', { cx: 5.9, cy: 7.9, r: 1.05, fill: 'currentColor' }),
        h('circle', { cx: 10.1, cy: 7.9, r: 1.05, fill: 'currentColor' }),
        h('path', { d: 'M6.2 10.7h3.6', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      )
    }

    function checkGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M4.6 8.2l2.2 2.2 4.6-4.8', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function chevronGlyph(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M6 4l4 4-4 4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function agentColor(name) {
      const text = String(name || '')
      let hash = 0
      for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) >>> 0
      return AGENT_COLORS[hash % AGENT_COLORS.length]
    }

    function clipText(value, max) {
      const clean = String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim()
      return clean.length > max ? clean.slice(0, max - 1) + '…' : clean
    }

    function AgentAvatar({ name, size }) {
      const edge = size || 16
      return h('span', {
        className: 'dsh-dw-chip-avatar',
        style: { width: edge, height: edge, background: agentColor(name) },
        'aria-hidden': true,
      }, robotGlyph(Math.max(10, edge - 5)))
    }

    function AgentChip({ agent }) {
      return h('span', {
        className: 'dsh-dw-chip',
        'data-state': agent.state,
        title: agent.name + ' · ' + (AGENT_STATE_LABEL[agent.state] || agent.state),
      },
        h(AgentAvatar, { name: agent.name }),
        h('span', { className: 'dsh-dw-chip-name' }, agent.name),
        agent.state === 'running' ? h('span', { className: 'dsh-dw-chip-dot', 'aria-hidden': true }) : null,
      )
    }

    /** The one-line activity under an active (or interrupted) stage. */
    function phaseNote(phase) {
      if (phase.state !== 'active' && phase.state !== 'interrupted') return ''
      const logs = phase.logs.filter((line) => line.trim() !== '')
      if (logs.length > 0) {
        const prefix = phase.state === 'active' ? '正在执行 · ' : '已中断 · '
        return prefix + clipText(logs[logs.length - 1], 72)
      }
      if (phase.state === 'interrupted') return '已中断'
      const running = phase.agents.filter((agent) => agent.state === 'running').map((agent) => agent.name)
      return running.length > 0 ? '正在执行 · ' + clipText(running.join('、'), 48) : '正在执行'
    }

    function PhaseNodeMark({ phase }) {
      if (phase.state === 'done') return h('span', { className: 'dsh-dw-node', 'data-state': 'done', 'aria-hidden': true }, checkGlyph(11))
      if (phase.state === 'active') return h('span', { className: 'dsh-dw-node', 'data-state': 'active', 'aria-hidden': true })
      if (phase.state === 'interrupted') return h('span', { className: 'dsh-dw-node', 'data-state': 'interrupted', 'aria-hidden': true }, '!')
      return h('span', { className: 'dsh-dw-node', 'data-state': 'pending', 'aria-hidden': true }, String(phase.index + 1))
    }

    function PlanProgress({ completed, total }) {
      const percent = total > 0 ? Math.round((completed / total) * 100) : 0
      return h('div', {
        className: 'dsh-dw-progress',
        role: 'progressbar',
        'aria-label': '阶段完成进度',
        'aria-valuemin': 0,
        'aria-valuemax': total,
        'aria-valuenow': completed,
      }, h('span', { className: 'dsh-dw-progress-fill', style: { width: percent + '%' } }))
    }

    function PhaseTimeline({ plan, onOpen }) {
      return h('div', { className: 'dsh-dw-timeline', role: 'list' },
        plan.phases.map((phase) => {
          const note = phaseNote(phase)
          const last = phase.index === plan.phases.length - 1
          const stateLabel = PHASE_STATE_LABEL[phase.state] || phase.state
          return h('div', {
            key: 'phase-' + phase.index,
            className: 'dsh-dw-stage-item',
            role: 'listitem',
          },
            h('button', {
              type: 'button',
              className: 'dsh-dw-stage',
              'data-state': phase.state,
              title: '查看「' + phase.name + '」的阶段详情',
              'aria-label': phase.name + ' · ' + stateLabel + ' · ' + phase.doneAgents + '/' + phase.totalAgents + ' 个责任人已完成',
              onClick: () => onOpen(phase),
            },
              h('span', { className: 'dsh-dw-rail', 'aria-hidden': true },
                h(PhaseNodeMark, { phase }),
                last ? null : h('span', { className: 'dsh-dw-line', 'data-state': phase.state === 'done' ? 'done' : phase.state === 'interrupted' ? 'interrupted' : 'idle' }),
              ),
              h('span', { className: 'dsh-dw-stage-main' },
                h('span', { className: 'dsh-dw-stage-head' },
                  h('span', { className: 'dsh-dw-stage-title' }, phase.name),
                  h('span', { className: 'dsh-dw-stage-tail' },
                    h('span', { className: 'dsh-dw-stage-count', title: '已完成 ' + phase.doneAgents + ' / 共 ' + phase.totalAgents + ' 个责任人' }, phase.doneAgents + '/' + phase.totalAgents),
                    chevronGlyph(12),
                  ),
                ),
                phase.agents.length > 0
                  ? h('span', { className: 'dsh-dw-chips' }, phase.agents.map((agent) => h(AgentChip, { key: agent.name, agent })))
                  : null,
                note !== '' ? h('span', { className: 'dsh-dw-stage-note', title: note }, note) : null,
              ),
            ),
          )
        }),
      )
    }

    function findJobRow(snapshot, sessionId, jobId) {
      const rowsBySession = (snapshot && snapshot.rows) || {}
      if (jobId !== '') {
        for (const key of Object.keys(rowsBySession)) {
          for (const row of rowsBySession[key] || []) if (String(row.id) === String(jobId)) return row
        }
      }
      if (sessionId !== '') {
        for (const row of rowsBySession[sessionId] || []) if (row.kind === 'workflow') return row
      }
      return undefined
    }

    function prettyJson(value) {
      try {
        const text = JSON.stringify(value, null, 2)
        if (text === undefined) return String(value)
        return text.length > 8000 ? text.slice(0, 8000) + '\n…（已截断）' : text
      } catch {
        return String(value)
      }
    }

    function isPrimitive(value) {
      return value === null || value === undefined || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    }

    /**
     * Readable projection of one reported item: objects become field grids,
     * arrays become lists, and only values nested past a readable depth fall
     * back to formatted JSON. This is the human answer to the raw `{…}` line.
     */
    function reportText(value) {
      const text = value === null ? 'null' : value === undefined ? '—' : String(value)
      return text.length > 4000 ? text.slice(0, 4000) + '\n…（已截断）' : text
    }

    function renderReportValue(value, depth) {
      if (isPrimitive(value)) {
        return h('span', { className: 'dsh-dw-detail-value' }, reportText(value))
      }
      if (depth >= 3) return h('pre', { className: 'dsh-dw-detail-code' }, prettyJson(value))
      if (Array.isArray(value)) {
        if (value.length === 0) return h('span', { className: 'dsh-dw-detail-empty' }, '（空数组）')
        return h('ul', { className: 'dsh-dw-detail-list' },
          value.slice(0, 100).map((item, index) => h('li', { key: 'item-' + index }, renderReportValue(item, depth + 1))),
        )
      }
      const entries = Object.keys(value)
      if (entries.length === 0) return h('span', { className: 'dsh-dw-detail-empty' }, '（空对象）')
      return h('div', { className: 'dsh-dw-detail-fields' },
        entries.map((key) => h('div', { key: 'field-' + key, style: { display: 'contents' } },
          h('span', { className: 'dsh-dw-detail-key', title: key }, key),
          renderReportValue(value[key], depth + 1),
        )),
      )
    }

    function ReportValue({ value }) {
      return renderReportValue(value, 0)
    }

    function ReportItem({ report, index }) {
      return h('div', { className: 'dsh-dw-detail-item' },
        h('div', { className: 'dsh-dw-detail-item-head' },
          h('span', { className: 'dsh-dw-detail-item-index' }, '#' + (index + 1)),
          report.tag && report.tag !== '-' ? h('span', { className: 'dsh-dw-kind' }, report.tag) : null,
        ),
        h(ReportValue, { value: report.item }),
      )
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

    /** Chip title of one phase page; navigation params carry the phase name. */
    function PhaseDetailTitle(props) {
      let phase = ''
      try {
        const info = props && typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
        const params = info && info.tab && info.tab.navigation ? info.tab.navigation.params : undefined
        if (params !== null && typeof params === 'object' && typeof params.phase === 'string') phase = params.phase
      } catch {
        phase = ''
      }
      return phase !== '' ? '阶段 · ' + clipText(phase, 16) : '任务阶段'
    }

    function observedTextOf(snapshot, jobId) {
      const observed = (snapshot && snapshot.observed) || {}
      return (observed[jobId] && observed[jobId].text) || ''
    }

    /**
     * One phase's independent right-sidebar page.
     *
     * Params are navigation, not layout state: after a page reload the tab
     * record survives but its params do not. The body then says so instead of
     * guessing a phase, because the run it came from may have been amended.
     */
    function PhaseDetailBody(props) {
      useJobsAttach()
      let info
      try {
        info = props && typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
      } catch {
        info = undefined
      }
      const params = info && info.tab && info.tab.navigation ? info.tab.navigation.params : undefined
      const jobId = params !== null && typeof params === 'object' && typeof params.jobId === 'string' ? params.jobId : ''
      const phaseName = params !== null && typeof params === 'object' && typeof params.phase === 'string' ? params.phase : ''
      const sessionId = props.sessionId !== undefined && props.sessionId !== null
        ? String(props.sessionId)
        : params !== null && typeof params === 'object' && typeof params.sessionId === 'string' ? params.sessionId : ''
      const source = typeof props.jobsSource === 'function' ? props.jobsSource() : undefined
      const snapshot = useJobsSnapshot(source)
      React.useEffect(() => {
        if (jobId === '' || typeof props.observe !== 'function') return undefined
        try {
          return props.observe(sessionId, jobId)
        } catch (error) {
          console.error('[dynamic-workflow] observe phase job failed', error)
          return undefined
        }
      }, [jobId, sessionId, source])
      const row = findJobRow(snapshot, sessionId, jobId)
      const parsed = parseJobText(row ? observedTextOf(snapshot, row.id) : '')
      const plan = derivePlan(parsed, row)
      const phase = plan.phases.find((entry) => entry.name === phaseName)

      let content
      if (row === undefined) {
        content = h('div', { className: 'dsh-dw-detail-empty' },
          '无法读取这个阶段：对应的运行可能已经结束、被修订或不在当前会话。请回到输入框下方的「工作流」面板重新打开。',
        )
      } else if (phase === undefined) {
        content = h('div', { className: 'dsh-dw-detail-empty' },
          phaseName === ''
            ? '这个标签页没有保留阶段导航参数（刷新页面会丢失）。请回到「工作流」面板重新点击阶段。'
            : '阶段「' + phaseName + '」不在当前运行中；运行可能已被修订，或阶段名已经变化。',
        )
      } else {
        const sections = []
        sections.push(h('section', { key: 'agents', className: 'dsh-dw-detail-section' },
          h('div', { className: 'dsh-dw-detail-section-head' },
            h('span', null, '责任人'),
            h('span', { className: 'dsh-dw-count' }, String(phase.totalAgents)),
          ),
          phase.agents.length > 0
            ? phase.agents.map((agent) => h('div', { key: agent.name, className: 'dsh-dw-agent-row' },
                h(AgentAvatar, { name: agent.name, size: 18 }),
                h('span', { className: 'dsh-dw-agent-name', title: agent.name }, agent.name),
                h('span', { className: 'dsh-dw-agent-state', 'data-state': agent.state }, AGENT_STATE_LABEL[agent.state] || agent.state),
              ))
            : h('div', { className: 'dsh-dw-detail-empty' }, '这个阶段还没有记录到责任人。'),
        ))
        sections.push(h('section', { key: 'reports', className: 'dsh-dw-detail-section' },
          h('div', { className: 'dsh-dw-detail-section-head' },
            h('span', null, '任务条目'),
            h('span', { className: 'dsh-dw-count' }, String(phase.reports.length)),
          ),
          phase.reports.length > 0
            ? phase.reports.map((report, index) => h(ReportItem, { key: 'report-' + index, report, index }))
            : h('div', { className: 'dsh-dw-detail-empty' }, '这个阶段还没有向面板报告条目。'),
        ))
        if (phase.artifacts.length > 0) {
          sections.push(h('section', { key: 'artifacts', className: 'dsh-dw-detail-section' },
            h('div', { className: 'dsh-dw-detail-section-head' },
              h('span', null, '产物'),
              h('span', { className: 'dsh-dw-count' }, String(phase.artifacts.length)),
            ),
            phase.artifacts.map((artifact, index) => {
              const path = artifact.artifactPath
              return h('div', { key: 'artifact-' + index, className: 'dsh-dw-detail-artifact' },
                h('span', { className: 'dsh-dw-kind' }, artifact.kind || 'artifact'),
                h('span', { className: 'dsh-dw-detail-artifact-main', title: artifact.id + (artifact.title ? ' · ' + artifact.title : '') },
                  artifact.id + ' · v' + artifact.version + (artifact.title ? ' · ' + artifact.title : ''),
                ),
                path !== '' && typeof props.openArtifact === 'function'
                  ? h('button', { type: 'button', className: 'dsh-dw-action', onClick: () => props.openArtifact(path) }, '打开')
                  : null,
              )
            }),
          ))
        }
        if (phase.logs.length > 0) {
          sections.push(h('section', { key: 'logs', className: 'dsh-dw-detail-section' },
            h('div', { className: 'dsh-dw-detail-section-head' },
              h('span', null, '本阶段日志'),
              h('span', { className: 'dsh-dw-count' }, String(phase.logs.length)),
            ),
            h('pre', { className: 'dsh-dw-mono dsh-dw-log' }, phase.logs.slice(-30).join('\n')),
          ))
        }
        content = sections
      }

      return h('div', { className: 'dsh-dw-detail' },
        h(PanelStyle),
        h('div', { className: 'dsh-dw-detail-head' },
          h('div', { className: 'dsh-dw-detail-eyebrow' },
            phase === undefined
              ? '任务阶段'
              : '任务阶段 · 第 ' + String(phase.index + 1) + ' / ' + String(plan.total) + ' 阶段',
          ),
          h('div', { className: 'dsh-dw-detail-title-row' },
            h('h2', { className: 'dsh-dw-detail-title' }, phase === undefined ? (phaseName || '阶段详情') : phase.name),
            phase === undefined ? null : h('span', { className: 'dsh-dw-state-badge', 'data-state': phase.state }, PHASE_STATE_LABEL[phase.state] || phase.state),
          ),
          row === undefined ? null : h('div', { className: 'dsh-dw-detail-run', title: String(row.label || '') }, runName(row.label) + ' · ' + (STATUS_LABEL[runStatusOf(row)] || runStatusOf(row))),
        ),
        content,
      )
    }

    function PhaseDetail(props) {
      try {
        return h(PhaseDetailBody, props)
      } catch (error) {
        console.error('[dynamic-workflow] phase detail crashed', error)
        return h('div', { className: 'dsh-dw-detail' },
          h(PanelStyle),
          h('div', { className: 'dsh-dw-detail-empty' }, '阶段详情渲染失败。运行本身不受影响，请刷新页面后重试。'),
        )
      }
    }

    function PanelBody(props) {
      const jobsVersion = useJobsAttach()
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
      }, [sessionId, jobsVersion])
      React.useEffect(() => {
        if (!sessionId || !active || typeof props.observe !== 'function') return undefined
        return (props.observe || observeVia)(sessionId, active.id)
      }, [sessionId, active && active.id, jobsVersion])

      const observed = active ? ((observedById[active.id] && observedById[active.id].text) || '') : ''
      const parsed = active
        ? parseJobText(observed)
        : { phases: [], agents: [], artifacts: [], presets: [], reports: [], provider: '', logs: [], phaseAgents: {}, timeline: [], unassignedReports: [], lastPhase: '' }
      const plan = derivePlan(parsed, active)
      const current = active ? (active.progress || '') : ''
      const runStatus = active ? runStatusOf(active) : ''
      const statusText = !active
        ? '待运行'
        : runStatus === 'running'
          ? (parsed.provider.indexOf('waiting') === 0 ? '等待 provider' : current || '运行中')
          : (STATUS_LABEL[runStatus] || runStatus)
      const state = active ? dotState(runStatus) : 'idle'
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
        if (plan.total > 0) {
          sections.push(h('section', {
            key: 'plan',
            'aria-label': '阶段时间轴',
          }, h(PhaseTimeline, {
            plan,
            onOpen: (phase) => {
              const opened = openPhaseTab(sessionId, active.id, phase.name)
              if (opened) dialog.setOpen(false)
            },
          })))
        } else {
          sections.push(h('div', { key: 'no-plan', className: 'dsh-dw-empty' }, '本次运行没有 phase 标记，无法生成阶段时间轴。运行日志与产物仍可在下方查看。'))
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
        if (parsed.unassignedReports.length > 0) {
          sections.push(h('section', { key: 'unassigned', className: 'dsh-dw-section' },
            h('div', { className: 'dsh-dw-section-title' },
              h('span', null, '未归入阶段的条目'),
              h('span', { className: 'dsh-dw-count' }, String(parsed.unassignedReports.length)),
            ),
            parsed.unassignedReports.slice(-10).map((report, position) => h(ReportItem, { key: 'unassigned-' + position, report, index: position })),
          ))
        }
        if (parsed.logs.length > 0) {
          sections.push(h('details', { key: 'logs', className: 'dsh-dw-more' },
            h('summary', null, '运行日志 · ' + parsed.logs.length + ' 行'),
            h('pre', { className: 'dsh-dw-mono dsh-dw-log' }, parsed.logs.slice(-40).join('\n')),
          ))
        }
      }

      const panel = h(NativeMenuSurface || 'div', {
        ref: dialog.panelRef,
        className: 'dsh-dw-menu',
        'data-fallback': NativeMenuSurface ? undefined : 'true',
        'data-status': active ? active.status : 'idle',
        role: 'dialog',
        'aria-label': '任务执行计划',
        style: { positionAnchor: dialog.anchorName },
      },
        h('div', { className: 'dsh-dw-head' },
          h('span', { className: 'dsh-dw-title' },
            NativeIconLayers ? h(NativeIconLayers, { size: 14 }) : null,
            '任务执行计划',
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
        active
          ? h('div', { className: 'dsh-dw-plan-meta' },
              h('span', { className: 'dsh-dw-run', title: String(active.label || '') }, runName(active.label)),
              plan.total > 0 ? h('span', { className: 'dsh-dw-plan-count' }, plan.completed + ' / ' + plan.total + ' 阶段完成') : null,
            )
          : null,
        active && plan.total > 0 ? h(PlanProgress, { completed: plan.completed, total: plan.total }) : null,
        active
          ? sections
          : h('div', { className: 'dsh-dw-empty' }, '本会话暂无工作流运行。用 /workflow 发起一次，运行中的阶段、责任子代理、条目与产物会显示在这里。'),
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
        // The bundle page owns these settings now: the section sits above
        // `包含的组件`, and `动态工作流` in that list keeps its plain row shape.
        registerBundleSettings(ctx)

        // Rich confirmation window: the chain is priority-ordered lowest first,
        // so -100 is elected before the generic question composer. The selector
        // declines every question without this plugin's marker, which keeps the
        // native card in charge of all other questions.
        try {
          ctx.slots.inject('conversation.composer', () => ctx.slots.register({
            name: 'conversation.composer',
            priority: -100,
            select: selectWorkflowConfirmation,
            registrant: 'dsh-dynamic-workflow',
          }, ConfirmationDialog))
          console.info('[dynamic-workflow] confirmation composer registered')
        } catch (error) {
          console.error('[dynamic-workflow] confirmation composer registration failed', error)
        }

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
          for (const listener of [...jobsAttachListeners]) {
            try {
              listener()
            } catch (error) {
              console.error('[dynamic-workflow] jobs attach listener failed', error)
            }
          }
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
              sidebarService = inner.sidebarRight || (typeof inner.get === 'function' ? inner.get('sidebarRight') : undefined)
              console.info('[dynamic-workflow] sidebar service attached=' + String(Boolean(sidebarService)))
            })
          } catch (error) {
            console.error('[dynamic-workflow] sidebar injection failed', error)
          }
        }

        // One independent page per phase. The type is a page (no globs): the
        // panel opens it by kind with the run + phase in navigation params, and
        // `multiple` gives every open its own content identity.
        if (typeof ctx.inject === 'function') {
          try {
            ctx.inject(['sidebarRightTabs'], (inner) => {
              const tabs = inner.sidebarRightTabs || (typeof inner.get === 'function' ? inner.get('sidebarRightTabs') : undefined)
              if (tabs === undefined || tabs === null || typeof tabs.register !== 'function') {
                console.warn('[dynamic-workflow] sidebarRightTabs unavailable; phase details stay closed')
                return
              }
              const register = () => {
                try {
                  return tabs.register({
                    id: DETAIL_TAB_ID,
                    kind: DETAIL_TAB_KIND,
                    multiple: true,
                    priority: 'extension',
                    title: () => '任务阶段',
                  })
                } catch (error) {
                  console.error('[dynamic-workflow] phase detail type registration failed', error)
                  return () => undefined
                }
              }
              if (typeof ctx.effect === 'function') ctx.effect(register, 'dynamic-workflow: phase detail type')
              else register()
              console.info('[dynamic-workflow] phase detail tab type registered')
            })
          } catch (error) {
            console.error('[dynamic-workflow] phase detail tab registration failed', error)
          }
        }
        try {
          ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: DETAIL_TAB_ID,
            inject: (sessionId) => ({
              sessionId,
              jobsSource: () => (jobsService && jobsService.state),
              observe: (sid, id) => observeVia(sid, id),
              openArtifact: (path) => openArtifact(sessionId, path),
            }),
          }, PhaseDetail))
          ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: DETAIL_TAB_ID,
          }, PhaseDetailTitle))
        } catch (error) {
          console.error('[dynamic-workflow] phase detail body registration failed', error)
        }

        console.info('[dynamic-workflow] client loaded')

        // The slash source shows a native-looking row in sessions where the
        // Host catalog does not own the workflow entry.
        try {
          if (typeof ctx.effect === 'function') {
            ctx.effect(() => installWorkflowEntry(ctx), 'dynamic-workflow: native command row')
          } else {
            installWorkflowEntry(ctx)
          }
        } catch (error) {
          console.error('[dynamic-workflow] native command row setup failed', error)
        }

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
      // Test seam: the settings model and the slot panel are unit-tested without a browser.
      __createSettingsController: createSettingsController,
      __SettingsPanel: SettingsPanel,
      __BundleSettingsPanel: BundleSettingsPanel,
      __settingsFields: SETTINGS_FIELDS,
      // Test seam: the parsing/projection contracts are unit-tested without a browser.
      __parseJobText: parseJobText,
      __derivePlan: derivePlan,
      __presetData: presetData,
      __parseArtifactLine: parseArtifactLine,
      __parseConfirmationDetail: parseConfirmationDetail,
      __selectWorkflowConfirmation: selectWorkflowConfirmation,
      __ConfirmationDialog: ConfirmationDialog,
      // Test seam: the native row and its argument grammar.
      __workflowDirective: workflowDirective,
      __workflowCommandRow: () => ({
        name: WORKFLOW_COMMAND_NAME,
        label: WORKFLOW_COMMAND_LABEL,
        description: WORKFLOW_COMMAND_DESCRIPTION,
        definitionId: WORKFLOW_DEFINITION_ID,
      }),
      __parseWorkflowLine: parseWorkflowLine,
      __workflowClaim: workflowClaim,
      __installWorkflowEntry: installWorkflowEntry,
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
