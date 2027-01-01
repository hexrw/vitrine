# Add a setting

A setting is one entry in a registry. The store, the API, `vitrine settings`, the Settings page and its search all read it there; none of them needs code for a new one.

1. **The type:** an optional field in `AppSettings` (`src/shared/types.ts`), with its default in the comment.
2. **The entry** in `DEFINITIONS` (`src/shared/settings-registry.ts`):
   - `group`, and in a long group the `section` it stands under;
   - `label` and a one-line `description` of what it changes: the page, its search and the helper show these words;
   - `type` (`boolean`, `choice`, `number`, `list`, `text`), `default` and what it takes; a `boolean` whose two sides have names of their own says them in `names`, and the page offers the two;
   - `of`: `person` (looks and reading, the same on every linked computer) or `computer` (what Vitrine does, keeps, spends or asks here). In doubt, `computer`;
   - `helper: 'never'` when neither the helper nor a session may change it; `session: 'never'` when only a session may not. Mark whatever holds a session back, spends usage or hides something from the owner.
3. **A paired device:** the key goes into `MAC_ONLY_SETTINGS` or, with the reason, into `DEVICE_MAY_GROUPS` (both in `src/server/mac-only.ts`). `tests/gate.test.ts` fails until it is in one of them. In doubt, Mac-only.
4. **A session:** a setting it may change is named in `SESSION_MAY` (`tests/settings-owner.test.ts`), which is there to make you decide.
5. **Read it** with `getSettings(db)` where it is used, not once at start: a change applies at once. The running session daemon knows only the settings of its own build ([daemon.md](daemon.md)).
6. **The page** draws a row for it by itself. A control of its own goes into `features/settings/`, wired in `settings-page.tsx`. A new group also needs an entry in `SETTING_GROUPS`, its place in `web/src/lib/settings-page.ts` and an answer in `SETTINGS_GROUPS` of `web/src/lib/modes.ts`.
7. **The guide:** its line in `guide/settings/<group>.md`, the label in bold as the registry has it, the key in backticks (`tests/guide.test.ts`).

An environment variable is for a machine or a test, not for the owner's choice; those are listed in the README's "Settings".

```sh
scripts/pinned-bun test tests/settings-owner.test.ts
scripts/pinned-bun test tests/settings.test.ts       # runs the command and a server
cd web && ../scripts/pinned-bun test src/lib/settings-page.test.ts
scripts/pinned-bun test tests/guide.test.ts
```

Example: "Say what this computer is and whether its person is at it" adds `thisComputer`: a choice in Sessions, Mac-only, `helper: 'never'`, with a line of its own under the row that says what was detected.
