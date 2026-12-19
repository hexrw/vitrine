# Composio

Vitrine reaches GitHub, GitLab and Jira with its own logins (Settings, Connections). Other apps (a mailbox, a calendar, a chat) come through Composio, a hosted service that holds the apps' logins and offers their actions as tools behind one project API key. This page grows with each stage; what is built now is stage 1, the key, its check and its switch, and stage 2, the apps: connecting them, their scope and mode, removing them. No Composio session is made for a scope, and no tool reaches a Claude Code session yet.

## What stage 1 gives

- The setting `composio` (Settings, Composio; off by default). Off, nothing of Composio runs: no request leaves the Mac for it, Test and Save are refused (409, "Composio is off"), and a kept key stays as it is until removed. Only the owner turns it on: `vitrine settings set composio` is refused inside a Claude Code session, like the vault's switch.
- The Composio login, one at most: a project API key, its region (US or EU) and the Composio user Vitrine acts as. Added in Settings, Composio (key, region, Save, Test, Change key, Remove), or with `vitrine connections add composio [us|eu]`, the key on standard input. It is tested before it is kept, and nothing is kept when Composio refuses it.
- Test asks Composio who the key is (`GET /api/v3.1/auth/session/info`, read-only) and shows the project and organisation it answered as, or why it was refused, in a plain sentence with Composio's own words.
- `vitrine connections`, `vitrine connections test composio` and `vitrine connections remove composio`; `vitrine doctor`'s `composio` line: off, on with no key, or on with what the last test found.

## Apps (stage 2)

Under the kept key, in Settings, Composio, while the setting is on and the key's last test passed: the apps connected through Composio, one row each, with the app's name (and the alias given, to tell two accounts of one app apart), the account as Composio names it (an address), its state, its scope and its mode. Each row's actions are in its menu (right-click, the menu key, Shift+F10, a long press, its "more" button) and as buttons: Reconnect (unless connected), Scope, Mode, Remove. The palette's "Connect an app" opens Settings at the group with its dialog open. All of it is Advanced mode's, as the group is. The logic is in `src/core/composio/apps.ts` (server) and `web/src/lib/composio-apps.ts` (page); the words in `glossary-composio.ts`.

**Connect an app.** A search over Composio's catalogue (`GET /api/v3.1/toolkits?search=`), and an optional alias. Choosing an app opens a tab at once, inside the click, so a popup blocker lets it through; the server then asks Composio for a sign-in link through a management session for Vitrine's user (`POST /api/v3.1/tool_router/session`, connections managed, several accounts a toolkit; made once a process and made again when Composio has forgotten it), `POST …/session/{id}/link` `{ toolkit, alias }`, and the tab goes to the page it answers (`redirect_url`). The link is opened only when it is on `composio.dev` over https, or on this machine when the API is (the tests' fake); the tab has no opener. The owner signs in on Composio's page, then the app's. The page asks the server every 5 seconds (`GET /api/connections/composio/apps/:id`), which asks Composio for the account (`GET /api/v3.1/connected_accounts/{id}`): ACTIVE is connected; FAILED, or EXPIRED on a first connect, ends it; still not finished 2 minutes after the link was made, it is `expired` with "The sign-in was not finished within 2 minutes; Reconnect opens a new one." The account Composio left waiting is not deleted then; Remove deletes it. A browser that refused the tab gets a button to open the page.

A new app is read only, for all projects.

**States.** `pending` (a sign-in open), `active`, `failed`, `expired` (Reconnect), `inactive` (turned off at Composio), `gone` (Composio no longer has the account; Remove forgets it), `removing` (a removal that did not finish; Remove tries again).

**Reconnect.** A new sign-in for the same account (`POST /api/v3.1/connected_accounts/{id}/refresh`), so its id, which stage 3 pins in each scope's session, stays; the row waits again as on Connect. An account Composio no longer has, or a row that never got one, gets a new link instead, and its new id. A stale EXPIRED from before the reconnect is waited out to the 2 minutes.

**Scope.** All projects (the vault's Global) or some, ticked from the projects Vitrine knows; at least one, and only known ids. Kept as `scope` and `project_ids`. Nothing uses it before stage 3, which makes one Composio session per scope.

**Mode.** Read only (the default) or all tools; the dialog says that all tools lets a session in the scope send, delete and change settings through the account. Nothing uses it before stage 3, where read only hides the app's tools tagged as writing and the relay refuses any tool not marked read-only.

**Remove** says first what it does at the service: Vitrine asks Composio to revoke the account's access at the app (`POST /api/v3.1/connected_accounts/{id}/revoke`), then to delete the account at Composio (`DELETE /api/v3.1/connected_accounts/{id}`), then forgets the row with its scope and mode. A sign-in never finished is deleted without a revoke. Composio answering 404 to either counts as done. When either fails, the row stays, state `removing`, with Composio's words and "Remove again to try again"; a revoke already done is not asked again. Composio warns that deleting alone does not always revoke at the provider, so the confirmation links Google's or Microsoft's own page of connected apps for their apps.

**Refused.** `jira`, `github` and `gitlab` stay Vitrine's own connections: the catalogue lists them last, saying so, and Connect answers 422, "GitHub stays one of Vitrine's own connections, not a Composio app: add it in Settings, Connections.", before any request.

**The list** is Vitrine's rows for its Composio user, each brought up to date with the service's account, then every account at the service no row holds: another Composio user's of the same project (shown, never touched), or one Vitrine's user made elsewhere ("Connected outside Vitrine: offered to no session"). An account a row names that the service no longer lists is `gone`. When the service cannot be read, the rows show as last known, with why.

**The store** (`composio_apps`, no secret; the accounts' tokens stay at Composio, the key in `connections.json`):

| Column | Holds |
|---|---|
| `id`, `user_id` | Vitrine's row; the Composio user it belongs to (`vitrine_…`) |
| `toolkit`, `name` | Composio's slug (`gmail`) and the catalogue's name |
| `account_id`, `alias`, `label` | Composio's connected-account id (`ca_…`), the alias given, the account as Composio named it when last read |
| `state`, `problem` | As above; what went wrong last, in words |
| `scope`, `project_ids` | `all` or `projects`, with a JSON array of project ids |
| `mode` | `read` or `all` |
| `link_expires_at`, `connected_at`, `revoked_at`, `created_at`, `updated_at` | When a pending sign-in stops being waited for; when it connected; when a removal revoked it |

`vitrine doctor`'s `composio` line ends with how many apps were connected when last read (`; 2 apps connected`), from the store; it asks Composio nothing.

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

Stage 1: the key, in `x-api-key`, to Composio's host of its region, when the owner tests or saves it. Stage 2: the same key with the apps' requests above, Vitrine's Composio user id, the toolkit and alias chosen; the sign-in itself happens in the owner's browser, between Composio and the app, and no credential passes through Vitrine. Nothing while the setting is off.

Later stages, which the Settings group says before a key is added: every call a session makes to a connected app, with its arguments and its result, passes through Composio's servers, and Composio keeps the connected apps' logins (refreshed there). Composio keeps execution logs with "request arguments and response data", by default for up to a year; Zero Data Retention, on paid plans, drops new payloads.

## Routes

The Connections routes, with `:provider` `composio` (src/shared/types.ts, Connections):

| Route | Does |
|---|---|
| `POST /api/connections/composio/test` | `{ token, region }` tests the key typed; an empty token tests the kept key and keeps what it found. 400 form, 409 off, 422 refused |
| `PUT /api/connections/composio` | Tests, then keeps the login: 201 with its view. An empty token keeps the kept key (a new region or user id). 400, 409 off, 422 |
| `DELETE /api/connections/composio/:host` | Forgets the login, whether the setting is on or off. 404 when none is kept for that host |

The apps' routes (src/server/composio-routes.ts; `src/shared/types.ts`, Composio apps), mounted by the Connections routes and behind the same checks. Each answers 409 while the setting is off and 422 while no key is kept, before any request; errors are `{ error }` in words, 502 when Composio failed.

| Route | Does |
|---|---|
| `GET /api/connections/composio/apps` | The list; `problem` when Composio could not be read |
| `GET /api/connections/composio/toolkits?q=` | The catalogue searched; the refused toolkits last, with why |
| `POST /api/connections/composio/apps` | `{ toolkit, name?, alias? }`: 201 `{ app, link }`; 422 for a refused toolkit |
| `GET /api/connections/composio/apps/:id` | The poll: the row brought up to date with its account |
| `POST /api/connections/composio/apps/:id/reconnect` | `{ app, link }`; 409 while a removal is unfinished |
| `DELETE /api/connections/composio/apps/:id` | Revoke, delete, forget: `{ ok, revoked }`; 502 leaves the row `removing` |
| `PUT /api/connections/composio/apps/:id/scope` | `{ scope: 'all' }` or `{ scope: 'projects', projectIds }` |
| `PUT /api/connections/composio/apps/:id/mode` | `{ mode: 'read' \| 'all' }` |

## Tests

`tests/composio-stub.ts` is a loopback fake of Composio's API, chosen with `VITRINE_COMPOSIO_API`: the key check, the catalogue (an invented one), sessions, links, connected accounts with `connect(toolkit)` to finish a sign-in as the app's provider would, refresh, revoke and delete; later stages add theirs to its route table. Its sign-in page has an Allow button, for a browser test whose fake runs in the e2e server. It records every request (method, path, query, whether the key came in `x-api-key`, the header names, the JSON body) and has `down` (503), `limit` (429 with `Retry-After`) and `fail` (one route by name answers a status) switches. `tests/composio.test.ts` covers the client and the login's routes, `tests/composio-apps.test.ts` the apps, `tests/connections.test.ts` the list, `tests/connections-cli.test.ts` the command and the doctor, `tests/e2e/composio.e2e.ts` Connect an app through the reserved tab, Mode and Remove against the e2e server's fake. No test reaches the real service.

## Not confirmed

| Point | Built as | To change |
|---|---|---|
| Which endpoint names a project key's project, and its fields | `GET /api/v3.1/auth/session/info`, read leniently (`project.name`, `org.name`); a 200 naming nothing still passes | `WHO_PATH` and `answeredAs` in client.ts |
| An organisation key's prefix | None refused by prefix | One line in `REFUSED_KEYS` |
| Composio's error shape | `error.message`, else `message`, `error`, `detail` | `serviceSays` in client.ts |
| The management session's fields | `{ user_id, manage_connections: { enable: true }, multi_account: { enable: true, max_accounts_per_toolkit: 10 } }`; its id from `session_id`, else `id` | `manageSessionBody` and `manageSession` in apps.ts |
| The link's answer | `redirect_url` and `connected_account_id`; without an id, the newest account of the user and toolkit that no row holds is taken | `linkOf` and `openLink` in apps.ts |
| The sign-in page's host | `composio.dev` and its subdomains, over https | `LINK_HOST` in apps.ts |
| A link's lifetime; a loopback `callback_url` | Not used: Vitrine polls for 2 minutes | `LINK_WAIT_MS` in apps.ts, `LINK_WAIT_MS` in lib/composio-apps.ts |
| Reconnect | `POST …/connected_accounts/{id}/refresh`, which may answer a `redirect_url`; else a new link and a new id | `APP_PATHS.refresh` and `reconnectApp` in apps.ts |
| Which field names the account | `label`, `account_label`, else `data.email`, `user_email`, `username`, `login`; nothing else of `data` is read | `accountLabel` in apps.ts |
| Connected accounts' list | `items`, paged with `next_cursor` and `cursor`, filtered with `user_ids` and `toolkit_slugs` | `serviceAccounts` in apps.ts |
| Toolkits' list | `items` of `{ slug, name, meta.description }`, searched with `search` | `searchToolkits` in apps.ts |
| The providers' own pages of connected apps | Google: myaccount.google.com/connections; Microsoft: account.live.com/consent/Manage | `providerPage` in lib/composio-apps.ts |
