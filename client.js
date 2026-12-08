/**
 * Prompt polish — Client half.
 *
 * Two registrations, split by scope: a Session-scoped trigger in the composer
 * tool row owns the composer hooks (draft, phase, selection, setDraft), and a
 * root-scoped floating card in `shell.overlay` renders the panel without taking
 * layout space from the conversation. The trigger publishes its actions into a
 * small store so the card can read the draft and replace it.
 *
 * The request runs in the background: the card is non-modal, closing it does
 * not cancel, and the result only lands when the draft still matches what was
 * submitted.
 */

window.__ModuleLoader__.load({
  id: 'dsh-prompt-improver',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'prompt-polish'
    const ENDPOINT = 'prompt-polish/optimize'
    const STORAGE_KEY = 'dsh.prompt-polish.directions.v1'
    const LENGTH_KEY = 'dsh.prompt-polish.length.v1'
    const FOCUS_KEY = 'dsh.prompt-polish.focus.v1'
    const FOCUS_LIMIT = 200

    /** Initial emphasis note per locale, before the user edits the field. */
    const DEFAULT_FOCUS = {
      zh: '不要输出一大段没有意义的文字浪费token；目的未达成时不要交付，每次交付之前想清楚能不能做的更好，你自己能发现的问题，对下一步有想法就自己实现，不要装傻。',
      en: 'Do not output long stretches of meaningless text that waste tokens. Do not deliver unless the goal is met. Before each delivery, think about whether it can be done better. Fix the problems you can find yourself. If you have an idea for the next step, implement it yourself instead of playing dumb.',
    }

    /** Manual length targets; `auto` keeps the shared policy's own rule. */
    const LENGTH_OPTIONS = ['auto', 'shorter', 'same', 'longer']

    /** Directions the Host policy knows, in display order. */
    const PRIMARY_DIRECTIONS = ['role', 'detail', 'deliverable', 'guard']
    const EXTRA_DIRECTIONS = ['context', 'goal', 'acceptance', 'audience']
    const DIRECTIONS = PRIMARY_DIRECTIONS.concat(EXTRA_DIRECTIONS)
    const DEFAULT_DIRECTIONS = PRIMARY_DIRECTIONS.slice()

    /** Host error codes mapped onto dictionary keys. */
    const ERROR_KEYS = {
      'empty-draft': 'empty',
      'too-long': 'tooLong',
      'no-model': 'noModel',
      'bad-scope': 'selectionChanged',
      'bad-body': 'failed',
      'model-failed': 'failed',
    }

    const STRINGS = {
      zh: {
        action: '优化提示词',
        title: '提示词优化',
        close: '关闭',
        optimize: '优化',
        retry: '重试',
        cancel: '取消',
        undo: '撤销',
        hint: '会结合最近 6 轮对话改写；结果只在输入框内容未变时自动替换。',
        rangeSelection: '将优化：选中 {n} 字',
        rangeWhole: '将优化：整段 {n} 字',
        recapture: '重新获取选区',
        useWhole: '改为整段',
        noSelection: '没有检测到选区，将优化整段草稿。',
        focusLabel: '重点要求（可选，最多 200 字）',
        focusPlaceholder: '例如：更强调交付格式；不要改我的类名',
        lengthLabel: '篇幅',
        len_auto: '自动',
        len_shorter: '精简',
        len_same: '保持',
        len_longer: '展开',
        len_autoHint: '按内容决定，沿用默认规则',
        len_shorterHint: '比原文短，约 0.6 倍',
        len_sameHint: '与原文大致相当',
        len_longerHint: '比原文详细，约 1.5～2 倍',
        chipsBlocked: '草稿里有 @ 引用，替换会把它们变成普通文字。请先删掉引用，或另写一段再优化。',
        selectionChanged: '选中部分已改动，请重新获取选区。',
        busy: '正在优化…（可以关掉这个窗口继续操作）',
        doneCheck: '已替换，记得补全 <如：……> 占位符',
        doneTruncated: '已替换，但输出被截断，建议分段优化',
        doneContext: '已替换（参考了最近 {n} 轮对话）',
        pendingTitle: '上一个优化结果待应用',
        applyPending: '应用结果',
        discard: '丢弃',
        empty: '输入框是空的，先写点内容再优化。',
        noDirections: '请至少选择一个方向。',
        tooLong: '草稿太长，请先精简再优化。',
        noModel: '没有可用的模型，请在插件配置里设置 provider 与 model。',
        unavailable: '当前输入框不支持替换草稿。',
        failed: '优化失败，请重试。',
        pendingBadge: '有优化结果待应用',
        dir_role: '设定身份',
        dir_roleHint: '为执行者设定与任务匹配的身份和视角',
        dir_detail: '完善细节',
        dir_detailHint: '补上输入、范围、边界条件和示例',
        dir_deliverable: '交付产品',
        dir_deliverableHint: '写明最终产物的形式、格式和放置位置',
        dir_guard: '边界约束',
        dir_guardHint: '写明不要做什么、不要臆造、先提问',
        dir_context: '补全背景',
        dir_contextHint: '补上现状、已有信息和未知信息',
        dir_goal: '明确目标',
        dir_goalHint: '把模糊需求拆成可执行的目标或步骤',
        dir_acceptance: '验收标准',
        dir_acceptanceHint: '列出可检查的完成标准',
        dir_audience: '受众与语气',
        dir_audienceHint: '说明读者是谁，以及语气和详略',
      },
      en: {
        action: 'Polish prompt',
        title: 'Prompt polish',
        close: 'Close',
        optimize: 'Polish',
        retry: 'Retry',
        cancel: 'Cancel',
        undo: 'Undo',
        hint: 'Uses the last 6 conversation turns. The result only lands while the composer text is unchanged.',
        rangeSelection: 'Target: selection, {n} chars',
        rangeWhole: 'Target: whole draft, {n} chars',
        recapture: 'Recapture selection',
        useWhole: 'Use whole draft',
        noSelection: 'No selection detected, so the whole draft is targeted.',
        focusLabel: 'What to emphasize (optional, max 200 chars)',
        focusPlaceholder: 'e.g. stress the output format; do not rename my classes',
        lengthLabel: 'Length',
        len_auto: 'Auto',
        len_shorter: 'Shorter',
        len_same: 'Same',
        len_longer: 'Longer',
        len_autoHint: 'Decided from the content, using the default rule',
        len_shorterHint: 'Shorter than the draft, about 0.6x',
        len_sameHint: 'About the same size as the draft',
        len_longerHint: 'More detail, about 1.5-2x',
        chipsBlocked: 'The draft has @references; replacing it would flatten them into plain text. Remove them or write a separate draft first.',
        selectionChanged: 'The selected text changed. Recapture the selection.',
        busy: 'Polishing… (you can close this and keep working)',
        doneCheck: 'Replaced — fill in the <如：……> placeholders',
        doneTruncated: 'Replaced, but the output was truncated — polish in smaller parts',
        doneContext: 'Replaced (used the last {n} turns)',
        pendingTitle: 'An earlier polish result is waiting',
        applyPending: 'Apply result',
        discard: 'Discard',
        empty: 'The composer is empty. Write something first.',
        noDirections: 'Pick at least one direction.',
        tooLong: 'The draft is too long. Shorten it first.',
        noModel: 'No model route available. Set provider and model in the plugin config.',
        unavailable: 'This composer cannot replace its draft.',
        failed: 'Polishing failed. Try again.',
        pendingBadge: 'A polish result is waiting',
        dir_role: 'Set the role',
        dir_roleHint: 'Give the executor a role that fits the task',
        dir_detail: 'Add detail',
        dir_detailHint: 'Fill in input, scope, edge cases and examples',
        dir_deliverable: 'Deliverable',
        dir_deliverableHint: 'Name the artifact, its format and where it goes',
        dir_guard: 'Guardrails',
        dir_guardHint: 'State what not to do, what not to invent, when to ask',
        dir_context: 'Background',
        dir_contextHint: 'Add the current state, what is known and unknown',
        dir_goal: 'Clear goal',
        dir_goalHint: 'Turn a vague request into a goal or ordered steps',
        dir_acceptance: 'Acceptance',
        dir_acceptanceHint: 'List checkable completion criteria',
        dir_audience: 'Audience',
        dir_audienceHint: 'Say who reads it, and the tone and depth',
      },
    }

    const CSS = [
      '.pp-btn{position:relative;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer;transition:color .12s ease,border-color .12s ease}',
      '.pp-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}',
      '.pp-btn:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:1px}',
      '.pp-btn:disabled{opacity:.45;cursor:default}',
      '.pp-btn[aria-expanded="true"]{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
      '.pp-spin{width:12px;height:12px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-label-primary);animation:pp-spin .9s linear infinite}',
      '@keyframes pp-spin{to{transform:rotate(360deg)}}',
      '.pp-badge{position:absolute;top:3px;right:3px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-warn-primary)}',
      '.pp-badge-error{background:var(--dsw-alias-state-error-primary)}',
      '.pp-card{position:fixed;z-index:2;box-sizing:border-box;pointer-events:auto;width:400px;max-width:calc(100vw - 16px);max-height:min(72vh,560px);overflow:auto;display:flex;flex-direction:column;gap:9px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-size:12px}',
      '.pp-card:focus{outline:none}',
      '.pp-card:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:2px}',
      '.pp-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.pp-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.pp-x{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px;line-height:1;cursor:pointer}',
      '.pp-x:hover{color:var(--dsw-alias-label-primary)}',
      '.pp-x:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:1px}',
      '.pp-range{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.pp-range-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pp-range-acts{display:flex;align-items:center;gap:6px;flex:0 0 auto}',
      '.pp-preview{margin:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-family:inherit;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:104px;overflow:auto;color:var(--dsw-alias-label-secondary)}',
      '.pp-mark{background:transparent;color:var(--dsw-alias-label-primary);font-weight:600;padding:0;border-radius:0;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:2px;text-decoration-color:var(--dsw-alias-label-primary)}',
      '.pp-field{display:flex;flex-direction:column;gap:4px}',
      '.pp-field-label{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.pp-input{box-sizing:border-box;width:100%;min-height:44px;max-height:88px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.5;resize:vertical}',
      '.pp-input:focus{outline:none;border-color:var(--dsw-alias-border-l2)}',
      '.pp-field-row{flex-direction:row;align-items:center;justify-content:space-between;gap:8px}',
      '.pp-seg{display:inline-flex;flex:0 0 auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;overflow:hidden}',
      '.pp-seg-btn{height:24px;padding:0 8px;border:0;border-right:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer}',
      '.pp-seg-btn:last-child{border-right:0}',
      '.pp-seg-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
      '.pp-seg-btn:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:-2px}',
      '.pp-seg-btn:disabled{opacity:.5;cursor:default}',
      '.pp-seg-on{color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:inset 0 -2px 0 var(--dsw-alias-label-primary)}',
      '.pp-chips{display:flex;flex-wrap:wrap;gap:6px}',
      '.pp-chip{height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer}',
      '.pp-chip:hover:not(:disabled){border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}',
      '.pp-chip:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:1px}',
      '.pp-chip:disabled{opacity:.5;cursor:default}',
      '.pp-chip-on{border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);font-weight:600;box-shadow:inset 0 0 0 2px var(--dsw-alias-label-primary)}',
      '.pp-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:24px}',
      '.pp-status{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:6px;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary)}',
      '.pp-status-strong{color:var(--dsw-alias-label-primary)}',
      '.pp-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-state-idle-primary)}',
      '.pp-dot-busy{background:var(--dsw-alias-state-warn-primary)}',
      '.pp-dot-done{background:var(--dsw-alias-state-success-primary)}',
      '.pp-dot-error{background:var(--dsw-alias-state-error-primary)}',
      '.pp-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}',
      '.pp-ghost{height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer}',
      '.pp-ghost:hover:not(:disabled){border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}',
      '.pp-ghost:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:1px}',
      '.pp-primary{height:26px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:600;line-height:1;cursor:pointer}',
      '.pp-primary:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.pp-primary:focus-visible{outline:2px solid var(--dsw-alias-border-l2);outline-offset:1px}',
      '.pp-primary:disabled{opacity:.45;cursor:default}',
    ].join('')

    /** Static stylesheet node; React removes it with the component that owns it. */
    function Styles() {
      return h('style', { dangerouslySetInnerHTML: { __html: CSS } })
    }

    /** Read the persisted direction selection, falling back to the defaults. */
    function loadDirections() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (typeof raw !== 'string') return DEFAULT_DIRECTIONS.slice()
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return DEFAULT_DIRECTIONS.slice()
        const kept = parsed.filter(id => typeof id === 'string' && DIRECTIONS.includes(id))
        return kept.length === 0 ? DEFAULT_DIRECTIONS.slice() : kept
      } catch {
        return DEFAULT_DIRECTIONS.slice()
      }
    }

    /** Persist one direction selection; storage failures stay invisible. */
    function saveDirections(selected) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selected))
      } catch {
        /* a disabled or full storage keeps the in-memory selection only */
      }
    }

    /** Read the persisted length target, falling back to the automatic rule. */
    function loadLength() {
      try {
        const raw = window.localStorage.getItem(LENGTH_KEY)
        return typeof raw === 'string' && LENGTH_OPTIONS.includes(raw) ? raw : 'auto'
      } catch {
        return 'auto'
      }
    }

    /** Persist the length target; storage failures stay invisible. */
    function saveLength(value) {
      try {
        window.localStorage.setItem(LENGTH_KEY, value)
      } catch {
        /* a disabled or full storage keeps the in-memory value only */
      }
    }

    /**
     * Emphasis defaults from earlier versions. A stored value equal to one of
     * these was not a user edit, so it migrates to the current default instead
     * of pinning the old wording forever.
     */
    const LEGACY_FOCUS = [
      '不要废话，不达目的不要交付',
      'No fluff. Do not deliver unless the goal is actually met.',
    ]

    /**
     * Read the persisted emphasis note.
     *
     * A stored empty string means the user cleared the field on purpose, so it
     * wins over the default; only a missing key falls back.
     */
    function loadFocus(fallback) {
      try {
        const raw = window.localStorage.getItem(FOCUS_KEY)
        if (typeof raw !== 'string') return fallback
        if (LEGACY_FOCUS.includes(raw)) return fallback
        return raw.slice(0, FOCUS_LIMIT)
      } catch {
        return fallback
      }
    }

    /** Persist the emphasis note; storage failures stay invisible. */
    function saveFocus(value) {
      try {
        window.localStorage.setItem(FOCUS_KEY, value)
      } catch {
        /* a disabled or full storage keeps the in-memory value only */
      }
    }

    /** One tiny observable store shared by the trigger and the floating card. */
    function createStore(defaultFocus) {
      let state = {
        open: false,
        sessionId: '',
        anchor: null,
        api: null,
        canReplace: false,
        chips: 0,
        selected: loadDirections(),
        length: loadLength(),
        draft: '',
        phase: 'plain',
        scope: null,
        scopeText: '',
        focus: defaultFocus,
        busy: false,
        error: '',
        done: false,
        truncated: false,
        pending: null,
        undo: null,
        contextTurns: 0,
      }
      const listeners = new Set()
      return {
        get() {
          return state
        },
        set(patch) {
          state = { ...state, ...patch }
          for (const listener of listeners) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    /** Subscribe a component to one store. */
    function useStore(store) {
      const [state, setState] = React.useState(store.get)
      React.useEffect(() => store.subscribe(() => setState(store.get())), [store])
      return state
    }

    /** Resolve the active locale id from the published snapshot. */
    function activeLocale(locale) {
      try {
        const snapshot = locale.getLocale()
        if (snapshot === null || typeof snapshot !== 'object') return 'en'
        if (typeof snapshot.active === 'string') return snapshot.active
        if (typeof snapshot.id === 'string') return snapshot.id
        return 'en'
      } catch {
        return 'en'
      }
    }

    /** The local dictionary for the active locale, plus a re-render trigger. */
    function useDictionary(locale) {
      const [, setVersion] = React.useState(0)
      React.useEffect(() => {
        if (locale === undefined || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => setVersion(version => version + 1))
      }, [locale])
      return activeLocale(locale).toLowerCase().indexOf('zh') === 0 ? STRINGS.zh : STRINGS.en
    }

    /** Translate one key, falling back to English and then to the key itself. */
    function translate(dictionary, key) {
      const value = dictionary === undefined ? undefined : dictionary[key]
      if (typeof value === 'string') return value
      const fallback = STRINGS.en[key]
      return typeof fallback === 'string' ? fallback : key
    }

    /**
     * Read one `InputState` field through the slot's selector hook.
     *
     * The hook accepts an optional selector; this normalizes both shapes so the
     * component works whether the host returns the selected field or the whole
     * snapshot, and keeps the selector identity stable across renders.
     */
    function useInputField(useInput, field) {
      const selector = React.useMemo(
        () => state => (state !== null && typeof state === 'object' ? state[field] : undefined),
        [field],
      )
      const value = useInput(selector)
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const nested = value[field]
        return nested === undefined ? value : nested
      }
      return value
    }

    /** Resolve the Host route against the directory this UI is served from. */
    function endpointUrl() {
      const base = typeof document === 'undefined' ? undefined : document.baseURI
      if (typeof base === 'string' && base.length > 0) return new URL(ENDPOINT, base).pathname
      return `/${ENDPOINT}`
    }

    /** Find this Session's trigger so focus and the anchor follow the live DOM. */
    function findTrigger(sessionId) {
      try {
        const nodes = document.querySelectorAll('[data-pp-trigger]')
        for (const node of nodes) {
          if (node instanceof HTMLElement && node.dataset.ppTrigger === sessionId) return node
        }
      } catch {
        /* a missing trigger only costs anchoring and focus */
      }
      return null
    }

    /** One sparkle glyph for the composer control. */
    function SparkleIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      },
        h('path', { d: 'M6.6 1.8 7.85 5.25 11.3 6.5 7.85 7.75 6.6 11.2 5.35 7.75 1.9 6.5 5.35 5.25 Z', fill: 'currentColor' }),
        h('path', { d: 'M12.35 10.1 12.9 11.6 14.4 12.15 12.9 12.7 12.35 14.2 11.8 12.7 10.3 12.15 11.8 11.6 Z', fill: 'currentColor' }),
      )
    }

    /** Trim a preview run and mark the cut ends. */
    function cut(text, limit, fromEnd) {
      if (text.length <= limit) return text
      return fromEnd ? `…${text.slice(text.length - limit)}` : `${text.slice(0, limit)}…`
    }

    /**
     * Session-scoped trigger in the composer tool row.
     *
     * Owns the composer hooks and publishes them into the store; the floating
     * card lives at root scope and cannot reach `inputActions` itself.
     */
    function PromptPolishButton(props) {
      const { store, locale, useInput, inputActions, sessionId, runtime } = props
      const dictionary = useDictionary(locale)
      const state = useStore(store)
      const phase = useInputField(useInput, 'phase')
      const draft = useInputField(useInput, 'draft')
      const occurrences = useInputField(useInput, 'occurrences')
      const nodeRef = React.useRef(null)
      const actionsRef = React.useRef(inputActions)
      actionsRef.current = inputActions
      const draftRef = React.useRef('')
      const phaseRef = React.useRef('plain')
      const chipsRef = React.useRef(0)
      const spanRef = React.useRef(null)

      draftRef.current = typeof draft === 'string' ? draft : ''
      phaseRef.current = typeof phase === 'string' ? phase : 'plain'
      chipsRef.current = Array.isArray(occurrences) ? occurrences.length : 0

      const locked = phaseRef.current !== 'plain'
      const label = translate(dictionary, 'action')
      const pending = state.pending !== null || state.error.length > 0

      /** One Session owns one result set: a switch ends everything older. */
      React.useEffect(() => {
        store.set({
          sessionId: typeof sessionId === 'string' ? sessionId : '',
          api: {
            setDraft: (text) => {
              const actions = actionsRef.current
              if (actions !== undefined && typeof actions.setDraft === 'function') actions.setDraft(text)
            },
            capture: () => {
              const actions = actionsRef.current
              if (actions === undefined || typeof actions.captureInsertion !== 'function') return null
              try {
                return actions.captureInsertion()
              } catch {
                return null
              }
            },
            read: () => ({ draft: draftRef.current, phase: phaseRef.current, chips: chipsRef.current }),
          },
          canReplace: typeof (actionsRef.current && actionsRef.current.setDraft) === 'function',
          open: false,
          busy: false,
          error: '',
          done: false,
          truncated: false,
          pending: null,
          undo: null,
        })
        return () => {
          if (runtime.abort !== null) {
            runtime.abort.abort()
            runtime.abort = null
          }
        }
      }, [sessionId])

      /** Mirror the live composer state while the card needs it. */
      const mirrorRef = React.useRef({ draft: '', phase: 'plain', chips: -1 })
      React.useEffect(() => {
        const live = store.get()
        if (!live.open && !live.busy) return
        const next = { draft: draftRef.current, phase: phaseRef.current, chips: chipsRef.current }
        const previous = mirrorRef.current
        if (previous.draft === next.draft && previous.phase === next.phase && previous.chips === next.chips) return
        mirrorRef.current = next
        store.set(next)
      }, [draft, phase, occurrences])

      /** Turn one captured editor selection into the card's target range. */
      const applySpan = (span) => {
        const current = draftRef.current
        if (span === null || typeof span !== 'object') {
          store.set({ scope: null, scopeText: current })
          return
        }
        const start = Number(span.start)
        const end = Number(span.end)
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > current.length || start >= end) {
          store.set({ scope: null, scopeText: current })
          return
        }
        store.set({ scope: { start, end }, scopeText: current.slice(start, end) })
      }

      const capture = () => {
        const live = store.get()
        if (live.api === null) return
        applySpan(live.api.capture())
      }

      /**
       * Capture before the press moves focus out of the editor: the selection is
       * only reliable while the composer still owns it.
       */
      const rememberSelection = () => {
        if (state.open) return
        const live = store.get()
        if (live.api === null) return
        spanRef.current = live.api.capture()
      }

      const toggle = () => {
        if (state.open) {
          store.set({ open: false })
          return
        }
        const node = nodeRef.current
        let anchor = null
        if (node !== null && typeof node.getBoundingClientRect === 'function') {
          const rect = node.getBoundingClientRect()
          anchor = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
        }
        store.set({
          open: true,
          anchor,
          draft: draftRef.current,
          phase: phaseRef.current,
          chips: chipsRef.current,
          error: '',
        })
        const span = spanRef.current
        spanRef.current = null
        if (span === null || span === undefined) capture()
        else applySpan(span)
      }

      return h(React.Fragment, null,
        h(Styles),
        h('button', {
          ref: nodeRef,
          type: 'button',
          className: 'pp-btn',
          'data-pp-trigger': typeof sessionId === 'string' ? sessionId : '',
          'aria-expanded': state.open ? 'true' : 'false',
          'aria-haspopup': 'dialog',
          'aria-label': label,
          title: pending ? `${label} · ${translate(dictionary, 'pendingBadge')}` : label,
          disabled: locked,
          onMouseDown: rememberSelection,
          onClick: toggle,
        },
          state.busy ? h('span', { className: 'pp-spin', 'aria-hidden': 'true' }) : h(SparkleIcon),
          h('span', null, label),
          pending
            ? h('span', { className: state.error.length > 0 ? 'pp-badge pp-badge-error' : 'pp-badge', 'aria-hidden': 'true' })
            : null,
        ),
      )
    }

    /**
     * Root-scoped floating card in `shell.overlay`.
     *
     * Rendering outside the composer keeps it from pushing the conversation
     * around, and it never blocks the page: there is no backdrop, and closing it
     * leaves a running request alone.
     */
    function PromptPolishPopover(props) {
      const { store, locale, runtime } = props
      const dictionary = useDictionary(locale)
      const state = useStore(store)
      const cardRef = React.useRef(null)
      const t = key => translate(dictionary, key)

      const abort = () => {
        if (runtime.abort !== null) {
          runtime.abort.abort()
          runtime.abort = null
        }
      }

      React.useEffect(() => () => abort(), [])

      /** Escape closes the card from anywhere. */
      React.useEffect(() => {
        if (!state.open) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          store.set({ open: false })
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [state.open])

      /** A click outside the card and its trigger closes it; the request keeps running. */
      React.useEffect(() => {
        if (!state.open) return undefined
        const onDown = (event) => {
          const target = event.target
          if (cardRef.current !== null && cardRef.current.contains(target)) return
          const trigger = findTrigger(state.sessionId)
          if (trigger !== null && trigger.contains(target)) return
          store.set({ open: false })
        }
        document.addEventListener('mousedown', onDown, true)
        return () => document.removeEventListener('mousedown', onDown, true)
      }, [state.open, state.sessionId])

      /** Follow the trigger when the window or the composer moves it. */
      React.useEffect(() => {
        if (!state.open) return undefined
        const sync = () => {
          const node = findTrigger(state.sessionId)
          if (node === null) {
            store.set({ open: false })
            return
          }
          const rect = node.getBoundingClientRect()
          store.set({ anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height } })
        }
        window.addEventListener('resize', sync)
        window.addEventListener('scroll', sync, true)
        return () => {
          window.removeEventListener('resize', sync)
          window.removeEventListener('scroll', sync, true)
        }
      }, [state.open, state.sessionId])

      if (!state.open || state.api === null) return null

      const close = () => store.set({ open: false })

      /** Re-read the composer selection after the user picks a new range. */
      const recapture = () => {
        const current = store.get().draft
        const span = state.api.capture()
        if (span === null || typeof span !== 'object') {
          store.set({ scope: null, scopeText: current, error: '' })
          return
        }
        const start = Number(span.start)
        const end = Number(span.end)
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > current.length || start >= end) {
          store.set({ scope: null, scopeText: current, error: '' })
          return
        }
        store.set({ scope: { start, end }, scopeText: current.slice(start, end), error: '' })
      }

      const draftText = state.draft
      const trimmed = draftText.trim()
      const idle = state.phase === 'plain'
      const canReplace = state.canReplace === true
      const chips = state.chips
      const scope = state.scope
      const selection = scope === null ? null : draftText.slice(scope.start, scope.end)
      const targetLength = selection === null ? trimmed.length : selection.trim().length

      const applyText = (text, from, contextTurns) => {
        if (!canReplace) return false
        state.api.setDraft(text)
        store.set({
          busy: false,
          error: '',
          done: true,
          pending: null,
          undo: { from, applied: text },
          contextTurns,
        })
        return true
      }

      const optimize = async () => {
        if (state.busy || !canReplace) return
        if (trimmed.length === 0 || state.selected.length === 0) return
        if (scope !== null && draftText.slice(scope.start, scope.end) !== state.scopeText) {
          store.set({ error: t('selectionChanged') })
          return
        }
        if (chips > 0) {
          store.set({ error: t('chipsBlocked') })
          return
        }

        const submittedSession = state.sessionId
        const submittedDraft = draftText
        const submittedScope = scope
        const controller = new AbortController()
        abort()
        runtime.abort = controller
        store.set({ busy: true, error: '', done: false, pending: null })

        try {
          const response = await fetch(endpointUrl(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId: submittedSession,
              draft: submittedDraft,
              scope: submittedScope,
              focus: state.focus,
              length: state.length,
              dimensions: state.selected,
            }),
            signal: controller.signal,
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || typeof payload.text !== 'string') {
            const mapped = typeof payload.code === 'string' ? ERROR_KEYS[payload.code] : undefined
            const reason = mapped !== undefined
              ? t(mapped)
              : typeof payload.error === 'string' && payload.error.length > 0
                ? payload.error
                : `${t('failed')} (HTTP ${response.status})`
            store.set({ busy: false, error: reason })
            return
          }

          const turns = payload.context !== null && typeof payload.context === 'object' && typeof payload.context.turns === 'number'
            ? payload.context.turns
            : 0
          const live = store.get()
          if (live.sessionId !== submittedSession) {
            store.set({ busy: false })
            return
          }
          if (live.draft !== submittedDraft) {
            store.set({
              busy: false,
              pending: {
                text: payload.text,
                scope: submittedScope,
                scopeText: submittedScope === null ? '' : submittedDraft.slice(submittedScope.start, submittedScope.end),
              },
              truncated: payload.truncated === true,
            })
            return
          }
          const next = submittedScope === null
            ? payload.text
            : submittedDraft.slice(0, submittedScope.start) + payload.text + submittedDraft.slice(submittedScope.end)
          applyText(next, submittedDraft, turns)
          if (payload.truncated === true) store.set({ truncated: true })
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') {
            store.set({ busy: false })
            return
          }
          store.set({ busy: false, error: t('failed') })
        } finally {
          if (runtime.abort === controller) runtime.abort = null
        }
      }

      const applyPending = () => {
        const result = state.pending
        if (result === null || !canReplace) return
        if (result.scope === null) {
          applyText(result.text, draftText, 0)
          return
        }
        if (draftText.slice(result.scope.start, result.scope.end) !== result.scopeText) {
          store.set({ error: t('selectionChanged') })
          return
        }
        applyText(
          draftText.slice(0, result.scope.start) + result.text + draftText.slice(result.scope.end),
          draftText,
          0,
        )
      }

      const undo = () => {
        if (state.undo === null || !canReplace) return
        state.api.setDraft(state.undo.from)
        store.set({ undo: null, done: false, error: '', truncated: false })
      }

      const toggle = (id) => {
        const selected = state.selected.includes(id)
          ? state.selected.filter(entry => entry !== id)
          : state.selected.concat(id)
        saveDirections(selected)
        store.set({ selected, error: '', done: false })
      }

      const setFocus = (value) => {
        const next = value.slice(0, FOCUS_LIMIT)
        saveFocus(next)
        store.set({ focus: next, error: '' })
      }
      const setLength = (value) => {
        saveLength(value)
        store.set({ length: value, error: '', done: false })
      }

      /** Anchor the card above the trigger, clamped inside the viewport. */
      const position = (() => {
        const anchor = state.anchor
        const width = 400
        const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth
        const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight
        const usable = Math.min(width, viewportWidth - 16)
        if (anchor === null) return { left: 8, bottom: 96, width: usable }
        const maxLeft = Math.max(8, viewportWidth - usable - 8)
        const left = Math.max(8, Math.min(anchor.right - usable, maxLeft))
        const bottom = Math.max(8, viewportHeight - anchor.top + 8)
        return { left, bottom, width: usable }
      })()

      const undoAvailable = state.undo !== null && draftText === state.undo.applied
      const doneLive = state.done && undoAvailable
      const focusFull = state.focus.length >= FOCUS_LIMIT

      const tone = state.error
        ? 'error'
        : state.busy
          ? 'busy'
          : doneLive
            ? 'done'
            : state.pending !== null
              ? 'error'
              : 'idle'

      const statusText = state.error
        ? state.error
        : state.busy
          ? t('busy')
          : state.pending !== null
            ? t('pendingTitle')
            : doneLive
              ? [
                state.truncated ? t('doneTruncated') : t('doneCheck'),
                state.contextTurns > 0 ? t('doneContext').replace('{n}', String(state.contextTurns)) : '',
              ].filter(Boolean).join(' · ')
              : !canReplace
                ? t('unavailable')
                : chips > 0
                  ? t('chipsBlocked')
                  : trimmed.length === 0
                    ? t('empty')
                    : state.selected.length === 0
                      ? t('noDirections')
                      : t('hint')

      const status = h('span', {
        className: tone === 'error' || tone === 'done' ? 'pp-status pp-status-strong' : 'pp-status',
        role: tone === 'error' ? 'alert' : 'status',
      }, h('span', { className: 'pp-dot pp-dot-' + tone, 'aria-hidden': 'true' }), statusText)

      const chip = (id) => {
        const on = state.selected.includes(id)
        return h('button', {
          key: id,
          type: 'button',
          className: on ? 'pp-chip pp-chip-on' : 'pp-chip',
          'aria-pressed': on ? 'true' : 'false',
          title: t(`dir_${id}Hint`),
          disabled: state.busy,
          onClick: () => toggle(id),
        }, t(`dir_${id}`))
      }

      const preview = (() => {
        if (scope === null) {
          return { before: '', selected: cut(draftText, 180, false), after: '' }
        }
        return {
          before: cut(draftText.slice(0, scope.start), 60, true),
          selected: cut(selection === null ? '' : selection, 200, false),
          after: cut(draftText.slice(scope.end), 80, false),
        }
      })()

      const primaryDisabled = state.busy || !canReplace || chips > 0 || trimmed.length === 0
        || state.selected.length === 0 || !idle

      return h(React.Fragment, null,
        h(Styles),
        h('div', {
          ref: cardRef,
          className: 'pp-card',
          role: 'dialog',
          'aria-modal': 'false',
          'aria-label': t('title'),
          tabIndex: -1,
          style: position,
        },
          h('div', { className: 'pp-head' },
            h('span', { className: 'pp-title' }, t('title')),
            h('button', {
              type: 'button',
              className: 'pp-x',
              'aria-label': t('close'),
              title: t('close'),
              onClick: close,
            }, '\u00d7'),
          ),
          h('div', { className: 'pp-range' },
            h('span', { className: 'pp-range-text' },
              (scope === null ? t('rangeWhole') : t('rangeSelection')).replace('{n}', String(targetLength)),
            ),
            h('div', { className: 'pp-range-acts' },
              scope === null
                ? null
                : h('button', { type: 'button', className: 'pp-ghost', disabled: state.busy, onClick: () => store.set({ scope: null, scopeText: draftText }) }, t('useWhole')),
              h('button', { type: 'button', className: 'pp-ghost', disabled: state.busy, onClick: recapture }, t('recapture')),
            ),
          ),
          h('div', { className: 'pp-preview' },
            preview.before,
            preview.selected.length === 0 ? null : h('mark', { className: 'pp-mark' }, preview.selected),
            preview.after,
          ),
          h('label', { className: 'pp-field' },
            h('span', { className: 'pp-field-label' }, t('focusLabel')),
            h('textarea', {
              className: 'pp-input',
              rows: 2,
              maxLength: FOCUS_LIMIT,
              value: state.focus,
              placeholder: t('focusPlaceholder'),
              disabled: state.busy,
              onChange: (event) => setFocus(event.target.value),
            }),
          ),
          h('div', { className: 'pp-field pp-field-row' },
            h('span', { className: 'pp-field-label' }, t('lengthLabel')),
            h('div', { className: 'pp-seg', role: 'group', 'aria-label': t('lengthLabel') },
              LENGTH_OPTIONS.map(id => h('button', {
                key: id,
                type: 'button',
                className: state.length === id ? 'pp-seg-btn pp-seg-on' : 'pp-seg-btn',
                'aria-pressed': state.length === id ? 'true' : 'false',
                title: t(`len_${id}Hint`),
                disabled: state.busy,
                onClick: () => setLength(id),
              }, t(`len_${id}`))),
            ),
          ),
          h('div', { className: 'pp-chips' },
            PRIMARY_DIRECTIONS.map(chip),
            EXTRA_DIRECTIONS.map(chip),
          ),
          h('div', { className: 'pp-foot' },
            status,
            h('div', { className: 'pp-actions' },
              state.busy
                ? h('button', { type: 'button', className: 'pp-ghost', onClick: () => { abort(); store.set({ busy: false }) } }, t('cancel'))
                : null,
              state.pending !== null && !state.busy
                ? h('button', { type: 'button', className: 'pp-ghost', onClick: () => store.set({ pending: null }) }, t('discard'))
                : null,
              undoAvailable
                ? h('button', { type: 'button', className: 'pp-ghost', onClick: undo }, t('undo'))
                : null,
              state.pending !== null && !state.busy
                ? h('button', { type: 'button', className: 'pp-primary', onClick: applyPending }, t('applyPending'))
                : h('button', {
                  type: 'button',
                  className: 'pp-primary',
                  disabled: primaryDisabled,
                  onClick: () => { void optimize() },
                }, state.error ? t('retry') : t('optimize')),
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const locale = ctx.get('locale')
        const defaultFocus = activeLocale(locale).toLowerCase().indexOf('zh') === 0
          ? DEFAULT_FOCUS.zh
          : DEFAULT_FOCUS.en
        const store = createStore(loadFocus(defaultFocus))

        if (locale !== undefined && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, STRINGS), 'prompt-polish: dictionaries')
        }

        /** Shared request slot so either half can cancel the one in flight. */
        const runtime = { abort: null }

        /** Props shared by both registrations. */
        const props = () => ({ store, locale, runtime })

        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'prompt-polish',
          order: 10,
          label: () => translate(activeLocale(locale) === 'zh' ? STRINGS.zh : STRINGS.en, 'action'),
          locale: NS,
          inject: props,
        }, PromptPolishButton))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'prompt-polish-popover',
          order: 100,
          locale: NS,
          inject: props,
        }, PromptPolishPopover))
      },
    }
  },
})
