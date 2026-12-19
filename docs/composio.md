# Composio

Vitrine reaches GitHub, GitLab and Jira with its own logins (Settings, Connections). Other apps (a mailbox, a calendar, a chat) come through Composio, a hosted service that holds the apps' logins and offers their actions as tools behind one project API key. This page grows with each stage; what is built now is stage 1: the key, its check and its switch. No app is connected, no Composio session is made, and no tool reaches a Claude Code session yet.

## What stage 1 gives

- The setting `composio` (Settings, Composio; off by default). Off, nothing of Composio runs: no request leaves the Mac for it, Test and Save are refused (409, "Composio is off"), and a kept key stays as it is until removed. Only the owner turns it on: `vitrine settings set composio` is refused inside a Claude Code session, like the vault's switch.
- The Composio login, one at most: a project API key, its region (US or EU) and the Composio user Vitrine acts as. Added in Settings, Composio (key, region, Save, Test, Change key, Remove), or with `vitrine connections add composio [us|eu]`, the key on standard input. It is tested before it is kept, and nothing is kept when Composio refuses it.
- Test asks Composio who the key is (`GET /api/v3.1/auth/session/info`, read-only) and shows the project and organisation it answered as, or why it was refused, in a plain sentence with Composio's own words.
- `vitrine connections`, `vitrine connections test composio` and `vitrine connections remove composio`; `vitrine doctor`'s `composio` line: off, on with no key, or on with what the last test found.

## The client

`src/core/composio/client.ts`: plain `fetch` of Composio's REST API v3.1, no SDK.

| What | How |
|---|---|
| Where | `https://backend.composio.dev` (US) or `https://backend-eu.composio.dev` (EU): "An API key works only with the API host of its own region". `VITRINE_COMPOSIO_API` replaces the address for both, for the tests' fake |
| The key | In `x-api-key`, the header Composio's documentation names for a project key |
| Host check | The key goes only to its region's own host over https on the default port, or to this machine (127.0.0.1, localhost, [::1]). Any other address, `VITRINE_COMPOSIO_API` included, is refused before a request is made. A redirect is never followed |
| Timeouts | 15 s a request |
| 429 | A read waits a `Retry-After` of up to 10 s once and asks again; a longer one, or a second 429, is said: "try again in N seconds". Tool calls (a later stage) are never retried |
| Errors | 401, 403, 404, 5xx, a redirect, a network failure and a timeout each in a sentence, with Composio's message (`error.message`, else `message`) quoted |

The key is held in a private field. It is in no returned object, no thrown message and no log line: every sentence is scrubbed of it (`scrub`, src/core/connections.ts), then of anything else that looks like a secret.

## Key kinds refused

| Key | Why | Where |
|---|---|---|
| A user key, `uak_…` | It reaches every project of the organisation, and Composio answers it with its own 401 when sent as `x-api-key` | Refused by its prefix before anything is sent (`REFUSED_KEYS`, src/core/composio/login.ts) |
| An organisation key | It goes in `x-org-api-key`, which Vitrine never sends; its prefix is not documented | Composio answers 401: said as a wrong key |

A scoped project key goes in the same header as a full one and is accepted. Its permissions for the later stages: Session management read and write, Session tool execution write, Connected accounts read and write, Toolkits read, Tools read, Observability read.

## Where the key lives

In `<data>/connections.json`, beside the Jira, GitHub and GitLab logins: mode 0600, written whole and renamed into place, only by `src/core/connections.ts`; out of the store, the backups and the logs. The entry:

```json
"composio": {
  "region": "us",
  "key": "…",
  "userId": "vitrine_3f9a0c12b4d7",
  "account": "project Agents in Example Org",
  "problem": null,
  "checkedAt": 1765000000000,
  "connectedAt": 1765000000000
}
```

`userId` is the Composio user Vitrine acts as: `vitrine_` and 12 random hex digits unless one is given, never an address, since Composio keeps it as it is given. `account`, `problem` and `checkedAt` are what the last test of the kept key found, kept in the file so the doctor can say it.

Not in the vault: every call to an app needs the key, and the vault is off by default and locks after an idle hour, which would cut every session's apps; the vault's paths exist to hand values to sessions, and this key must never reach one.

Every answer and list (`GET /api/connections`, `vitrine connections`, the doctor) shows the login under its region's host with its region, user and `keyHint`, the key's first and last two characters, never more. `vitrine access` leaves it out until the apps reach sessions.

## What leaves the machine

Stage 1: the key, in `x-api-key`, to Composio's host of its region, when the owner tests or saves it. Nothing else, and nothing while the setting is off.

Later stages, which the Settings group says before a key is added: every call a session makes to a connected app, with its arguments and its result, passes through Composio's servers, and Composio keeps the connected apps' logins (refreshed there). Composio keeps execution logs with "request arguments and response data", by default for up to a year; Zero Data Retention, on paid plans, drops new payloads.

## Routes

The Connections routes, with `:provider` `composio` (src/shared/types.ts, Connections):

| Route | Does |
|---|---|
| `POST /api/connections/composio/test` | `{ token, region }` tests the key typed; an empty token tests the kept key and keeps what it found. 400 form, 409 off, 422 refused |
| `PUT /api/connections/composio` | Tests, then keeps the login: 201 with its view. An empty token keeps the kept key (a new region or user id). 400, 409 off, 422 |
| `DELETE /api/connections/composio/:host` | Forgets the login, whether the setting is on or off. 404 when none is kept for that host |

## Tests

`tests/composio-stub.ts` is a loopback fake of Composio's API, chosen with `VITRINE_COMPOSIO_API`: the key check now, the later stages' endpoints added to its route table. It records every request (method, path, whether the key came in `x-api-key`, the header names) and has `down` (503) and `limit` (429 with `Retry-After`) switches. `tests/composio.test.ts` covers the client and the routes, `tests/connections.test.ts` the list, `tests/connections-cli.test.ts` the command and the doctor. No test reaches the real service.

## Not confirmed

| Point | Built as | To change |
|---|---|---|
| Which endpoint names a project key's project, and its fields | `GET /api/v3.1/auth/session/info`, read leniently (`project.name`, `org.name`); a 200 naming nothing still passes | `WHO_PATH` and `answeredAs` in client.ts |
| An organisation key's prefix | None refused by prefix | One line in `REFUSED_KEYS` |
| Composio's error shape | `error.message`, else `message`, `error`, `detail` | `serviceSays` in client.ts |
