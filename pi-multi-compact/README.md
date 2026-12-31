# @butcool/pi-multi-compact

Multi-strategy compaction for Pi, modeled on Oh My Pi's compaction chain. Pi can choose from five methods and follow the configured order when a method is unavailable or produces too little savings.

| Method | Model call | What it does |
| --- | --- | --- |
| `remote` | Yes | Uses Codex server-side compaction through the `openai-codex` subscription provider or a Magpie `codex/*` Responses model. |
| `snapcompact` | No | Archives older history into dense PNG text frames that a vision-capable model reads back. Requires a model whose `input` includes `image`. |
| `handoff` | Yes | Writes a structured handoff document (`Goal`, `Progress`, `Key Decisions`, `Next Steps`, ...) using the active or a configured model. Skipped on overflow recovery because the overflowing history cannot be replayed. |
| `shake` | No | Builds a deterministic mechanical checkpoint from the messages being summarized: files, recent user requests, tool calls and outcomes, and recent assistant notes. |
| `soft` | Yes | Pi's native structured summary (`compact`), optionally on a configured model. Always the final fallback. |

## Install

```bash
pi install npm:@butcool/pi-multi-compact
```

Or load a checkout:

```bash
pi install ./pi-multi-compact
```

Requires Pi 1.11 or newer and Node 22.19 or newer. Run `/reload` after installing or changing the configuration.

Do not enable another extension that also returns custom compactions through `session_before_compact`; only one custom compaction result is applied.

## Method selection

Compaction is planned when Pi triggers manual `/compact`, the context threshold, overflow recovery, or idle compaction. The configured `methodOrder` is filtered by what can run:

- `remote` is available on Codex subscription models through OpenAI or Magpie. The automatic chain tries the next method when the backend fails or Pi's boundary splits a user turn.
- `snapcompact` is skipped when the active model cannot read images.
- `handoff` is skipped for `overflow`.
- `soft` is appended as the final configured fallback for automatic and plain `/compact` runs. Pi's built-in compaction handles the request if the configured chain is exhausted.
- A pinned `/compact <mode>` runs only that method; unavailable or failed pinned methods cancel with a message instead of falling through.
- Focus text without a mode (`/compact focus on the migration`) implies an LLM summary and selects `soft`.
- `shake`, `snapcompact`, and `remote` reject focus instructions.
- Automatic `shake` requires at least `shake.minSavingsTokens` estimated savings; manual `/compact shake` runs regardless.

The default order is `remote → snapcompact → handoff → shake → soft`. Codex subscription sessions try `remote` first. Other vision models start with `snapcompact`, and other text-only models start with `handoff` or use `shake` on overflow. A custom `methodOrder` can include `remote` at any position.

## Commands

- `/compact [remote|shake|snapcompact|handoff|soft] [focus]` — run one method, or the full configured chain when no mode is given. Type `/compact ` to complete a method name; `handoff` and `soft` insert a trailing space so focus text can follow.

Enablement, method order, and per-method settings come only from the config file. The plugin is enabled by default.

## Idle compaction

After a turn settles, if the session stays idle and context is at least `idle.thresholdTokens`, the plugin waits `idle.timeoutSeconds` and then runs the same method chain as a plain `/compact`. Defaults are on, `200000` tokens, and `300` seconds. New input, a new agent run, another compaction, or session shutdown cancels the wait. A non-empty editor draft or an open extension prompt postpones the wait and starts it again.

## Tool

- `compact_recall` — recover original session entries hidden by compaction. Pass `query` to search the current branch (case-insensitive), or `entryId` to read one entry. `limit` caps matches (default 5, max 20).

## Configuration

The config file is `~/.pi/agent/configs/multi-compact.json` (relative to `PI_CODING_AGENT_DIR` when set). Missing fields use defaults, including `enabled: true`; invalid values produce a warning and fall back. The file is read at session start, before compaction, and when an idle wait is armed or fires.

```json
{
  "enabled": true,
  "methodOrder": ["remote", "snapcompact", "handoff", "shake", "soft"],
  "shake": {
    "minSavingsTokens": 2000,
    "maxLedgerChars": 8000,
    "keepUserMessages": 6,
    "maxToolLines": 40,
    "maxFiles": 40
  },
  "snapcompact": {
    "maxFrames": 16,
    "textEdgeChars": 0,
    "charsPerLine": 110,
    "linesPerFrame": 45,
    "cellWidth": 8,
    "cellHeight": 14,
    "fontSize": 12,
    "padding": 16,
    "textFallbackChars": 24000,
    "toolResultMaxChars": 2000,
    "toolArgMaxChars": 500,
    "toolCallMaxChars": 2000,
    "includeThinking": false,
    "retainedPromptChars": 12000,
    "maxFrameDataBytes": 3000000
  },
  "handoff": {
    "model": "",
    "maxOutputTokens": 4096
  },
  "soft": {
    "model": ""
  },
  "idle": {
    "enabled": true,
    "thresholdTokens": 200000,
    "timeoutSeconds": 300
  }
}
```

- `handoff.model` and `soft.model`: `provider/model-id`; empty uses the active session model.
- `snapcompact.maxFrames`: maximum number of PNG frames; one frame holds `charsPerLine * linesPerFrame` characters, so the archive budget is `maxFrames + 2` frames' worth of text. Frames are also sized from the room under Pi's compaction trigger (`contextWindow - reserveTokens`): the compacted context should stay under 60% of the trigger, frames take at most half of what that leaves after the kept tail and the archive text, and one frame is always allowed. `maxFrames: 0` keeps the archive text-only. The full transcript is kept if it fits in the two text edges.
- `snapcompact.textEdgeChars`: verbatim text kept on each side of the frames; `0` keeps one frame's worth of characters per side.
- `snapcompact.toolResultMaxChars`, `toolArgMaxChars`, `toolCallMaxChars`: per-entry elision applied while condensing the transcript. `includeThinking` defaults to `false`, matching Pi's own summary serialization (replayed thinking is often not in the live context).
- `snapcompact.retainedPromptChars`: verbatim user prompts kept beside the frames, newest first, so an archive that drops its middle cannot drop the user's instructions; `0` turns the section off.
- `snapcompact.maxFrameDataBytes`: base64 bytes of frame images one request may carry (default `3000000`, capped further at half of the model's `inputLimits.maxRequestBytes`). Frames past the budget are dropped from the oldest side and replaced with a note; `0` ships the archive text-only. The archive obeys `inputLimits.images.maxPerMessage` and the remaining capacity under `inputLimits.images.maxPerRequest`. `inputLimits.images.resize` clamps frame geometry. Pi's `images.blockImages` uses text-only archives and omits images from remote compaction. Older remote checkpoints without a record of that setting use the text checkpoint.
- `snapcompact.maxSourceChars` is no longer used and produces a warning; the archive budget follows frame capacity.
- A threshold compaction whose result lands above 80% of the trigger has not made room, so snapcompact is skipped and the next configured method runs (Oh My Pi's progress guard).
- `shake.minSavingsTokens` only gates automatic shake; focus and manual shake are unaffected.
- `idle.timeoutSeconds` must be at least 60. Set `idle.enabled` to `false` to turn idle compaction off.

## Codex remote compaction

Use `/compact remote` to request native compaction explicitly, or `/compact` to run the configured chain.

- **OpenAI**. Select an `openai-codex` model signed in to your ChatGPT subscription through Pi's `/login`. The extension sends a `compaction_trigger` to the Codex Responses endpoint.
- **Magpie**. Select a `codex/*` model on Pi's `magpie` provider configured with the `openai-responses` API. The extension uses the configured gateway credentials and calls Magpie's `/responses/compact`. Magpie handles the upstream subscription authentication. The gateway must expose this endpoint for the selected model.

The session file stores the encrypted checkpoint and a bounded set of user messages. Later requests on the same route replay them before Pi's verbatim recent messages, including after reopening the session. Other routes receive a mechanical text checkpoint. `compact_recall` can retrieve original entries.

## How snapcompact works

1. The messages Pi is about to replace are condensed into a compact transcript (Oh My Pi's snapcompact shape): `¶user:`, `¶think:`, `¶ai:`, `¶call:` scopes, each tool result inside `<out>...</out>` next to its call, base64 data URLs elided, and tool traffic bounded by the `*MaxChars` limits. The condensed transcript is folded into the previous snapcompact archive text when one is present on the branch.
2. The transcript is packed solid: rows wrap at `charsPerLine` by display width (CJK glyphs count as two cells) and line breaks become a solid block `█` marker, so every row fills the frame. One frame holds `charsPerLine * linesPerFrame` characters; the oldest and newest rows stay verbatim text (one frame's worth each by default) and the newest middle rows fill up to the frame limit sized from the compaction trigger. Anything older is dropped from the middle and reported in the summary and in `stats.truncatedChars`. Characters the monospace stack cannot draw (Arabic, Indic, Thai, unassigned ranges) are written as `?`; when more than 5% of the transcript falls outside that set, snapcompact refuses and the next configured method runs instead. The user prompts of the archived span stay verbatim under `EARLIER USER REQUESTS` in the lead-in.
3. Text is rendered to a 4-tone palette PNG with `sharp` from SVG using system monospace/CJK fallback fonts. Frames are written to a unique directory under `<sessionDir>/multi-compact-frames/` once the candidate passes the progress guard.
4. The compaction entry's `details.multiCompact.archive` stores the text edges, the kept archive text, and frame file names; `stats` records frame, text, and image tokens. On each request, the `context` hook expands that entry into text and image blocks inside `<archived-history>` markers, dropping frames past `maxFrameDataBytes` with a note; non-vision models receive a bounded plain-text view instead.
5. Frames stay on disk and are not deleted automatically, since older branches may still reference them.

## Limitations

- `shake` produces a deterministic mechanical checkpoint (Pi's compaction boundary still keeps the recent tail); it does not perform Oh My Pi's in-place per-message elision.
- `handoff` and `soft` use a model request and are lossy. They do not reuse a warm prompt-cache side request; handoff is skipped on overflow. The handoff summary ends with Pi's `<read-files>` / `<modified-files>` trailers.
- `snapcompact` depends on the model actually reading dense text images and on fonts available through `sharp`; image quality varies by platform and model. Dense renders lose exact identifiers more readily than text, so the newest tail and the text edges stay verbatim and `compact_recall` can pull originals back. It consumes image tokens on every subsequent request (counted as 1200 tokens per frame in `stats`, Pi's image estimate); the archive costs roughly one token per four archived characters.
- Frame geometry is fixed per config, not per provider lineage, and there is no per-model frame-token price table: frames are charged Pi's flat 1200-token image estimate. The defaults (912x676px at 12px monospace, 4950 characters per frame) stay under the 1024x1024 edge gateways such as Cursor downscale to and inside the default `inputLimits.images.resize` box; raising `charsPerLine`/`linesPerFrame` past that edge risks blurred frames on those hosts.
- Per-turn tool-result pruning, in-place elision, and two-tier frame density are outside the plugin's scope.
- Idle compaction waits for a settled idle session. It does not use Oh My Pi's prompt-cache expiry timing, and it does not precompute a summary before the wait ends.
- Pi's threshold, manual, and overflow triggers are otherwise unchanged. There is no background precompute.
- `compact_recall` searches entries on the current branch only.

## Development

```bash
npm run typecheck --workspace pi-multi-compact
npm run test --workspace pi-multi-compact
```
