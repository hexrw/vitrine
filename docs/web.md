# The web app

`web/` is its own package (React 19, Vite, Tailwind 4, shadcn/ui, TanStack Router, Query, Table and Virtual), built to `web/dist`, which the server serves. Shared types come from `src/shared/types.ts` through the `@shared` alias. `cd web && bun run dev` serves it with hot reload and proxies `/api` and `/files` to a server on port 4748 (`VITRINE_PORT=4748 scripts/pinned-bun src/server/serve.ts`, with a demo store's `VITRINE_HOME` and `CLAUDE_CONFIG_DIR` from `bun run demo-seed`, see [testing.md](testing.md)). The proxy does not carry WebSockets, so terminals open only on a server that serves the built app.

## Routes

Defined in `web/src/router.tsx`; search params are parsed by `validateSearch` functions in `web/src/lib/search.ts`, `route-search.ts` and `data-search.ts`.

| Path | Page | Code |
|---|---|---|
| `/` | The board | `routes/board-route.tsx`, `features/board/` |
| `/s/$id` | One session | `routes/session-route.tsx`, `features/session/` |
| `/t/$ticket` | A ticket, by key | `routes/work-routes.tsx`, `features/ticket/` |
| `/w/$id` | A work item | `routes/work-routes.tsx`, `features/work/` |
| `/projects`, `/p/$id` | Projects, one project | `routes/work-routes.tsx`, `features/projects/` |
| `/sessions/{-$id}` | The hosted sessions and their terminals (`/terminals/...` redirects here) | `routes/terminals-route.tsx`, `features/terminal/` |
| `/days` | The day view | `features/days/` |
| `/search` | Search | `features/search/` |
| `/usage` | What sessions and subagents used: cost at list price, tokens, time, the most expensive, one session's part (`?session=`); working time and turns | `features/usage/` |
| `/settings` | Settings | `features/settings/` |
| `/inbox` | The Inbox: notifications newest first by day, its filters in the address (`show`, `kind`, `severity`); see [inbox.md](inbox.md) | `routes/inbox-route.tsx`, `features/inbox/` |
| `/todo` | To do: open action items and questions of every session, and the closed view (`?view=closed`, `kind`, `group`) | `routes/todo-route.tsx`, `features/todo/` |
| `/skills/{-$id}` | Skills: every Claude Code skill the sessions load, one open beside the list, or the skills trash (`/skills/trash`) there (see [skills.md](skills.md)) | `routes/skills-route.tsx`, `features/skills/` |
| `/skills/plugins/{-$plugin}` | Plugins: what the marketplaces Claude Code knows offer, one plugin open beside the list (see [skills.md](skills.md#plugins-and-marketplaces)) | `routes/plugins-route.tsx`, `features/skills/plugins-page.tsx` |
| `/trash` | Trash | `features/trash/` |
| `/data` | The database browser | `features/database/` |
| `/storage` | Disk use | `features/storage/` |

Every route but the board is a `lazyRouteComponent`. The root route's loader prefetches the board and the settings, because the sidebar shows what waits on the owner on every page. When that answer is slow (a cold server), the router shows the root route's pending page in `RootLayout`'s place; so the root route has its own pending page (`RootPending` in `routes/root.tsx`) that brings the sidebar's provider with it. The default (`PendingPage`) serves the routes below it, inside `RootLayout`, and would log "useSidebar must be used within a SidebarProvider" at the root: the page frame's sidebar button reads that provider. The error pages need no provider at all (see "Error surfaces"). `usage.e2e.ts` loads `/usage` with the board's answer and the page's chunk held back and expects no console error. Its `beforeLoad` sends a new tab opened at `/` (no search params) to the owner's start page (`startPage`, from this browser's copy or else the settings); going to the board from inside the app stays on it.

## Where code goes

| Folder | Holds |
|---|---|
| `routes/` | Thin route components: read params, render a feature |
| `features/<area>/` | The components of one area |
| `lib/` | Logic as plain data in, plain data out, each module with its `*.test.ts`. No DOM types here |
| `api/` | `client.ts` (fetch, `ApiError`), `queries.ts` (what the first load needs), `page-queries.ts` (what later pages need), mutations, `live.ts` (server-sent events), `hosted.ts` and `clone.ts` (hosted sessions, with the terminal token), `chat.ts` (the chat view: its conversation by cursor, its `live` event stream, its writes) |
| `components/` | Shared app components; `components/ui/` is stock shadcn |
| `hooks/` | Small React hooks (theme, dark mode, stored values, the clock) |

Data comes through TanStack Query. The server's event stream (`/api/events`) marks cached answers stale (`api/live.ts`, `lib/live.ts`), and a change event that names sessions refreshes only those; nothing polls. A busy session changes every second or two, so what is on screen is asked again by `refetchIn`: the large answers (the board, a session with its items and records, its activity and spend, the usage pages, To do) at most every 10 s after a change that names sessions, the small ones and everything after a change that names none (a status) at once, nothing while the page is hidden (what went stale is asked as it shows). Every GET's JSON answer carries an ETag over its content without its clock fields (`versioned` in `src/server/app.ts`; the calls and the now line, which read the clock, are left whole), and `api/client.ts` keeps the version and body it read in memory and sends `If-None-Match`, so an unchanged answer is a 304 with no body while `Cache-Control: no-store` keeps the browser's cache out of it. Measured on a page looking at a session written every 250 ms: 182 requests and 1.9 MB a minute before, 84 and 0.47 MB after.

Logic that can be tested goes into `lib/` as a pure module and gets a test there. Web tests are only `web/src/lib/*.test.ts`, run by `bun test` and typechecked by `tsconfig.node.json` without the DOM library; `tsconfig.app.json` checks the app and leaves the tests out. Both turn on `noUnusedLocals` and `noUnusedParameters`, so an unused import fails CI.

## Design system

- Components come from the shadcn CLI (`cd web && bunx shadcn@latest add <name>`, style `new-york`, see `components.json`) and stay as the CLI writes them, so `add --overwrite` never loses anything. Icons are lucide.
- The look lives in `web/src/styles/app.css`: the tokens shadcn reads (background, popover, border, radius, shadows), re-scoped per component through the `data-slot` attribute every registry component carries, plus Vitrine's own tokens (`--glass-*`, `--fill`, `--tint`, `--mark-*` for state marks, `--term-*` for the terminal).
- Content sits on solid surfaces; only what floats over it (the top bar, menus, popovers, dialogs, sheets, toasts, the lightbox bars) is glass.
- Colour has one meaning each: orange is "waiting on you" and nothing else, green is working, blue is the accent and links. A state also has a shape or a word, never colour alone. The one exception is the cache mark (`components/cache-mark.tsx`): a session whose cache runs out within ten minutes is waiting on you too, so it takes the orange, red in its last three, with the minutes left beside it; alive is the tint's blue, expired a dashed grey ring.
- Text holds 4.5:1 against its background and state marks 3:1, in light and dark. Check with computed colours, not by eye.
- Light and dark follow the owner's setting through the `dark` class on `<html>`, set before first paint by a script in `web/index.html`. Reduced motion, reduced transparency and more contrast are handled at the end of `app.css`; the owner's own appearance settings are the next section.
- No native form controls: selects, checkboxes, switches and the rest are the shadcn ones.
- The mark is `MARK` in `lib/app.ts`, a V cut through a rounded square. `Mark` (`components/brand.tsx`) draws it inline in the `--primary` tokens; `node scripts/render-icons.mjs` writes `public/favicon.svg` and the app icons from it. The other candidates are in `design/logo/`.
- The stock sidebar imports the sheet for the phone layout; a Vite plugin (`lazySidebarSheet` in `web/vite.config.ts`) swaps that one import for `components/lazy-sheet.tsx`, so the registry file stays stock and the sheet loads only on a phone.

## Where an action lives

Every action is offered where a person looks for it, not only behind a key:

- **The row's menu**: a right-click on the row (at the pointer), the menu key or Shift+F10 (under the row), a long press on a touch screen, and a visible "more" button on the row that shows on hover and focus and always on a touch screen. All of them open the same menu.
- **A visible button** when the action is a main one of the page (New session, Stop, Dismiss read).
- **The palette** (⌘K): its keys by their names, and the actions a page offers for what it shows (`features/palette/page-actions.ts`; the Sessions page offers the open session's menu there).
- **A key**, listed in the ? overlay.

One function runs the action from all of them, and it has one name, from a glossary, in the menu, on the button, in the overlay (`lib/shortcuts.ts`, its label starting with that name) and in the palette.

How it is built:

- What a row offers is plain data in `web/src/lib/` (`session-menu.ts`, `board-menu.ts`, `inbox-menu.ts`, `todo-menu.ts`, `skill-menu.ts`), as `MenuEntry` (`lib/row-menu.ts`): its group (open and view, what it waits on, state, organise, copy, other, and destructive last), the key it shares (`shortcut`, from `lib/keymap.ts`, shown at the right), why it cannot run now (`disabled`: shown, still reachable, and saying why), whether it is a switch (`checked`). An entry that makes no sense for the row's kind is left out; one that cannot run right now is disabled with its reason.
- `components/row-menu.tsx` draws it: one menu per list (`useRowMenu`). A right-click, the menu key, Shift+F10 or a long press opens the stock context menu (`components/ui/context-menu.tsx`) at the point asked for, through an invisible trigger that receives the contextmenu where the menu should open; the "more" button opens the stock dropdown menu under itself. Both draw the same entries the same way, and the focus goes back to the row when the menu closes unless an entry handed it on (a dialog, a field). `components/menu-triggers.ts` is how it is asked for, light enough for the board's first paint; the board's card menu (`features/board/card-menu.tsx`) loads when first opened. With several rows chosen, the menu on one of them acts on all of them and says how many.
- A row that leaves its list (Remove, Done, Bring back from the Archived view, Dismiss, Mark done, Drop, Reopen, Archive on the board) hands the focus to the next row, or the one before when it was the last (`focusAfter` in `lib/row-menu.ts`; the board's keys do the same for its cards).
- Words for menus that no page owns (Open in a new tab, Copy the id) are in `lib/glossary-menus.ts`; an action a page owns keeps its page's word (Done, Keep awake, Dismiss).
- `lib/menus.test.ts` fails when a key of a screen with row menus is in no row's menu and not listed there with where it lives instead, when a menu shows a key the key map lacks, or when the overlay or the palette calls an action by another name than its menu.

Keyboard reach and landmarks:

- The first stops of every page show only while they have the focus: Skip to content (`#main`, past the sidebar) and, on a page with a list, Skip to the list, which lands on the list's current row (`components/skip-links.tsx`; a page marks its list's box `data-page-list` and draws `SkipTarget` beside it: the Sessions list, the board's cards, the Inbox, To do, Skills).
- The main sidebar and each list are one Tab stop (`components/one-tab-stop.ts`, the steps in `lib/roving.ts`): Tab enters at the current row (the open session's, the page in view, else the first row, never a group's heading), walks that row's own controls (its handle, its "more" button, an open notification's buttons), and the next Tab leaves the list; ↑ ↓ Home End move between rows, → reaches the row's "more" button (a group's +) and ← comes back (or reaches the drag handle). A focus brought by a click, a page key (`j`, `k`) or a closing menu is left where it lands; keys that take text and a row being dragged keep their own keys. The board's cards keep their own arrows and `j`/`k`.
- Landmarks: the sidebar is a `navigation` named Vitrine, the page is the stock `main`, the Sessions list a `nav`, the open session's pane a region named by its title, the Inbox's days and To do's groups labelled sections. Focus shows a ring everywhere (`focus-visible`).
- `tests/e2e/keyboard-reach.e2e.ts` counts the Tab presses from a page just loaded to the first session row, the open session's terminal and the board's first card, and fails above its bounds; it checks the arrows and the "more" button in the list.

A new feature goes through this before it ships:

1. Where would a person look for it? On a row: its menu. A main action of the page: a visible button with words, or an icon with a tooltip that names it and its key.
2. One function, called from the menu, the button, the key and the palette; no second implementation.
3. One name from the glossary, used in all of them; the overlay's label starts with it.
4. A state shown says what can be done about it, there (a sleeping session offers Wake, an archived one Bring back, one that needs you Answer).
5. A destructive action asks first or offers Undo, and comes last in its menu, marked.
6. The focus lands somewhere sensible after it; Esc leaves every dialog and menu.
7. It works at 390 px, by a long press or the "more" button, and with a screen reader's basics (real menus and buttons with names).
8. `lib/menus.test.ts` and the row's menu test pass.

## Error surfaces

Every place where Vitrine says something failed says what failed in the owner's terms, what to do, offers the ways on and the details. One model and one family of components:

- `lib/errors.ts`: `describeError(thrown, context)` turns anything thrown (an Error, the API client's `ApiError`, a string, an unknown) into a kind (`offline`: the server did not answer; `stale`: a file of the app that an update replaced; `gone`: 404; `server`: 5xx; `refused`: another 4xx; `broken`: the page's own code), a title, a one-sentence hint and the details: the error, where (the address, the route and its parameters, the part), the request (method, path, status, the server's own words), the server's error id, when, the build (version and commit, from `vite.config.ts` through `web/src/build.ts`) and the browser, then the stack and React's component stack. `detailsText` is what Copy details copies. Tokens in addresses and messages and the usual API keys are cut out; home folders read from `~`. Words are in `lib/glossary-errors.ts`; the few that load with the board (the plain fallback, the board's own failure, the helper's part name) are in `glossary.ts`.
- `features/errors/`: `error-host.tsx` is what loads with the board (about 1 kB): the error boundary (`Boundary`), the root route's and the routes' error pages (`RootError`, `RouteError`), "not found" (`NotFoundPage`), the boundary around the whole app outside the router (`AppBoundary`, in `main.tsx`), `PartBoundary`, `InlineErrorHost`, and `ErrorHosts` (in `RootLayout`). They draw from the surfaces' own chunk (`surfaces.tsx`), which `ErrorHosts` fetches 1.5 s after the app mounts, so a failure after a deploy replaced every file still finds it in memory; if even that chunk cannot load, a plain page (or a plain line in a part) with Reload stands in. The error pages need no provider: a broken sidebar or router still shows them.
- The full page (`ErrorPage` in `error-page.tsx`): the app's mark and name, the title (announced first, `role="alert"`), the hint, Try again (re-reads the page's data and runs the route again, no reload), Reload, Go to the board, Back when there is history, and the details open. It sets the window's title. A route's error page keeps the sidebar beside it; the root's and the app's stand alone as the page's `main`.
- A part (`PartBoundary`, an `ErrorBox` in its own space): the terminal, the chat, the Activity panel (beside a terminal and on a session's page) and the helper. Title, one line, Try again (Reload for a part an update replaced), Details closed. The rest of the page keeps working; a new `resetKey` (another session) draws it afresh.
- A read that failed in a page or a panel: `InlineError` (`InlineErrorHost` from a module that loads with the board), in the place of what could not be read, with Try again. A page's own read (a session, a ticket, a work item, a project): `PageError` in its frame, which turns a 404 into `GoneCard`: what was not found and where to go (`GoneWays`: Search, the list of its kind, the board, Back).
- A failed action: `toastFailure(what, error, { retry })` (`toast-failure.ts`): the action's own words as the title, why in the description, Try again when running it again can help (the server away or failing; Reload after an update) and Details, which opens the details in a dialog.
- The server away (`away-note.tsx`): nothing for the first 1.5 s (a deploy restarts the server in seconds), then a calm floating note while the event stream retries, the way to start the server after 30 s, "Back in touch" for a moment once it answers. If it came back with a newer build (its `index.html` names another entry script), the note stays with Reload. Nothing on the page is replaced, so what was typed stays.
- A file of the app that is gone after an update: a route's chunk waits for the server when it is away (`chunk()` in `error-host.tsx` around every `lazyRouteComponent`), then the router reloads once; the error page and a part's box reload by themselves once more when nothing typed is at stake (`reloadOnce` in `view.ts`: no box with text in it, at most once a minute), and otherwise say "was updated" with Reload.
- The server's side: an unexpected failure answers 500 `{ error: 'internal error', id }` and logs `vitrine: error <id> on <method> <path>` with the stack (`src/server/errors.ts`; `ErrorResponse` in `src/shared/types.ts`). No stack, message or query leaves the server.

A new page gets the route's error page by itself. A new part that loads on its own or can throw on its own goes in a `PartBoundary` with its name from `ERRORS.parts`. A new read shows its failure with `InlineError` (or `PageError` for the page's own), a new action's failure with `toastFailure`, never a bare `error.message`. `errors.e2e.ts` covers the surfaces; `lib/errors.test.ts` the model.

## Appearance settings

The owner's settings (Settings; every one is described in `src/shared/settings-registry.ts`) reach the look only through attributes on `<html>` and the tokens in `app.css`, never through a component of their own:

| Setting | On `<html>` | What `app.css` (and `terminal.css`) change |
|---|---|---|
| `theme` | class `dark` | every colour token |
| `accent` | `data-accent` | `--primary`, `--ring`, `--tint`, `--tint-ink`, `--link`, `--accent-wash`, `--accent-selection` |
| `glass` | `data-glass` | `--glass`, `--glass-thick`, `--glass-sheet`, `--glass-blur*` |
| `uiDensity` | `data-density` | Tailwind's `--spacing` (4 px, 3.5 px when compact); icons keep 4 px |
| `textSize` | `data-text-size` | the root font size, a share of the browser's own |
| `chatWidth` | `data-chat-width` | `--chat-width`, the chat's column: 46rem, 64rem (default), 84rem or the pane's width |
| `reduceMotion` | `data-motion` | the reduced-motion rules, on or off whatever the system says |
| `terminalTheme` | `data-term-theme` | the `--term-*` colours |

`hooks/use-appearance.ts` sets them from the settings query (so a change in any tab reaches every tab through the change event) and keeps a copy in `localStorage` (`vitrine.appearance`, `lib/appearance.ts`), which the script in `web/index.html` applies before first paint; the theme keeps its own copy (`vitrine.theme`). The terminal's font, size, line height, cursor and scrollback are xterm options, not tokens: `lib/terminal-settings.ts` makes them from the settings and `features/terminal/terminal-look.ts` applies a change to open terminals. A setting's value is never put into a style: the attributes hold words from the registry's lists, and the only free text, a custom terminal font name, is checked against the registry's pattern before xterm sees it.

A new component follows them with nothing extra when it:

- takes its colour of action from the tokens (`bg-primary`, `text-link`, `ring`, `bg-tint text-tint-ink` for a chosen row), never a literal blue;
- sizes paddings, gaps and fixed heights with Tailwind's spacing utilities (`p-4`, `h-8`, `gap-2`), which multiply `--spacing`, so compact tightens them; a px value (`h-[44px]`) stays as it is in both;
- sets text in rem (`text-sm`, `text-[0.9375rem]`), never px, so Text size reaches it (`lib/appearance.test.ts` fails on a `text-[Npx]`);
- when it computes sizes in JavaScript, gives them in rem (`rem()` in `lib/app.ts`) or multiplies px by `useRootScale()` (`hooks/use-root-scale.ts`), as the board's cards and the Sessions list's width do.

The Settings page draws its rows from the registry. The settings it places by hand (`PLACED` in `features/settings/settings-page.tsx`, for their swatches, previews or custom controls) come first in each group; a setting added to the registry later follows them in its group with the control its type calls for (a list shows its value until it gets a control of its own), found by the search and with its way back to the default. Likewise the groups it lays out itself (`LAID_OUT`, with its own sections: the heavy slot and the providers) come first, and any other group of the registry (the helper's, one added later) follows them with every one of its settings drawn by type, so a new group shows without a change to the page. The search shows every group it finds whole (a group is found by its name, its description, any of its settings or the words of its own rows), tints the rows it found (`data-match`) and marks their words (`markWords`), and leaves the other groups out. Its group index (`features/settings/group-index.tsx`) lists the same groups from the same list (`pageGroups` in `lib/settings-page.ts`): beside the settings from 1280 px, a chooser at the top below that, first in the tab order. It follows the scroll (`currentGroup`), a jump gives the group's heading the focus, `]` and `[` step through the groups, and the palette offers each. The sidebar keeps Settings at its foot with the helper and the shortcuts, always in view however long its lists grow, outside the owner's order and hidden pages (`SIDEBAR_KEPT` in `src/shared/sidebar-items.ts`, `sidebarLayout` in `lib/sidebar.ts`); the Settings page's sidebar editor lists the other pages.

## The glossary

One label per concept. `web/src/lib/glossary.ts` holds the labels of every page that loads with the board; `glossary-terminal.ts` holds the hosted sessions' labels (`LIFECYCLE`: the four states Running, Sleeping, Archived and Removed, why a session sleeps or was archived, waking, Keep awake, Done), `glossary-todo.ts` those of action items and the To do page, `glossary-checks.ts` those of a session's Verified block, `glossary-skills.ts` those of the Skills page, `glossary-activity.ts` those of the Activity panel, its State section, its self-compaction entries (`COMPACT`) and the state marks on the Sessions page's rows and `glossary-settings.ts` the Settings page's own words, `glossary-helper.ts` the helper's panel, `glossary-inbox.ts` the Inbox's page, strip and toasts, `glossary-chat.ts` the chat view, its prompt box and its cards (`CHAT`, `BOX`, `CARD`; a code block's words that are not the chat's own, Code and Copy, are `CODE` in `glossary.ts`, since Markdown shows code on every page), `glossary-usage.ts` the Usage page, the heavy-use notice and the usage line of the Activity panel, `glossary-menus.ts` the rows' menus' own words (see "Where an action lives"), `glossary-errors.ts` the error surfaces' (see "Error surfaces"), each loaded only with the pages that use them. The Inbox's name and the mark on a session's card are in `glossary.ts`, since they show with the board, as is the heavy-use mark (`HEAVY`). A setting's name, description and choices are the registry's (`src/shared/settings-registry.ts`), so the page, the command and the API call it the same thing. The now line's words and "Using a browser" show on the board, so they are in `glossary.ts` (`DOING`). A new label goes into one of them and the page imports it; the same thing is never called two names. A module that loads with the board never imports `glossary-terminal.ts`, `glossary-todo.ts`, `glossary-checks.ts`, `glossary-skills.ts`, `glossary-settings.ts` or the settings registry (the sidebar takes only `src/shared/sidebar-items.ts`).

## One title

A session has one title everywhere: the Sessions list's rule, in `src/shared/session-title.ts` for the server and the web app alike. The title given to it where Vitrine runs it (Rename, New session's title) comes first, then Claude Code's own title, then its folder. A record's title that is only its folder's name (what a session started without one gets) is no title, and a title brought over from herdr that Claude's carries on gives way to Claude's.

- The server sends `givenTitle` beside Claude's `name` wherever it sends a session to be named: the board's sessions and the session page (`listSessions`, `getSession`), To do, Usage, the Days view; it names sessions itself by the same rule in the Inbox ("about" and the sender), its own notifications (`inbox-events.ts`), the search and the helper's results. `src/core/given-titles.ts` finds the given titles, by Claude session id.
- The web app names a session through `lib/names.ts` (`sessionName`, `displayTitle`, `titleText`: the board, the sidebar, the palette, the session page, To do, Usage, toasts and dialogs) or, on the Sessions page, `hostedTitle` (`lib/hosted.ts`); both read the shared rule. The board's search finds a session by either title.
- Tested by `tests/given-titles.test.ts` (each place the server names one), `web/src/lib/names.test.ts` (the list and the board agree) and `tests/e2e/one-title.e2e.ts` (the pages draw it).

## Lazy chunks and the first-load budget

The first load is the entry script plus every `modulepreload` in the built `web/dist/index.html`. Its gzipped size stays under 200 kB; `CLAUDE.md` has the command that measures it. Measure after any change that adds an import to the board, the shell or the sidebar.

What keeps it there:

- Routes load on demand (`lazyRouteComponent`), and links preload a session's page on hover or focus.
- Chunks loaded from inside other lazy pages are declared in `web/src/lazy.ts` (markdown, the diff viewer, the arrange view, the usage chart, the New session dialog, the heavy slot's panel, the Activity panel with its State section and its self-compaction entries, `lib/self-compact.ts`, see [compaction.md](compaction.md), the chat view, `features/chat/chat-view.tsx`, see [chat.md](chat.md)). The Sessions page carries only the Chat | Terminal switch (`features/chat/pane-switch.tsx`); To do and the Activity panel carry the card for a held request (`features/chat/held-request.tsx`, `request-card.tsx`). The helper's panel (`features/helper/helper-panel.tsx`) loads the first time ⌘J, the sidebar's Ask the helper or the palette opens it; the board carries only its button, its key and `features/helper/helper-store.ts`. A page the panel opens leaves the focus in it (`data-keeps-focus`, honoured by the root's focus after a navigation). The state marks on the Sessions page's rows and bar come with that page and read the marks the now poller already fetches (`marks` on `GET /api/calls/now`), so they add nothing to the board. The board carries only what the now line and the browser mark need: `api/now.ts`, `lib/now.ts` and `components/browser-badge.tsx`. Their `import()` calls sit in the first-load graph so the bundler keeps the modules they share with the first load in it, instead of splitting the first load into many small chunks.
- Popovers (`components/lazy-popover.tsx`), the phone sheet, the toaster (`LateToaster` in `main.tsx`), the shortcut engine (`features/shortcuts/registry.ts`), the terminal labels, the sessions badge, the To do badge and the Inbox badge load after the first paint or when first wanted. The Inbox's count and its new warnings come with the board's answer (`BoardResponse.inbox`); the board carries only the bell on a card (`features/inbox/inbox-mark.tsx`) and `features/inbox/inbox-host.tsx`, which loads the toasts' code when a new warning is there. The Inbox's list query is in `api/queries.ts` for the route's loader; its marks are in `api/inbox.ts`, loaded with the page and the strip. The To do page's list query is in `api/queries.ts` (the route's loader prefetches it); its versions query and writes are in `api/todo.ts`, loaded with the page. Answering questions (`features/answers/`: `answer-box.tsx`, the box; `waiting-answers.tsx`, answers on their way and the rows' mark; `dialog-box.tsx`, Claude Code's own dialog; logic in `lib/answers.ts`, labels in `glossary-todo.ts` `ANSWER`, calls in `api/answers.ts`) loads with To do, the session page and the Sessions page; a session's answers and its dialog are cached under its `session` key, so the change events that name it refresh them. The board's cards carry only the count of answers waiting (`ANSWERS_WAITING` in `glossary.ts`) and, on a card that asks, its Answer button (`features/board/card-menu-host.tsx`); the box it opens, `features/board/card-answer.tsx`, loads the first time. The session page's Verified block (`features/session/verified-block.tsx`, its logic in `lib/verified.ts`) loads with that page and writes the owner's "Looks right" or "Not right" through `api/checks.ts`; the board carries only the card's check mark and the "Waiting for your check" filter, read from each card's `checks`.
- `api/page-queries.ts` and `api/item-mutations.ts` keep what later pages need out of `api/queries.ts`.
- A module the board loads does not import `lib/usage.ts`: it re-exports `lib/route-search.ts`, and pulling that in from a card split the first load into forty chunks (11 kB more). Shared formatters such as `tokens()` live in `lib/format.ts`.
- Tooltips load just after the first paint. `web/vite.config.ts` points every import of the stock `components/ui/tooltip.tsx` at `components/lazy-tooltip.tsx`, which renders each trigger as itself (with the stock trigger's attributes) until the stock tooltip has loaded, then the stock one; a trigger with focus at that moment keeps its element until it loses focus. Each tooltip gets its own stock provider, and `lazy-tooltip.tsx` keeps what Radix's provider shared between its tooltips: after one has opened, the next opens at once until the skip delay runs out.
- `web/vite.config.ts` puts everything the entry imports statically into one chunk (the `$initial` group), so the first load is two files however later pages share code with it, and maps `lowlight` to the common grammars only (`web/vendor/lowlight-common.js`). CI's `web` job measures the first load after the build and fails above 200 kB.
- xterm and the terminal view are their own chunk; nothing of the terminal loads with the board.
- Code colours run in a worker (`components/code-colours.worker.ts`, 62 kB gzipped: shiki's core and its JavaScript regex engine), started the first time a code block comes on screen, with each grammar a chunk of its own (0.1 to 17 kB, loaded in the worker when a block in it is first seen). `worker.format` is `es` in `web/vite.config.ts` so the worker can load them. The page carries only `components/code-block.tsx`, `components/code-colours.ts` and `lib/code.ts`, inside the Markdown and chat chunks. See "Code" in [chat.md](chat.md).
- Something that opens on a key or a click (the ? overlay, `features/shortcuts/shortcuts-host.tsx`) imports its chunk by hand and draws it once loaded, rather than through `lazy()` and `<Suspense>`: React holds a Suspense boundary's content back until 300 ms after its fallback showed, so the ? overlay came 300 ms after its code had arrived (now about 35 ms after the key, then its 420 ms rise). A route or a part that shows with a page is unaffected.

## Keys around the terminal

Shortcuts go through one listener (`features/shortcuts/registry.ts`), with the key map in `lib/keymap.ts` and the help text in `lib/shortcuts.ts`. `allowShortcut` in `lib/keys.ts` lets a shortcut fire only when no dialog is open, nothing that takes text has focus, and Cmd, Ctrl and Alt are up.

xterm takes its keys through a hidden textarea, so while a terminal has focus the page's shortcuts are off and every key goes to Claude Code. The exceptions are in `attachCustomKeyEventHandler` in `features/terminal/terminal-view.tsx`:

- Ctrl+\ hands the keys back to the page, as `vitrine session attach` detaches: it focuses the session's row in the list when the list shows, else the terminal bar's first visible button.
- On a Mac, ⌘ keys stay with the browser, but for ⌘←, ⌘→ and ⌘⌫ (below). ⌘C copies a selection clean and ⌘⇧C as shown (Ctrl+C and Ctrl+Shift+C elsewhere, only while something is selected; otherwise they are ^C for Claude), and ⌘V or Ctrl+Shift+V pastes. ⌘⇧L copies Claude's last reply and ⌘⇧X opens the Copy panel (Ctrl+Shift+L and X elsewhere); the page answers the same keys when the terminal does not have the keys. See "Copying what Claude wrote" in [sessions.md](sessions.md).
- On the Sessions page `j`/`k` move (a sleeping session the choice rests on for 1.5 s wakes; `Enter` wakes it at once), `w` jumps to the next session that needs the owner, `/` filters, `o` folds a group, `Enter` or `i` focus the terminal, `n` opens New session, `f` toggles full window, `y` copies the last reply, `c` opens the Copy panel, `a` shows or hides the Activity panel, `t` switches the session between Chat and Terminal (the same session; `Enter` or `i` then focus the chat's box or the terminal), `x` chooses the open session for Done on several (Cmd or Ctrl click and Shift click choose rows) and `e` is Done (the dialog, then archive).
- On the Inbox (`g n`) `j`/`k` move, `Enter` opens a row, `o` goes to what it is about, `r` reads or unreads, `e` dismisses, `c` dismisses every read one, `m` mutes the kind and `u` shows only unread ([inbox.md](inbox.md#the-page)).
- On the Settings page (`g s`) `]` and `[` jump to the next and previous group of settings, whose heading takes the focus.
- On the Skills page (`g k`) and its Plugins view `j`/`k` move from the row in focus (else the skill or plugin open), `/` filters and `o` folds a group. Its reads (`api/skills.ts`) go stale after 15 s and refresh when the window gets focus, since skill folders change with no event to say so. After a change it reads the list first and leaves out the pages of skills that moved or went, which would answer 404.

### What each key sends

Claude Code turns on the kitty keyboard protocol and modifyOtherKeys only in terminals it knows have them. xterm.js has neither and does not answer the protocol's query, so here Claude Code reads the legacy bytes a terminal sends and offers the keys that work with them: a queued message says "ctrl+x ctrl+s to send now" rather than "ctrl+enter". The bytes go to the program unchanged (the bridge and the daemon only relay them), and Claude Code's raw mode turns flow control off, so Ctrl+S and Ctrl+Q reach it. `terminalKey` in `lib/terminal-keys.ts` changes what xterm.js would get wrong; the key test in `tests/e2e/terminal.e2e.ts` checks the bytes a program in the terminal receives for each key, through the fake `claude`'s `keys` mode.

- As xterm.js sends them, which Claude Code reads: Ctrl+A to Ctrl+Y (0x01 to 0x19; Ctrl+S stashes the prompt, Ctrl+X Ctrl+S sends queued messages now), Esc and double Esc, Tab, Shift+Tab, Enter, Ctrl+J and Option+Enter (a new line), Ctrl+[ (Esc), Ctrl+Shift+- (undo), the arrows, Home, End, Page Up, Page Down and Delete alone or with Shift, Option or Ctrl, Option+Delete (deletes a word), Ctrl+V (Claude Code reads an image from the clipboard of the machine it runs on).
- Sent in xterm's place: Shift+Enter as CSI 13;2u (a new line; xterm.js sends Enter, which submits), Ctrl+Enter as CSI 13;5u (sends queued messages now; xterm.js sends Enter, which queues), Ctrl+- as 0x1F (undo; xterm.js sends nothing), Ctrl+Shift+letter as CSI u (xterm.js sends nothing), and on a Mac ⌘←, ⌘→ and ⌘⌫ as Ctrl+A, Ctrl+E and Ctrl+U (line start, line end, delete back to the line's start), as Mac terminals send them.
- Held back: Ctrl+Z, with a note. Claude Code would put the terminal back in its normal mode, say it is suspended and stop itself, but its process group has no shell to stop it or bring it back, so it would wait for good in a terminal where keys echo and Ctrl+S stops the output. A session already stuck that way comes back with `kill -CONT <pid>`, or Stop then Resume.

What a browser on a Mac cannot pass on:

- Option with a letter types the character the keyboard layout gives (π, ∫), as Option does by default: Claude Code's Alt+B, F, D, Y, P and O need Option as Meta, which the terminal leaves off because many layouts type @, [ or ] with Option. Option+T works without it. Other ways: Option+← and Option+→ move by words, Option+Delete deletes one, `/model` and `/fast` do what Alt+P and Alt+O do.
- ⌘ keys other than ⌘←, ⌘→, ⌘⌫ and the copy and paste keys stay with the browser and the page (⌘K opens the palette, ⌘J the helper, ⌘W closes the tab). Ctrl+J in a terminal stays there: it is a new line for Claude Code. Claude Code's ⌘K is Ctrl+L here; it reads ⌘ only from terminals that report extended keys anyway.
- Ctrl+← → ↑ ↓ belong to macOS (Spaces and Mission Control) unless turned off in its keyboard settings. Option+↑ and Option+↓ do what Ctrl+↑ and Ctrl+↓ do in Claude Code. Ctrl+Space switches the input source by default.
- ⌘V with an image pastes nothing: the browser hands the terminal text only. Ctrl+V works when the browser runs on the machine of the session daemon, since Claude Code reads that machine's clipboard.
- In browsers on Linux and Windows, Ctrl+W, Ctrl+T, Ctrl+N and Ctrl+Tab stay with the browser. Alt+Backspace deletes a word instead of Ctrl+W.

### The mouse

Claude Code's fullscreen view asks the terminal for the mouse (modes 1000, 1002, 1003 and 1006), so xterm hands it every click, drag and wheel turn: a plain drag selects inside Claude Code, which copies it on release with its own clipboard tool on the machine it runs on, and the terminal selects nothing, so ⌘C has nothing to copy. A modifier keeps a drag for the terminal, as native terminals do: Shift, and on a Mac also Option. xterm on a Mac takes only Option (`macOptionClickForcesSelection`), so `terminal-view.tsx` passes a Shift press on as one with Option too. Double- and triple-click with the modifier select a word or a line, and ⌘C and ⌘⇧C copy the selection as usual. An Option-click does not type arrow keys (`altClickMovesCursor` is off: Claude Code reads Up as going back in its history). The first plain drag the program takes shows a note naming the key, once per browser (`vitrine.terminal.dragHint`), and the key help says it too.

Whether Claude Code takes the mouse is its own choice: `/tui` with no argument names the renderer in use and why. The fullscreen view comes from the `tui` setting (`/tui fullscreen`, or accepting its offer at startup), `CLAUDE_CODE_NO_FLICKER=1`, or its default for new installs; `CLAUDE_CODE_DISABLE_MOUSE=1` keeps the view without taking the mouse, and `/tui default` goes back to the classic renderer, where a plain drag selects in the terminal.

The terminal claims the session's size when it attaches and while it has focus, and leaving full window refits it to its box. xterm draws with WebGL and falls back to its DOM renderer; the e2e test turns WebGL off so the screen can be read as text. Both renderers carry the dim-contrast patch in `web/patches/`, and `xtermPatched` in `web/vite.config.ts` stops the build when it is missing.
