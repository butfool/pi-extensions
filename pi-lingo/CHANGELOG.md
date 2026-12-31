# Changelog

## [0.2.0] - 2026-12-30

- Add `outputFormat: "json" | "lines"`. `lines` asks the model for `FIX` / `original` / `corrected` / `reason` / `rule` / `END` blocks instead of JSON, for small models with weak JSON output. `json` stays the default.
- Accept rule names case-insensitively and normalize them to the configured rule name.
- Require `Chinese to English` corrections to replace Chinese with English text instead of rewording Chinese in place, and keep `English Grammar` / `English Polish` corrections from rewriting Chinese.
- In `lines` mode, fill a missing `rule` line from the only enabled rule and present the reviewed text as `Input:` instead of XML-style tags.
- Show the active output format in `/lingo` status and in expanded review steps.

## [0.1.0] - 2026-12-30

First release.

- Review each Pi user prompt in the background and show a transcript card with word-level corrections.
- Switch the trigger policy in config: all prompts, keywords, regex gate, regex extract, or English-character threshold.
- Apply the built-in grammar, polish, and Chinese-to-English rules, plus custom rules from config.
- Mask code, URLs, paths, emails, and optional identifiers before the review model sees the prompt.
- Retry once when the model output fails the review contract, and show a failure card on timeout or model errors.
- Provide `/lingo`, `/lingo on`, and `/lingo off` for the current session.
