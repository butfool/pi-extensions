# pi-extensions

A collection of [Pi](https://pi.dev) coding-agent extensions by butfool. Each extension lives in its own directory of this repository as an independent package with its own `package.json` (`pi.extensions`), README, CHANGELOG, and LICENSE.

## Extensions

| Extension | Description |
| --- | --- |
| `pi-but-cool-banner` | Show an animated But.Cool startup wordmark and recent named sessions from the current project. |
| `pi-clone-window` | Clone the current Pi session into a new Herdr tab, pane, or space, and show the tree of sessions it forked. |
| `pi-color-preview` | Draw inline TrueColor swatches for color literals in the transcript, with a `/colors` palette inspector and WCAG contrast tools. |
| `pi-copy-resume` | Copy the `pi --session <id>` resume command to the clipboard when Pi exits. |
| `pi-hide-provider-keys` | Hide the direct OpenAI and MiniMax API providers by removing their API keys from Pi's process environment. |
| `pi-image-compress` | Compress images entering a Pi session to WebP before they are stored in conversation history. |
| `pi-inline-skills` | Invoke Pi skills anywhere in a prompt with `$name` or `/skill:name`. |
| `pi-lingo` | Review each Pi user prompt for language issues and show a word-level correction card. |
| `pi-ipc-consent` | Ask the operator for consent on behalf of a script running inside the current Pi session. |
| `pi-mermaid-image` | Draw mermaid fences in assistant replies as terminal images rendered by the local mermaid-cli (`mmdc`). |
| `pi-model-picker` | Three-pane model picker for Pi: provider list, model list, and an inspector with per-model thinking levels. |
| `pi-multi-compact` | Multi-strategy context compaction with Codex subscription remote compaction, vision bitmap archives, LLM handoffs, mechanical checkpoints, and Pi summaries. |
| `pi-recap` | Inject a recap card into the transcript after a session sits idle, summarizing goal, latest change, verification, and next step. |
| `pi-skill-arguments` | Claude Code style skill arguments for Pi: `argument-hint` in the input line and `$ARGUMENTS` placeholders. |
| `pi-title-renamer` | Automatically name each Pi session from its conversation and apply the title to the terminal, session, and Herdr tab. |

Each extension's README lists its requirements, commands, and settings.

## Install

From a checkout of this repository, install an extension by pointing Pi at its directory:

```bash
pi install ./pi-clone-window
```

Or load it for a single run:

```bash
pi -e ./pi-clone-window
```

Directory installs load the working tree directly, so local edits take effect on `/reload` or restart.

## Local development

Install workspace dependencies once from the repository root:

```bash
npm install
npm run typecheck
npm run test
```

## Publishing

Each extension is also published as an independent npm package (`@butcool/pi-*`, plus unscoped `pi-image-compress`) from its directory. Bump `version` in the extension's `package.json`, add a `CHANGELOG.md` entry, and push to `main`; `.github/workflows/publish.yml` checks and publishes any workspace whose version is not yet on npm.

## Adding an extension

1. Create a new `pi-<name>/` directory at the repository root with its own `package.json` declaring `pi.extensions`.
2. Add `README.md`, `CHANGELOG.md`, and `LICENSE` inside that directory.
3. Add a row to the table above.

Repository conventions for agents and contributors are in `AGENTS.md`.
