# Changelog

## [0.6.1] - 2026-12-31

- Apply Pi's image blocking setting to remote checkpoints and archive replay.
- Keep short text-only archives intact and carry retained user requests across compactions.
- Read archive frames asynchronously under a bounded cache and write frames after the progress check succeeds.
- Route summaries through Pi's model registry and fall back to built-in compaction when automatic methods are exhausted.
- Allow `sharp` `^0.35.5` so this extension and `pi-image-compress` load one shared `libvips` instead of two copies in the same Pi process.

## [0.6.0] - 2026-12-30

- Supports Codex subscriptions routed through Magpie. The `magpie` provider's `codex/*` Responses models use Magpie's `/responses/compact` with the configured gateway credentials and replay the native checkpoint through the same gateway.

## [0.5.0] - 2026-12-30

- Adds `/compact remote` and puts Codex remote compaction first in the default method order for official `openai-codex` subscription models. It uses the Responses V2 stream and saves the returned checkpoint for subsequent Codex requests.

## [0.4.0] - 2026-12-29

- Sizes snapcompact frames from the room under Pi's compaction trigger (`contextWindow - reserveTokens`) instead of a fixed window share: the compacted context targets under 60% of the trigger, frames take at most half the remaining room, and one frame is always allowed (Oh My Pi's archive sizing).
- Adds Oh My Pi's progress guard: a threshold compaction that lands above 80% of the trigger is skipped and the next configured method runs.
- Honors Pi's `model.inputLimits`: frame geometry is clamped to `images.resize` (`maxWidth`/`maxHeight`), frame count is capped by `images.maxPerRequest` / `maxPerMessage` minus images already in the kept tail, and the frame payload budget is capped at half `maxRequestBytes`.
- Retains the user prompts of the archived span verbatim in the lead-in (`snapcompact.retainedPromptChars`, default 12000) so an archive that drops its middle cannot drop the user's instructions.
- `snapcompact.includeThinking` now defaults to `false`, matching Pi's own summary serialization, which omits thinking blocks.
- Handoff summaries now end with Pi's `<read-files>` / `<modified-files>` trailers instead of a custom `<files>` block.

## [0.3.0] - 2026-12-29

- Caps snapcompact frames at a quarter of the model's context window (`ARCHIVE_CONTEXT_SHARE`, 1200 tokens per frame), so small-window models never receive an archive they cannot afford; a 4k window falls back to a bounded text-only archive instead of shipping the whole transcript.
- Adds a renderability gate: characters the frame font stack cannot draw are written as `?`, and snapcompact refuses (letting the next method run) when more than 5% of the transcript falls outside the drawable set.
- `maxFrames: 0` now keeps the two text edges only instead of storing the whole transcript as text; a capped frame limit behaves the same way.
- Documents the frame-vs-downscale trade-off (defaults stay under the 1024x1024 edge gateways downscale to) and the accuracy limits of dense renders.

## [0.2.0] - 2026-12-29

- Archives a condensed transcript instead of raw serialized messages: `¶user:`/`¶think:`/`¶ai:`/`¶call:` scopes, tool output inside `<out>` next to its call, base64 data URLs elided, and per-entry elision limits (`toolResultMaxChars`, `toolArgMaxChars`, `toolCallMaxChars`, `includeThinking`).
- Derives the archive budget from frame capacity (`maxFrames + 2` frames' worth of characters, one frame per text edge) and drops only the older middle, counting the dropped characters; `snapcompact.maxSourceChars` is ignored with a warning.
- Packs the transcript solid: rows wrap at `charsPerLine` and line breaks become a solid block `█` marker, so a frame carries `charsPerLine * linesPerFrame` characters; `maxFrames` default raised to 16.
- Counts the archive's real token cost (1200 tokens per frame plus text edges) in `stats` and `estimatedTokensAfter`.
- Renders frames as 4-tone palette PNGs, cutting frame bytes roughly fivefold.
- Caps frame payload per request with `snapcompact.maxFrameDataBytes` (default `3000000`); frames past the budget are dropped from the oldest side with a note in the archive.
- Normalizes typographic glyphs, emoji, and control bytes before rendering so frames never depend on glyphs the font lacks.

## [0.1.2] - 2026-12-29

- Adds idle compaction: after a turn settles, a session that stays idle at or above `idle.thresholdTokens` is compacted after `idle.timeoutSeconds`. Defaults are enabled, `200000` tokens, and `300` seconds.

## [0.1.1] - 2026-12-29

- Removes the `/multi-compact` command. Enablement, method order, and per-method settings are controlled only by `multi-compact.json`.
- Keeps the plugin enabled by default (`enabled: true`).

## [0.1.0] - 2026-12-29

First release.

- Adds multi-strategy compaction with a configurable `methodOrder`: `snapcompact`, `handoff`, `shake`, and Pi's native `soft` summary fallback.
- Adds vision-aware `snapcompact` archival: history is serialized, wrapped by display width, rendered to PNG frames through `sharp`, stored beside the session, and injected back into model context as image blocks; non-vision models get a bounded text view.
- Adds `handoff` LLM briefings, skipped on overflow recovery.
- Adds deterministic no-model `shake` checkpoints with a minimum-savings gate for automatic compaction.
- Adds `/multi-compact` status/session toggle/session order override, `/compact <mode> [focus]` dispatch with `/compact` method-name completion, and the `compact_recall` recovery tool.
- Validates `~/.pi/agent/configs/multi-compact.json` (or under `PI_CODING_AGENT_DIR`) with warnings for invalid values.
