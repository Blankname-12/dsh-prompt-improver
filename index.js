/**
 * Prompt polish — Host half.
 *
 * Owns the one operation the composer button performs: rewrite a draft, or the
 * part of it the user selected, through the profile's configured model, with
 * the last few conversation turns as background.
 *
 * Model accounting: every click is one extra model request, separate from the
 * turn the user eventually sends.
 */

/** Endpoint the Client half posts to; exact registration on the bare webServer. */
const ROUTE_PATH = '/prompt-polish/optimize'

/** Reject oversized request bodies before buffering them. */
const MAX_BODY_BYTES = 512 * 1024

/** Longest draft accepted, in characters. */
const MAX_DRAFT_CHARS = 12000

/** Longest free-text "what to emphasize" note accepted, in characters. */
const MAX_FOCUS_CHARS = 200

/** Conversation turns replayed as background context. */
const CONTEXT_TURNS = 6

/** Character budget for that background context. */
const CONTEXT_CHARS = 6000

/** Defaults used when the row's config omits them. */
const DEFAULT_MAX_OUTPUT_TOKENS = 2048
const DEFAULT_TIMEOUT_MS = 90000

/**
 * Rewrite directions, keyed by the ids the Client half sends. Each value is one
 * instruction line appended to the shared policy.
 */
const DIMENSIONS = {
  role: '- 角色设定：开头用一两句话说明执行者的身份与视角（例如"你是一位……"），与任务本身匹配即可，不要堆砌头衔。',
  context: '- 背景与现状：补齐任务所需的背景、当前状态、已有信息和未知信息，让执行者不必猜。',
  goal: '- 目标拆解：把模糊的"帮我做某事"改写成可执行的目标；任务较大时拆成有序步骤。',
  detail: '- 细节补全：写明输入、范围、边界条件、可参考的示例，以及判断成败所依赖的关键细节。',
  deliverable: '- 交付物：写明最终产物的形式（文件、代码、文档、表格、报告等）、格式、篇幅与放置位置。',
  guard: '- 边界与约束：写明不要做什么、不要臆造或虚构事实与引用、信息不足时先提问、不修改与任务无关的内容。',
  acceptance: '- 验收标准：给出 2～5 条可检查的完成标准。',
  audience: '- 受众与语气：说明读者是谁，以及期望的语气与详略程度。',
}

/** Shared rewrite policy; the leading block is always applied. */
const BASE_POLICY = [
  '你是资深提示词工程师。用户会给你一段准备发给 AI 助手的草稿，你要把它改写成一条结构清晰、可执行、不容易被误解的提示词。',
  '',
  '硬性要求：',
  '1. 只输出改写后的提示词正文。不要输出解释、前言、结语，不要用代码块包裹，不要写"以下是改写"。',
  '2. 用与用户草稿相同的语言输出。',
  '3. 保留用户的原意、事实、数字、专有名词、路径和已给出的约束，不要替换，也不要新增用户没有提供的事实。',
  '4. 用户没说的具体取值不要编造；确实必须由用户决定的地方，写成明确的待确认项或 <如：……> 占位。',
  '5. 结构用简洁的 Markdown 标题或短段落，不要给每句话都加标题。',
  '6. 改写后的长度控制在原文的 1.5～3 倍；原文已经很长时按需精简，不要注水。',
  '7. 用户给出「重点要求」时，必须把它作为对执行者的要求写进输出；它约束的是执行者，不是你的行文风格，不要因此压缩自己的输出或把它丢掉。',
].join('\n')

/** Output-scope rules for the two request modes. */
const SCOPE_RULES = {
  whole: [
    '输出范围：整段草稿。',
    '把整段草稿改写后完整输出，包含用户没有选中要求改写的部分；不要只输出开头或省略号。',
  ].join('\n'),
  selection: [
    '输出范围：只输出"选中片段"改写后的内容。',
    '片段之外的内容只作为上下文参考，不要输出、不要复述、不要补全；不要加引号或"改写后："这样的前缀。',
    '改写后的片段必须能无缝替换原文中的这一段：语气连贯，首尾不要悬空，也不要把片段外的信息搬进来。',
  ].join('\n'),
}

/**
 * Explicit length targets. The user's manual choice overrides the shared
 * "1.5–3 times" rule in `BASE_POLICY`, so each entry repeats that precedence.
 */
const LENGTH_RULES = {
  auto: '',
  shorter: '篇幅要求（优先于上面的通用篇幅规则）：改写后的篇幅必须短于原文，目标约为原文的 0.6 倍。删掉执行者自己能判断的细节，只保留必要的约束与交付要求，不要为此丢掉关键事实。',
  same: '篇幅要求（优先于上面的通用篇幅规则）：改写后的篇幅与原文大致相当，控制在原文的 0.9～1.1 倍。做结构化，不要注水。',
  longer: '篇幅要求（优先于上面的通用篇幅规则）：改写后的篇幅约为原文的 1.5～2 倍。补全是执行者需要知道的信息，不要凑字数，也不要为凑长度加无关段落。',
}

/** Write a JSON response with no-store caching. */
function sendJson(response, status, payload) {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

/** Whether a Host header names this machine. */
function loopbackAuthority(host) {
  const lower = host.toLowerCase()
  const name = lower.startsWith('[') ? lower.slice(0, lower.indexOf(']') + 1) : lower.split(':')[0]
  return name === '127.0.0.1' || name === 'localhost' || name === '[::1]'
}

/**
 * Refuse a request another page could have driven.
 *
 * This route is an exact registration on the bare webServer, so the host's own
 * /api fence never sees it and it has to answer the question itself: a browser
 * always sends a Host, and a page on another origin sends a different Origin.
 * An absent Origin or Host means the caller is not a page (the Desktop proxy
 * strips them), which is allowed for the same reason the shipped routes allow
 * it.
 * @param request - incoming request.
 * @returns whether the request may run a model call.
 */
function admitted(request) {
  const host = request.headers.host
  if (typeof host === 'string' && host.length > 0 && !loopbackAuthority(host)) return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** Read and parse a JSON body, bounded by `limit` bytes. */
async function readJsonBody(request, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(buffer)
  }
  if (size === 0) return undefined
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Resolve provider and model from the row's config, else the profile default. */
function resolveRoute(config, ctx) {
  if (typeof config.provider === 'string' && config.provider.length > 0
    && typeof config.model === 'string' && config.model.length > 0) {
    return { provider: config.provider, model: config.model }
  }
  const agentDefaultModel = ctx.get('agentDefaultModel')
  if (agentDefaultModel === undefined || typeof agentDefaultModel.currentSelection !== 'function') return undefined
  let selection
  try {
    selection = agentDefaultModel.currentSelection()
  } catch {
    return undefined
  }
  const chosen = selection === null || selection === undefined
    ? undefined
    : selection.next ?? selection.lastUsed ?? selection
  if (chosen === undefined || chosen === null) return undefined
  if (typeof chosen.provider !== 'string' || typeof chosen.model !== 'string') return undefined
  return { provider: chosen.provider, model: chosen.model }
}

/** The model-facing history of one session, or an empty list when unavailable. */
function readMessages(session) {
  if (session === null || session === undefined) return []
  try {
    const value = typeof session.deriveMessages === 'function' ? session.deriveMessages() : []
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

/** Plain text of one message's content blocks. */
function textOfMessage(message) {
  if (message === null || typeof message !== 'object') return ''
  const content = Array.isArray(message.content) ? message.content : []
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Gather the most recent conversation turns as background.
 *
 * Only human messages and assistant text are replayed: tool calls, tool results
 * and reasoning are execution detail the rewrite does not need. Newest first
 * while collecting, so the budget keeps the turns closest to the draft.
 * @param session - the session the composer belongs to.
 * @returns the context block text plus its turn and character counts.
 */
function collectContext(session) {
  const messages = readMessages(session)
  const picked = []
  let chars = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === null || typeof message !== 'object') continue
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const text = textOfMessage(message)
    if (text.length === 0) continue
    picked.push({ role: message.role === 'assistant' ? '助手' : '用户', text })
    chars += text.length
    if (picked.length >= CONTEXT_TURNS * 2 || chars >= CONTEXT_CHARS) break
  }
  if (picked.length === 0) return { text: '', turns: 0, chars: 0, messages: messages.length }

  picked.reverse()
  const lines = []
  let used = 0
  for (const entry of picked) {
    if (used >= CONTEXT_CHARS) break
    const budget = CONTEXT_CHARS - used
    const text = entry.text.length > budget ? `${entry.text.slice(0, Math.max(0, budget - 1))}…` : entry.text
    lines.push(`${entry.role}：${text}`)
    used += text.length
  }
  return { text: lines.join('\n\n'), turns: Math.ceil(picked.length / 2), chars: used, messages: messages.length }
}

/** Build the exact system instruction for one request. */
function buildSystemPrompt({ dimensions, focus, mode, length }) {
  const blocks = [BASE_POLICY, SCOPE_RULES[mode]]
  const directionLines = dimensions
    .map(id => DIMENSIONS[id])
    .filter(line => typeof line === 'string')
  if (directionLines.length > 0) {
    blocks.push(`本次改写需要覆盖的方向：\n${directionLines.join('\n')}`)
  }
  const lengthRule = LENGTH_RULES[length]
  if (typeof lengthRule === 'string' && lengthRule.length > 0) blocks.push(lengthRule)
  if (typeof focus === 'string' && focus.length > 0) {
    blocks.push(`用户指定的重点要求（必须写进改写后的提示词，作为对执行者的要求；这不是对你行文风格的要求）：\n${focus}`)
  }
  return blocks.join('\n\n')
}

/** Build the exact user message: background, whole draft, and the selected part. */
function buildUserContent({ context, draft, selection }) {
  const blocks = []
  if (context.length > 0) {
    blocks.push(`【最近对话（背景参考，不要复述，不要写进输出）】\n${context}`)
  }
  blocks.push(`【整段草稿】\n${draft}`)
  if (selection !== null) {
    blocks.push(`【只改写这一段（这是选中片段，原样出现在上面的草稿里）】\n${selection}`)
  }
  return blocks.join('\n\n')
}

/** Strip a code fence or quoting wrapper a model may add around the whole output. */
function unwrapOutput(text) {
  let value = text.trim()
  const fence = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(value)
  if (fence !== null) value = fence[1].trim()
  if (value.length >= 2) {
    const first = value.charAt(0)
    const last = value.charAt(value.length - 1)
    if ((first === '"' && last === '"') || (first === '“' && last === '”')) {
      value = value.slice(1, -1).trim()
    }
  }
  return value
}

/**
 * Assemble one streamed completion into plain text.
 * @returns the text plus whether the model stopped on its output-token cap.
 */
async function streamText(llm, route, system, userContent, controls) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), controls.timeoutMs)
  try {
    const call = await llm.prepareCall({
      provider: route.provider,
      model: route.model,
      maxTokens: controls.maxOutputTokens,
    }, controller.signal)

    /** @type {any} */
    const options = {
      ...call.config,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: userContent }] }],
      signal: controller.signal,
    }

    let text = ''
    let finish
    for await (const chunk of call.stream(options)) {
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish !== undefined && finish.kind === 'error') throw new Error(finish.failure.message)
    if (finish !== undefined && finish.kind === 'aborted') throw new Error(finish.failure.message || 'model call aborted')
    return { text, truncated: finish !== undefined && finish.kind === 'max-tokens' }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Register the Host half: one endpoint, no services of its own.
 * @param ctx - Host plugin context.
 * @param config - this row's `config` object from `cordis.patch.yml`.
 */
export function apply(ctx, config) {
  const settings = config !== null && typeof config === 'object' ? config : {}
  const maxOutputTokens = Number.isInteger(settings.maxOutputTokens) && settings.maxOutputTokens > 0
    ? settings.maxOutputTokens
    : DEFAULT_MAX_OUTPUT_TOKENS
  const timeoutMs = Number.isInteger(settings.timeoutMs) && settings.timeoutMs > 0
    ? settings.timeoutMs
    : DEFAULT_TIMEOUT_MS

  const handler = async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST' })
      response.end()
      return
    }
    if (!admitted(request)) {
      sendJson(response, 403, { error: '请求来源未被信任，已拒绝。' })
      return
    }

    let body
    try {
      body = await readJsonBody(request, MAX_BODY_BYTES)
    } catch (error) {
      sendJson(response, 400, {
        code: 'bad-body',
        error: `请求体无法解析：${error instanceof Error ? error.message : String(error)}`,
      })
      return
    }
    if (body === null || typeof body !== 'object') {
      sendJson(response, 400, { code: 'bad-body', error: '请求体必须是 JSON 对象。' })
      return
    }

    const draft = typeof body.draft === 'string' ? body.draft : ''
    if (draft.trim().length === 0) {
      sendJson(response, 400, { code: 'empty-draft', error: '输入框是空的，没有可以优化的内容。' })
      return
    }
    if (draft.length > MAX_DRAFT_CHARS) {
      sendJson(response, 400, { code: 'too-long', error: `草稿超过 ${MAX_DRAFT_CHARS} 字，请先精简再优化。` })
      return
    }

    let selection = null
    const scope = body.scope
    if (scope !== null && scope !== undefined) {
      const start = Number.isInteger(scope.start) ? scope.start : -1
      const end = Number.isInteger(scope.end) ? scope.end : -1
      if (start < 0 || end > draft.length || start >= end) {
        sendJson(response, 400, { code: 'bad-scope', error: '选中范围与草稿对不上，请重新选中要优化的部分。' })
        return
      }
      selection = draft.slice(start, end)
    }
    const mode = selection === null ? 'whole' : 'selection'

    const focus = typeof body.focus === 'string' ? body.focus.trim().slice(0, MAX_FOCUS_CHARS) : ''
    const length = typeof body.length === 'string' && Object.hasOwn(LENGTH_RULES, body.length) ? body.length : 'auto'
    const dimensions = Array.isArray(body.dimensions)
      ? body.dimensions.filter(id => typeof id === 'string' && Object.hasOwn(DIMENSIONS, id))
      : []

    const route = resolveRoute(settings, ctx)
    if (route === undefined) {
      sendJson(response, 400, {
        code: 'no-model',
        error: '没有可用的模型。请在插件配置里成对设置 provider 与 model，或先在设置里选好默认模型。',
      })
      return
    }

    let context = { text: '', turns: 0, chars: 0, messages: 0 }
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (sessionId.length > 0) {
      const sessions = ctx.get('sessions')
      if (sessions !== undefined && typeof sessions.get === 'function') {
        try {
          const session = sessions.get(sessionId)
          context = collectContext(session)
        } catch (error) {
          ctx.logger?.warn?.('prompt-polish: context read failed: %s', error instanceof Error ? error.message : String(error))
        }
      }
    }

    try {
      const system = buildSystemPrompt({ dimensions, focus, mode, length })
      const userContent = buildUserContent({ context: context.text, draft, selection })
      const result = await streamText(ctx.llm, route, system, userContent, {
        maxOutputTokens,
        timeoutMs,
      })
      const text = unwrapOutput(result.text)
      if (text.length === 0) {
        sendJson(response, 502, { code: 'model-failed', error: '模型没有返回内容，请重试。' })
        return
      }
      sendJson(response, 200, {
        text,
        truncated: result.truncated,
        mode,
        context: { turns: context.turns, chars: context.chars, messages: context.messages },
        provider: route.provider,
        model: route.model,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      ctx.logger?.warn?.('prompt-polish: model call failed: %s', message)
      sendJson(response, 502, { code: 'model-failed', error: `优化失败：${message}` })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: ROUTE_PATH, handler }), 'prompt-polish: optimize route')
}

/** Hard dependencies: the model registry and the HTTP carrier. */
export const inject = ['llm', 'webServer']
