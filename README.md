# pi-ipc-consent

A script running inside a Pi session can ask the operator for consent and block until the answer comes back. The answer returns to the script, not to the model.

## How a script asks

Pi injects `PI_SESSION_ID` into every command its shell tools run. The socket for that session is:

```text
~/.cache/pi-ipc-consent/consent-$PI_SESSION_ID.sock
```

Send one JSON line and half-close the write side. The extension answers with one JSON line and closes the connection.

```json
{"requestId": "7f3a", "sessionId": "<PI_SESSION_ID>", "title": "Run production query", "message": "SELECT Id FROM corporation_info WHERE Id = 137\nsource: bj_esop_rds  basename: esop", "payloadHash": "sha256:<hex>"}
```

```json
{"requestId": "7f3a", "allow": true, "payloadHash": "sha256:<hex>"}
```

`payloadHash` is echoed back unchanged, so the script can check that the consent covers the exact payload it is about to send. The dialog times out after 120 seconds; a timeout, Escape, or a cancelled dialog all answer `allow: false`. A connection that cannot be opened means no consent.

## What the operator sees

A confirmation dialog whose title is `<project> · <session id, first 8> · <title>` and whose body is the `message`. The terminal reports the wait as a permission prompt.

## What it does not do

The extension holds no credentials and judges nothing about the request. It only asks and reports the answer. A process running as the same user can still act without asking; this extension makes the operator's consent reachable, it does not confine the model.
