# Add an API route

Every request meets the gate (`src/server/gate.ts`), which says who is asking. A route never reads the peer's address or proxy headers itself. What you decide is who may use the new route, and `tests/gate.test.ts` fails, naming the question, until you have.

1. **Pick the app it belongs to.**
   - The board's: `src/server/app.ts`, or an `<area>-routes.ts` beside it that `app.ts` calls (`machine-routes.ts` is the smallest to copy).
   - The bridge, for what starts, types into or changes sessions and needs the terminal token: `src/server/terminals.ts` and the files it calls. The page calls these through `bridgeApi` (`web/src/api/hosted-api.ts`).
2. **Write the shape** of the request and the answer in `src/shared/types.ts`, with the endpoint in its comment. That file only grows: a field an older server or daemon may not send is optional, and none is renamed or removed.
3. **Keep the handler thin:** check the input, call `src/core/`, answer. A GET changes nothing. A command it waits for goes through `runCommand` (`src/core/run.ts`).
4. **Tell the open pages** after a write: `hub.notify(sessionIds)`, handed to the route as `notify`. The pages ask again; nothing polls.
5. **Answer for each caller:**

| Caller | A read (GET) | A write |
|---|---|---|
| A paired device (a phone, a laptop) | A row in `DEVICE_MAY` or `MAC_ONLY` (`src/server/mac-only.ts`), unless an area there covers it already | The same, and its name in `DEVICE_WRITES` (`tests/gate-routes.ts`) when an area lets it in |
| A linked computer | A row in `RELAY_MAY` (`src/server/computer-may.ts`): the level, or `never` | The same |
| A Claude Code session on this computer | Its path in `SESSION_READS` (`tests/gate-routes.ts`). For a secret, or what the owner typed or asked: `SESSION_NEVER_READS` and an `owner` row in `src/server/owner-table.ts` | A row in `src/server/owner-table.ts`: `owner`, `session` or `secret` |
| A caller from outside, or another account here | Nothing to add: it reads as other plain reads do | Nothing to add: refused without the board access token |

   In doubt: Mac-only, `never`, the owner's. A refusal is a sentence that says where the owner does it; reuse one of the `NO_SESSION_…` texts when it fits.

6. **What the tests cannot see** and you guard by hand: a WebSocket, a second Hono app (call `ownerOnlyRoutes` or `guardRoutes` on it), a branch in `serve.ts` before the apps.
7. **Test it** in `tests/<area>.test.ts` against the app on a temporary store, the refusals included.
8. **Write it down** in the feature's page of `docs/`. What each verdict means: [architecture.md](../architecture.md#how-a-request-is-checked).

```sh
scripts/pinned-bun test tests/<area>.test.ts
scripts/pinned-bun test tests/gate.test.ts           # starts real servers: one heavy run, alone
```

Example: "Say what this computer is and whether its person is at it" adds `GET /api/machine`: `machine-routes.ts`, one call in `app.ts`, one row in `mac-only.ts`, one line in `tests/gate-routes.ts`. Linked computers came later, and with them its row in `computer-may.ts`.
