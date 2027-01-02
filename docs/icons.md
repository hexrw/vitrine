# Icons

Each session has an icon and a colour, so you find it at once. How to, step by step, and what to do when it does not work: [Rename a session and change its icon](../guide/sessions/name-and-icon.md).

## How it works

Every session and every project has a mark: a chosen icon on a tile of its colour, or, until one is chosen, a default (its first letter in a thin ring, quieter, so a chosen one stands out). A session picks its own early; the owner can change a session's or a project's from any page, and the owner's choice is never overwritten.

## What an icon is

- A name `set:name` from one of the Iconify sets Vitrine offers (`ICON_SETS`, `src/shared/icon-sets.ts`), such as `lucide:bug`, and a colour of the palette by its name (`ICON_COLORS`, `src/shared/icons.ts`). `iconName` is the one check of a name: Iconify's form (lowercase letters, digits, single hyphens on both sides of the colon) from an offered set, at most 80 characters.
- Stored as JSON in the `icon` column of `sessions` (keyed by the Claude session id) and of `projects`: the session's own pick and the owner's apart (`src/core/icon-store.ts`), so "Let the session choose" brings the session's pick back. The server sends `icon: { name, color, by }` on a session (`Session`, `HostedSession`) and a project (`ProjectRef`, so every project the server sends) only when one was chosen.
- The default: the label's first letter or digit, on `defaultColor(seed)`: a stable hash of the session's Claude session id, or of the project's name, over the palette (`src/shared/icons.ts`).
- A terminal that moves on to another Claude session (`/clear`, a resume reported by the SessionStart hook) carries its icon to the new one when that has none (`carryIcon`).

## The palette

Thirteen colours: red, pink, magenta, violet, indigo, blue, cyan, teal, green, olive, gold, brown, slate. No orange, which means "waiting on you" and nothing else. Their values are tokens in `web/src/styles/app.css` (`--icon-<name>`, light and dark, and `--icon-tile`, how much of the colour the tile takes). `web/src/lib/icons.test.ts` reads them and holds each at 3:1, the icon on its tile and the default's letter on the row, over the card, the page, a hovered and an open row, each row shade and its hover, and a chosen row with each accent, in light and dark; `web/src/lib/session-tint.test.ts` does the same for the Sessions list's cards, which stand on the colour itself.

## Where the drawings come from

The server fetches a set once, on first need (a row showing one of its icons, a search, `vitrine icon`), from an npm CDN: `https://esm.sh/@iconify-json/<set>@1/icons.json?raw` (`$VITRINE_ICON_CDN` points elsewhere; the tests' and the e2e server's fake CDN is `tests/fake-icon-cdn.ts`). That file is the set's npm package (`@iconify-json/<set>`), versioned: esm.sh answers the `@1` range with a redirect to the exact version, whose file never changes (`Cache-Control: public, max-age=31536000, immutable`).

Why this source, measured on 16 Dec 2026:

| | esm.sh, a set's package | Iconify's API (`api.iconify.design`) |
|---|---|---|
| One icon | the whole set the first time (gzipped: Lucide 108 kB, Tabler 388 kB, MDI 728 kB, Phosphor 945 kB, Game Icons 2.7 MB; 7.6 MB for the ten offered sets) | about 200 bytes an icon, a batch per request |
| A set's names, for search | in the same file | `/collection?prefix=` (Lucide: 12 kB) |
| Search | here, over the kept names | `/search?query=` sends the words out |
| Caching | immutable per version, kept for good | a week |
| Terms | a general CDN of npm packages | "has limits to prevent abuse"; its main use is icon components in pages |

The API would ask less of the network the first time, but search through it sends the words a person or a session types, which may say what a session is about; searching here means only set names ever leave. With whole sets kept, the server needs nothing outside after the first fetch of each, and works offline.

What leaves the machine: one GET per set, the first time it is needed, naming the set and nothing else (no cookie, no referrer, `User-Agent: vitrine`). Pages ask only the Vitrine server.

The fetch (`src/core/icon-source.ts`) has a 30 s deadline and a 32 MB limit, and fails soft: a set that could not be fetched is not asked for again for five minutes, and its icons draw their default meanwhile; an answer that is not the set asked for is dropped. The setting **Fetch icons** (`iconFetch`, Settings, Sessions) turns fetching off: then only kept sets draw and are searched, and the rest show their letter.

### Checking what comes in

Every body is rebuilt tag by tag from an allow list before it is kept (`cleanBody`, `src/core/icon-svg.ts`): shapes, groups, `defs` and `use`, clip paths, masks and gradients, with presentational attributes. An icon with anything that runs or reaches out (`script`, `foreignObject`, `image`, `a`, animation, an `on…` attribute, a reference other than `#id` or `url(#id)`, an entity, a comment), unbalanced tags, text outside tags or a body over 64 kB is refused whole; attributes it has no use for (`class`) are left out. Run over the ten offered sets and four more, it refused none of their 76,000 icons. The page draws the result as a CSS mask image (`[data-icon-mark]` in `app.css`), where nothing in an SVG can run or load either. `tests/icon-svg.test.ts` feeds it hostile icons.

### The cache

`<data>/icons/<set>.names` (the set's names, for search; it says the set is kept) and `<data>/icons/<set>/<c>.json.gz`, one file per first character of a name, so drawing a row's icons reads a few small files rather than sets of several megabytes. The server keeps 48 such files and 5,000 drawings in memory. The command and the server share the folder; each file is written beside and moved into place. Deleting the folder makes the next need fetch again.

## Search

`GET /api/icons/search?q=&set=&limit=` and `vitrine icon --search` look through the kept sets' names in their order (`src/core/icon-search.ts`): every word must match a part of a name, whole parts before beginnings before anywhere, plain names before their variants (outline, fill and the like), shorter names first; a few words find what others mean (db and database). Sets not kept yet are fetched and waited for briefly (the picker asks again while the answer says some were not searched). Measured over the ten sets (42,000 names): 5 to 40 ms a search; 160 to 220 ms from a key in the picker to its results, with its 120 ms pause.

## Drawing on a page

`components/icon-mark.tsx` draws a mark at five sizes (14, 16, 20, 28 and 40 px; 18 on a session's card, 22 on a phone's) from `icon`, a label and a seed. The drawings come from `GET /api/icons?names=a,b,c` (`api/icons.ts`): the names that render in the same moment go in one request, sorted, so the same rows ask the same address; an answer where every name drew is `private, max-age=604800, immutable`, so a reload takes it from the browser's cache (an answer with a name still on its way is not kept, and that name is asked again a few times). A list of 24 rows made one request for its 20 chosen icons; a reload made none to the server.

Where it shows: the Sessions list's cards (at the left, without a tile: the card has the icon's colour, thinly, and is its tile; a session with no icon shows its project's, else its letter, in the colour the default gives), the session bar, the board's cards and a ticket's sessions, a session's page beside its title (a button: Change icon…), a project's group heading in the list, the project's page, the Projects list, the sidebar's projects and the board's project filter.

## As a picture

What cannot draw the page's mark, such as a system notification, asks `GET /api/sessions/:id/icon.png?size=` (64, 128, the default, or 256). It is the mark as a light page draws it at its larger sizes: the same drawing in the same colour on the same tile, on white, as the system shows it over any ground. A session with no icon of its own has its project's, as on its card, else Vitrine's sign on the colour its id gives. Whoever may read the session may read it.

`src/core/session-picture.ts` puts the checked drawing into an SVG and draws that with `@resvg/resvg-wasm`, a WebAssembly build of resvg with no native part, whose one file is in the finished program. It loads at the first picture. Each picture is kept in `<data>/icons/drawn` by icon, colour and size. While an icon's set is still on its way the picture shows Vitrine's sign, and the next asks again. The colours stand there a second time, and `tests/session-picture.test.ts` compares them with `app.css`.

## Choosing one

- **A session, itself:** `vitrine icon --suggest` lists names that fit its titles, goal and first prompt (the icons common words of software work call for, then the kept sets' best match for its other words, then general ones) and the colours its project's recent sessions use least (ties turned per session); `vitrine icon <set:name> --color <colour>` sets it (the least used colour when left out). A name its set lacks is refused with close names; a twin icon and colour in a running session of the same project gets a gentle note; an owner's choice is kept and the command says so. The instructions block asks for it in one line, and the hooks ask once (below).
- **The owner:** Change icon… opens one picker for sessions and projects (`features/icons/icon-picker.tsx`, loaded on demand): search (the suggestions while the field is empty), a set to search in, the colours, a preview, and back to the session's own pick (Let the session choose) or a project's letter. By keys: type, ↓ into the icons, the arrows, Enter or Space to choose, Tab to the colours, ⌘ or Ctrl+Enter saves. It is in a session's row menu, the bar's menu and the palette (`lib/session-menu.ts`), the session page's menu and its mark, and a project's page (a button and its mark). `PUT` and `DELETE /api/sessions/:id/icon` and `/api/projects/:id/icon` (`src/server/icon-routes.ts`).

## The hook's word

Once per session, when it knows what it is about and has no icon (`iconNews`, `src/cli/hook.ts`): at the first tool call of its second real prompt's turn (PostToolUse), at the prompt after that if that turn used no tool, or right after it ran `vitrine goal`, whichever comes first. Never in a subagent, for the helper or the classifier, or for a `claude -p` started inside another session. Said with the second prompt itself, Haiku answered the prompt and let it be (0 of 3); at the first tool call, Haiku 5.5 picked one in 6 of 8 tries (5 of 5 in a folder of its own) and Sonnet in 2 of 2 (Claude Code 2.1.348). It costs a session about 45 tokens for the word, about 100 for `--suggest`'s answer, about 600 in all on Haiku with its thinking, once.

## Licences

Each set has its own licence; the offered ones allow drawing their icons in an app: Lucide (ISC), Tabler Icons (MIT), Phosphor (MIT), Material Design Icons (Apache-2.0), Carbon (Apache-2.0), Remix Icon (Apache-2.0), Heroicons (MIT), Octicons (MIT), Simple Icons (CC0-1.0; brands' marks stay their owners' trademarks) and Game Icons (CC-BY-3.0, which asks that its authors be named). The picker names the set, author and licence of the icon chosen; `ICON_SETS` holds each one's licence and its address. A set added there must be monochrome (Iconify's `palette: false`, so it takes the palette's colour) and under a licence that allows this use.

## Tests

`tests/icon-svg.test.ts` (the sanitiser), `tests/icon-source.test.ts` (fetch, cache, deadline, a bad answer, fetching off, search), `tests/icon-routes.test.ts` (the routes, the cache headers and the owner's choice), `tests/icon-cli.test.ts` (`vitrine icon` and the hook's word), `tests/model.test.ts` (the upgrade), `web/src/lib/icons.test.ts` (names, defaults, the palette's contrast, the drawing's address, batches, the picker's keys), `web/src/lib/session-menu.test.ts`, and `tests/e2e/icons.e2e.ts` (the marks on the rows, Change icon… by mouse and by keys, the session's own pick kept from it, a project's icon).
