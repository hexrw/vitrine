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
| `/usage` | Tokens and time | `features/usage/` |
| `/settings` | Settings | `features/settings/` |
| `/todo` | To do: open action items and questions of every session, and the closed view (`?view=closed`, `kind`, `group`) | `routes/todo-route.tsx`, `features/todo/` |
| `/skills/{-$id}` | Skills: every Claude Code skill the sessions load, one open beside the list (see [skills.md](skills.md)) | `routes/skills-route.tsx`, `features/skills/` |
| `/trash` | Trash | `features/trash/` |
| `/data` | The database browser | `features/database/` |
| `/storage` | Disk use | `features/storage/` |

Every route but the board is a `lazyRouteComponent`. The root route's loader prefetches the board and the settings, because the sidebar shows what waits on the owner on every page.

## Where code goes

| Folder | Holds |
|---|---|
| `routes/` | Thin route components: read params, render a feature |
| `features/<area>/` | The components of one area |
| `lib/` | Logic as plain data in, plain data out, each module with its `*.test.ts`. No DOM types here |
| `api/` | `client.ts` (fetch, `ApiError`), `queries.ts` (what the first load needs), `page-queries.ts` (what later pages need), mutations, `live.ts` (server-sent events), `hosted.ts` and `clone.ts` (hosted sessions, with the terminal token) |
| `components/` | Shared app components; `components/ui/` is stock shadcn |
| `hooks/` | Small React hooks (theme, dark mode, stored values, the clock) |

Data comes through TanStack Query. The server's event stream (`/api/events`) marks cached answers stale (`api/live.ts`, `lib/live.ts`), and a change event that names sessions refreshes only those; nothing polls.

Logic that can be tested goes into `lib/` as a pure module and gets a test there. Web tests are only `web/src/lib/*.test.ts`, run by `bun test` and typechecked by `tsconfig.node.json` without the DOM library; `tsconfig.app.json` checks the app and leaves the tests out. Both turn on `noUnusedLocals` and `noUnusedParameters`, so an unused import fails CI.

## Design system

- Components come from the shadcn CLI (`cd web && bunx shadcn@latest add <name>`, style `new-york`, see `components.json`) and stay as the CLI writes them, so `add --overwrite` never loses anything. Icons are lucide.
- The look lives in `web/src/styles/app.css`: the tokens shadcn reads (background, popover, border, radius, shadows), re-scoped per component through the `data-slot` attribute every registry component carries, plus Vitrine's own tokens (`--glass-*`, `--fill`, `--tint`, `--mark-*` for state marks, `--term-*` for the terminal).
- Content sits on solid surfaces; only what floats over it (the top bar, menus, popovers, dialogs, sheets, toasts, the lightbox bars) is glass.
- Colour has one meaning each: orange is "waiting on you" and nothing else, green is working, blue is the accent and links. A state also has a shape or a word, never colour alone.
- Text holds 4.5:1 against its background and state marks 3:1, in light and dark. Check with computed colours, not by eye.
- Light and dark follow the owner's setting through the `dark` class on `<html>`, set before first paint by a script in `web/index.html`. Reduced motion, reduced transparency and more contrast are handled at the end of `app.css`.
- No native form controls: selects, checkboxes, switches and the rest are the shadcn ones.
- The mark is `MARK` in `lib/app.ts`, a V cut through a rounded square. `Mark` (`components/brand.tsx`) draws it inline in the `--primary` tokens; `node scripts/render-icons.mjs` writes `public/favicon.svg` and the app icons from it. The other candidates are in `design/logo/`.
- The stock sidebar imports the sheet for the phone layout; a Vite plugin (`lazySidebarSheet` in `web/vite.config.ts`) swaps that one import for `components/lazy-sheet.tsx`, so the registry file stays stock and the sheet loads only on a phone.

## The glossary

One label per concept. `web/src/lib/glossary.ts` holds the labels of every page that loads with the board; `glossary-terminal.ts` holds the hosted sessions' labels, `glossary-todo.ts` those of action items and the To do page, `glossary-checks.ts` those of a session's Verified block and `glossary-skills.ts` those of the Skills page, each loaded only with the pages that use them. A new label goes into one of them and the page imports it; the same thing is never called two names. A module that loads with the board never imports `glossary-terminal.ts`, `glossary-todo.ts`, `glossary-checks.ts` or `glossary-skills.ts`.

## Lazy chunks and the first-load budget

The first load is the entry script plus every `modulepreload` in the built `web/dist/index.html`. Its gzipped size stays under 200 kB; `CLAUDE.md` has the command that measures it. Measure after any change that adds an import to the board, the shell or the sidebar.

What keeps it there:

- Routes load on demand (`lazyRouteComponent`), and links preload a session's page on hover or focus.
- Chunks loaded from inside other lazy pages are declared in `web/src/lazy.ts` (markdown, the diff viewer, the arrange view, the usage chart, the New session dialog, the heavy slot's panel). Their `import()` calls sit in the first-load graph so the bundler keeps the modules they share with the first load in it, instead of splitting the first load into many small chunks.
- Popovers (`components/lazy-popover.tsx`), the phone sheet, the toaster (`LateToaster` in `main.tsx`), the shortcut engine (`features/shortcuts/registry.ts`), the terminal labels, the sessions badge and the To do badge load after the first paint or when first wanted. The To do page's list query is in `api/queries.ts` (the route's loader prefetches it); its versions query and writes are in `api/todo.ts`, loaded with the page. The session page's Verified block (`features/session/verified-block.tsx`, its logic in `lib/verified.ts`) loads with that page and writes the owner's "Looks right" or "Not right" through `api/checks.ts`; the board carries only the card's check mark and the "Waiting for your check" filter, read from each card's `checks`.
- `api/page-queries.ts` and `api/item-mutations.ts` keep what later pages need out of `api/queries.ts`.
- `web/vite.config.ts` gives Radix's focus code a chunk of its own and maps `lowlight` to the common grammars only (`web/vendor/lowlight-common.js`).
- xterm and the terminal view are their own chunk; nothing of the terminal loads with the board.

## Keys around the terminal

Shortcuts go through one listener (`features/shortcuts/registry.ts`), with the key map in `lib/keymap.ts` and the help text in `lib/shortcuts.ts`. `allowShortcut` in `lib/keys.ts` lets a shortcut fire only when no dialog is open, nothing that takes text has focus, and Cmd, Ctrl and Alt are up.

xterm takes its keys through a hidden textarea, so while a terminal has focus the page's shortcuts are off and every key goes to Claude Code. The exceptions are in `attachCustomKeyEventHandler` in `features/terminal/terminal-view.tsx`:

- Ctrl+\ hands the keys back to the page, as `vitrine session attach` detaches: it focuses the session's row in the list when the list shows, else the terminal bar's first visible button.
- On a Mac, ⌘ keys stay with the browser. ⌘C copies a selection clean and ⌘⇧C as shown (Ctrl+C and Ctrl+Shift+C elsewhere, only while something is selected; otherwise they are ^C for Claude), and ⌘V or Ctrl+Shift+V pastes. ⌘⇧L copies Claude's last reply and ⌘⇧X opens the Copy panel (Ctrl+Shift+L and X elsewhere); the page answers the same keys when the terminal does not have the keys. See "Copying what Claude wrote" in [sessions.md](sessions.md).
- On the Sessions page `j`/`k` move, `w` jumps to the next session that needs the owner, `/` filters, `o` folds a group, `Enter` or `i` focus the terminal, `n` opens New session, `f` toggles full window, `y` copies the last reply and `c` opens the Copy panel.
- On the Skills page (`g k`) `j`/`k` move from the row in focus (else the skill open), `/` filters and `o` folds a group. Its reads (`api/skills.ts`) go stale after 15 s and refresh when the window gets focus, since skill folders change with no event to say so.

The terminal claims the session's size when it attaches and while it has focus, and leaving full window refits it to its box. xterm draws with WebGL and falls back to its DOM renderer; the e2e test turns WebGL off so the screen can be read as text. Both renderers carry the dim-contrast patch in `web/patches/`, and `xtermPatched` in `web/vite.config.ts` stops the build when it is missing.
