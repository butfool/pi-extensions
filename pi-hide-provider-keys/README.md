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

- Deletes `OPENAI_API_KEY`, `MINIMAX_API_KEY` and `MINIMAX_CN_API_KEY` from this Pi process's `process.env` when the extension module loads.
- Does not touch the parent shell environment, other applications, or keys stored in Pi's own config files.
- Commands Pi starts after the extension loads inherit the modified process environment, because Pi copies the current `process.env` when it spawns them.

## Scope

The change is limited to the environment of the Pi process that loaded the extension. It does not:

- Remove the variables from the parent shell, or from processes that were already running.
- Edit shell startup files. A command that starts a login shell can export the variables again from those files.
- Hide providers configured with their own keys in Pi settings or `models.json`.
- Use a provider-unregister API. Pi's public `unregisterProvider` only removes a provider an extension registered; it does not hide a built-in provider.

Use this extension when the goal is to keep Pi from discovering the direct OpenAI and MiniMax providers through these environment variables. Clearing the variables in the parent shell before starting Pi is a separate step, and it affects that shell.

## Configured providers

Model providers configured in Pi's own settings or `models.json` (for example custom OpenAI-compatible providers with their own keys) are unaffected; only the direct providers that read these environment variables are hidden.
