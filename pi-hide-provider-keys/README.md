# @butcool/pi-hide-provider-keys

Hides the direct OpenAI and MiniMax API providers from Pi by removing their API keys from the process environment.

## What it solves

When `OPENAI_API_KEY` or `MINIMAX_*_API_KEY` is exported in the parent shell, Pi discovers the direct providers automatically. This extension deletes those variables while Pi loads, so the providers are unavailable in Pi without changing the environment for the parent shell or other applications.

## Install

```bash
pi install npm:@butcool/pi-hide-provider-keys
```

From a checkout of [pi-extensions](https://github.com/butfool/pi-extensions), install the extension directory instead:

```bash
pi install ./pi-hide-provider-keys
```

Or load it for one run:

```bash
pi -e ./pi-hide-provider-keys
```

## Behaviour

- Deletes `OPENAI_API_KEY`, `MINIMAX_API_KEY` and `MINIMAX_CN_API_KEY` from `process.env` when the extension is loaded.
- Does not touch the parent shell environment or any other application.

## Configured providers

Model providers configured in Pi's own settings or `models.json` (for example custom OpenAI-compatible providers with their own keys) are unaffected; only the direct providers that read these environment variables are hidden.
