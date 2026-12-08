# Prompt polish

`dsh-prompt-improver` · MIT · a DeepSeek Harness (DSH) plugin bundle.

Adds a **Polish prompt / 优化提示词** control to the composer tool row in the DeepSeek Harness web GUI, left of the send button.

## How to use it

1. Write or paste a draft in the composer. Optionally select the part you want rewritten — with no selection the whole draft is targeted.
2. Click **优化提示词 / Polish prompt**. A small card pops up above the composer; it floats over the page, takes no layout space from the conversation, and does not block clicks.
3. In the card:
   - the header line says which range is targeted (`选中 23 字` / `整段 87 字`), and the preview below it **highlights the selected part**;
   - **重新获取选区 / Recapture selection** re-reads a new selection from the composer; **改为整段 / Use whole draft** switches to the whole draft;
   - **重点要求** is a free-text field (max 200 characters) for what this pass should emphasize. It starts filled with a default instruction (中文界面：不要输出一大段没有意义的文字浪费token；目的未达成时不要交付……；English UI: a matching English sentence), is remembered after you edit it, and clearing it disables that instruction — an empty field is remembered as empty;
   - **篇幅 / Length** sets the target size for the rewrite: 自动 (default rule) / 精简 (about 0.6× the draft) / 保持 (about the same) / 展开 (about 1.5–2×), and the choice is remembered;
   - the direction chips choose what to cover — 设定身份, 完善细节, 交付产品, 边界约束, plus 补全背景, 明确目标, 验收标准, 受众与语气.
4. Click **优化 / Polish**. The request runs in the background: the card can be closed and the composer stays usable.
5. When the result arrives, the compositor text is replaced **only if the draft is still exactly what was submitted**. Otherwise the result waits: the button shows a small badge and the card offers **应用结果 / Apply result** or **丢弃 / Discard**. **撤销 / Undo** restores the pre-polish text while the composer still holds a result.

## Context

Each request sends the composer draft plus the last **6 conversation turns** (human messages and assistant text only, tool calls and reasoning excluded), capped at **6000 characters**. The model uses them only to understand intent; they are never copied into the rewrite.

## Behaviour you can rely on

- Nothing blocks the page: no backdrop, no focus steal, `Escape` or a click outside closes the card, and closing does **not** cancel a running request (**取消 / Cancel** does).
- A late result never overwrites typing you did meanwhile, and never lands in a different Session.
- The primary action is disabled while the composer is busy sending, so a result cannot repopulate a composer you already sent.
- If the draft contains `@` file or skill references, polishing is refused with an explanation: replacing the draft would flatten those chips into plain text.

## What it sends

Each click is one extra model request, separate from the message you later send. Only the composer draft, the selected range, the emphasis note, the direction ids, the Session id and the conversation turns described above leave the page; they go to this Harness Host, which forwards them to the configured model provider. No other page data or attachments are included.

## Configuration

```yaml
- insert:
    - id: prompt-polish
      name: 'dsh-prompt-improver'
      config:
        provider: deepseek           # optional; must be paired with model
        model: deepseek-chat         # optional
        maxOutputTokens: 2048        # default 2048
        timeoutMs: 90000             # default 90000
```

Without `provider`/`model` the profile's default model route is used.

## Limitations

- One shot: the rewrite sees the composer draft and the conversation turns above, not files, attachments or tool output.
- Drafts over 12 000 characters are refused; an output that hits the token cap is reported as truncated.
- Highlighting happens in the plugin's card, not inside the composer: the Harness exposes no plugin-facing editor decoration API.
- The Host endpoint only answers requests from this machine.
- Turning the plugin off in **Plugins** removes the control and the endpoint.
