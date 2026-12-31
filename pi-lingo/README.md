# @butcool/pi-lingo

Review each Pi user prompt for language issues and show the result in the transcript. The prompt itself is sent unchanged. Review cards stay in the current Pi session and are not sent to the main model. The extension keeps no separate history.

## Behaviour

1. A typed or RPC prompt is checked against the trigger policy.
2. Matching prompts are reviewed in the background with the configured model, default `magpie/group/tiny`.
3. The transcript gets one card: clear, corrections, or failed.
4. Corrections show a word-level `−` / `+` pair and a numbered reason with the rule name.

Skipped prompts produce no card and no model call. Commands, short acknowledgements, and code-only prompts are treated as noise when `skipNoise` is on.

Expand a card to see the review steps: policy, protection, attempts, and result.

## Commands

```text
/lingo        show whether review is on, the trigger policy, model, and enabled rules
/lingo on     enable review for this session
/lingo off    disable review for this session
```

Session toggles do not rewrite the config file.

## Configuration

Read from `~/.pi/agent/configs/lingo.json` and, when present, `<cwd>/.pi/lingo.json`. Project values override global values. Defaults:

```json
{
  "enabled": true,
  "model": { "provider": "magpie", "id": "group/tiny" },
  "outputFormat": "json",
  "timeoutMs": 15000,
  "skipNoise": true,
  "showClear": true,
  "policy": {
    "mode": "englishThreshold",
    "keywords": [],
    "regex": "",
    "englishThreshold": 50
  },
  "rules": {
    "englishGrammar": true,
    "englishPolish": false,
    "chineseToEnglish": false,
    "custom": []
  },
  "protection": {
    "enabled": true,
    "categories": ["code", "url", "path", "email", "injected"]
  }
}
```

### Output format

`outputFormat` selects how the review model returns corrections:

| Value | Model output |
| --- | --- |
| `json` (default) | One JSON object with a `corrections` array. |
| `lines` | Plain labeled lines, for small models with weak JSON output. |

In `lines` mode the model writes one block per correction and `CLEAR` when nothing needs a change:

```text
FIX
original: I has a error
corrected: I have an error
reason: Subject-verb agreement and article.
rule: English Grammar
END
```

The line parser tolerates a missing `FIX` header or `END` line, case-insensitive labels, markdown fences, and multi-line field values. When exactly one rule is enabled, a missing `rule` line falls back to that rule's name. Corrections still pass the same checks as in `json` mode: `original` must occur in the reviewed input, `corrected` must differ, the rule must be enabled, protected placeholders must survive, and Chinese text stays unchanged unless a rule allows it.

### Trigger policy

`policy.mode` selects one trigger:

| Mode | Reviews when |
| --- | --- |
| `allPrompts` | Every prompt |
| `containsCharacters` | The prompt contains any string in `policy.keywords` |
| `regexGate` | The prompt matches `policy.regex` |
| `regexExtract` | `policy.regex` matches exactly one fragment; only that fragment is reviewed |
| `englishThreshold` | ASCII letters are at least `policy.englishThreshold` percent of non-whitespace characters |

### Rules

Built-in rules:

- English Grammar: correct high-confidence English grammar errors. Do not rewrite Chinese text.
- English Polish: polish English wording while preserving meaning. Do not rewrite Chinese text.
- Chinese to English: translate Chinese text into natural English.

When Chinese to English is enabled, a correction made under that rule must leave no Chinese characters in `corrected` and must contain English words; a Chinese-to-Chinese rewording is rejected and retried. English Grammar and English Polish never change Chinese text, even when Chinese to English is on; a translation labeled with one of those rules is rejected.

Custom rules are objects with `id`, `name`, `description`, and optional `enabled` (default true). Chinese text may change only when Chinese to English is on or at least one custom rule is enabled.

### Protection

Before the review model sees the prompt, enabled categories are replaced with placeholders and restored in the card:

- `code`: fenced and inline code
- `url`, `path`, `email`
- `injected`: `<system-reminder>`, `<command-*>`, and `[Image: ...]` blocks
- `identifier`: camelCase and snake_case names, off by default

## Install

```bash
pi install ./pi-lingo
```

Or add the directory to `packages` in `~/.pi/agent/settings.json`.

## Development

```bash
npm install
npm run typecheck
npm test
```

## License

MIT.
