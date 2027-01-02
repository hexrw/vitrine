# Add a page, or an action on one

## A page

1. **The route.** In `web/src/router.tsx`: a `createRoute` with `validateSearch` (parse what the address holds; never pass a bare string where a union is expected) and `lazyRouteComponent(chunk(() => import('@/routes/<name>-route')), '<Name>Route')`, then the route in the tree at the end of the file.
2. **The route component**, `web/src/routes/<name>-route.tsx`: a few lines that read the address and render the feature (`guide-route.tsx` is one).
3. **The feature**, `web/src/features/<name>/<name>-page.tsx`. It draws with the shared pieces; a list, a mark or a width of its own is a defect:

| Need | Use |
|---|---|
| The page's frame, its name, its actions | `PageFrame`, `PageTitle` (`components/page-frame.tsx`), and `useDocumentTitle` |
| A line of a list | `Line`, `lineClass` (`components/line.tsx`) |
| A state's mark | `StateShape` (`components/state-shape.tsx`) |
| A list beside what its line opens | `ListDetail` (`components/list-detail.tsx`) |
| A session in the Sessions list; as one line elsewhere | `CardFace` (`features/terminal/session-card.tsx`); `SessionLine` (`components/session-line.tsx`) |
| Rows grouped as in Settings | `Group`, `Row` (`features/settings/settings-group.tsx`) |
| An empty list; a page that is only a message | `EmptyLine`; `EmptyState` (`components/empty-state.tsx`) |
| Filters | `Chips` (`features/session/insights/parts.tsx`), `FilterMenu` (`components/filter-menu.tsx`) |
| A row's menu, a sheet on a phone | `useRowMenu` (`components/row-menu.tsx`) |
| Any control | `components/ui/`, stock shadcn, never edited |

   Colours, sizes and shadows are tokens in `web/src/styles/app.css`. What each piece is for: [web.md](../web.md#design-system).

4. **The logic**, `web/src/lib/<name>.ts` with `<name>.test.ts`: plain data in and out, no DOM types, no import from `components/` or `features/`. The tests are typechecked without JSX, so one that reaches a `.tsx` file fails CI with TS6142. The first load takes whole modules, so keep page-only logic out of a module the shell already imports.
5. **The words**, `web/src/lib/glossary-<name>.ts`, loaded with the page; the page's name goes into `glossary-shell.ts` when the column shows it, into `glossary.ts` when only the palette does. No label is typed into a component.
6. **The data**, `web/src/api/<name>.ts` through TanStack Query. The server's change events refresh it; nothing polls.
7. **Where people find it:**

| Place | File |
|---|---|
| The column | `SidebarItem` (`src/shared/types.ts`), `src/shared/sidebar-items.ts`, `SIDEBAR_OPTIONS` (`src/shared/settings-registry.ts`), `components/app-sidebar.tsx`, `features/settings/sidebar-editor.tsx` |
| The palette | `features/palette/command-palette.tsx`, with an `id` and the other words people type |
| A key to it | `lib/keymap.ts` (the key), `lib/shortcuts.ts` (its words), `routes/root.tsx` (what it does) |
| More, on a phone | `PAGE_PATH` in `lib/phone.ts` |
| Simple or Advanced mode | `lib/modes-shell.ts`: the route, the column's entry, the key's; `lib/modes.ts`: the palette's, a menu's. `modes.test.ts` fails for one without an answer |
| The guide, for people and for the helper and the master | A page in `guide/<area>/`, by the rules in `guide/README.md` |

8. **On a phone:** 390 px wide with nothing cut off, controls 44 px tall, menus as sheets, one scroll region ([web.md](../web.md#on-a-phone)).
9. **The first load** stays under 200 kB gzipped. The build prints it, with what the most used pages weigh: look after anything that touches `router.tsx`, `routes/root.tsx`, the column or a module they import; the heavy parts of a lazy page load through `web/src/lazy.ts`.
10. **A spec** in `tests/e2e/` for the journey: [browser-spec.md](browser-spec.md). A row in the routes' table of `docs/web.md`.

## An action

1. Put it where people look: the row's menu (`lib/<area>-menu.ts`), a visible button when it is a main action, the palette, and a key when it is frequent. One function runs it from all of them.
2. One name from the glossary, everywhere; the `?` overlay's label begins with it.
3. Destructive: last in the menu, and it asks first or offers Undo. Afterwards the focus lands on the next row.
4. An answer in `lib/modes.ts` (a key's in `modes-shell.ts`); the same on a phone.

The whole checklist: [web.md](../web.md#where-an-action-lives).

```sh
cd web && ../scripts/pinned-bun test src/lib/<name>.test.ts
cd web && ../scripts/pinned-bun test src/lib/modes.test.ts
cd web && ../scripts/pinned-bun test src/lib/menus.test.ts
cd web && ../scripts/pinned-bun test src/lib/shortcuts.test.ts
scripts/pinned-bun test tests/guide.test.ts
```

Examples: "Read marks and drafts follow the person; voice input; a Guide page" (a page in both modes, with its place in the column and on a phone); "A Calendar page, a date picker, durations in words and times that follow the settings" (a page with keys of its own, and an older address that redirects to it).
