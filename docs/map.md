# The map

`/map` shows every session that runs, or rested for less than a day, as one large drawing: those of a team, a project or a linked computer stand together, each at a place of its own, with lines between those that have to do with each other. It is for the eye that knows where something stands; the Sessions list is for reading. In Advanced mode only.

Three levels, by the zoom and by how many are in view (`web/src/lib/map/levels.ts`):

| Level | From | A session is |
|---|---|---|
| far | the whole map | a tile on the canvas, in its icon's colour with its state's mark. What waits for the person is drawn last, over everything, and never smaller than 10 px |
| mid | 33 % | a card in the page: mark, title, state, what it asks or does |
| near | 85 % | the same card with what is known of it, **Open**, and what it was first asked, in the room (`data-map-room`) kept for what the session shows, which is not built yet |

Each level ends a little lower than it begins, so a zoom at rest on the border does not flicker. With more than 120 sessions in view the map stays far, whatever the zoom.

## Files

| File | Holds |
|---|---|
| `src/shared/map-layout.ts` | Where things stand: regions and their cells, placed once. Pure; the server and a page agree by it |
| `src/shared/map-regions.ts` | Who is on the map, and each one's region and key |
| `src/core/map/places.ts`, `db.ts` (entry 68) | The places in the store (`map_places`), what changed, the answer |
| `src/server/map-keeper.ts`, `map-routes.ts` | Looks after every change; `GET /api/map` |
| `web/src/lib/map/` | `scene.ts` (the nodes, regions and lines from what the list knows), `camera.ts` (the sums of moving), `levels.ts`, `view.ts` (what is in view, neighbours), `lines.ts` (which lines) |
| `web/src/features/map/` | `map-page.tsx` (what is chosen, searched, shown; bar and keys), `map-stage.tsx` (canvas, cards' layer, hands), `map-camera.ts`, `use-map-view.ts`, `map-canvas.ts`, `map-paint.ts`, `map-card.tsx`, `map-overlay.tsx` (the counts beyond the edges, a tile's words), `map-list.tsx` (a screen reader's) |
| `web/src/lib/glossary-map.ts` | Its words |

## Places

- **Who.** A session that runs here or in another terminal, or came to rest less than 24 hours ago; never an archived one. Of a linked computer, those its list names.
- **Keys.** A session is `s:<hosted id>`, one of a linked computer `c:<computer>/<its key>`. A region is `t:<team>`, else `p:<project>`, else `f:<folder>`; all of a linked computer's are in `c:<computer>`.
- **Placed once.** The server gives a session the first free cell of its region as it first belongs there, the team's lead the first of all, and a region the nearest free spot to the middle. Nothing else ever moves for it. A region that is full and hemmed in moves as a whole to where there is room, and the open page says so, with **Go there**. A session that left and comes back within the same region gets its cell again while it is free.
- **Kept by the server alone.** No page writes a place. `MapKeeper` looks 300 ms after a change, at most every 2 seconds and once a minute, and tells the pages `only: ['map']` when something moved.
- **One map for all devices**: the places are this computer's, and a desk and a laptop paired to it see the same.

The whole map grows about as wide as it is high (`SHAPE`, 1.15): the page beside the Sessions list is 1.24 on a laptop's screen and about 1 in half of one.

Everything is a multiple of 24: a card 360 by 240, 24 between two, 96 for a region's head, 48 between regions. A region is drawn down to its last session; the rows kept free for more are the map's ground until one comes (`shownRect` in `scene.ts`). Its name stays in sight while a part of it is: at the window's left edge, and once its head is above the window, in a strip at the top (`stripOf` in `view.ts`), which one can press as the name itself.

`GET /api/map` answers the places and who started whom, and changes nothing. What a session is called, does and asks comes from `GET /api/hosted-sessions`, which the Sessions list holds already; so the map is open with one small request (1.2 ms and 9 kB gzipped with 300 sessions). A paired device may read it, a Claude Code session may not.

## Lines

| Line | Drawn |
|---|---|
| Who started whom (an arrow) | for all, at most 60 at once, those that wait first, then the newest |
| Same files (dashed; never orange, which means that something waits) | for all, as above |
| Branch, same ticket; same folder while at most 4 sessions share it | for the session one points at or chose |

Far out, lines between the same two regions are one with their number, and those inside a region are left out. They run over the tiles, since one that went under a tile came out again as if that session had it, and under the marks and the names, which have the region's ground under them. They are pale; one that touches a session that waits is stronger. Between cards only the lines of the session one points at or chose are drawn, on a second canvas over the cards: under them, all of them were stubs in the gaps. None while one searches. The one chosen shows all of its own, with words on them unless the map is far (the other session's title, which may be out of sight), and everything else fades. The search has a row of its own over the map: lying on it, it hid a region. **Show** in the bar switches the first two; the setting is `mapLines`, and it is the person's, so linked computers share it.

## Moving

- The camera (`MapCamera`) lives outside React. What follows it draws in one frame of the browser, however many events moved it. React learns only the level, the size letters are set at and which sessions are cards, at most every 60 ms and with at most 6 new cards at a time while the map moves.
- The cards' layer has one transform. While the fingers move, cards are scaled; at rest they are laid out at the nearest of eleven sizes, so letters are never blurred and never under 12 px.
- A wheel's notch and a pinch zoom at the pointer, two fingers and a drag move, as in the screenshot viewer (`lib/zoom.ts`). With less motion asked for, flights are jumps.
- The address keeps the view (`at=<x>,<y>,<percent>`), written when the map rests and twice a second at most; Back from a session returns to it. `to=<key>` flies to a session and is then forgotten: the palette's and the row menu's *Show on the map* use it.
- The row's menu on the map is the Sessions list's own, asked from it (`features/terminal/row-menu-ask.ts`).

## For a screen reader and the keyboard

The canvas and the cards are hidden from a reader. Beside them is a list out of sight: a heading for each region, a link for each session with its state, what it asks and its lines in words. The focus lives there and the ring on the map shows it, so both have one order and one Tab stop. The keys are in `lib/keymap.ts` under `map`.

## What it costs

Measured on an Apple M4 in headless Chromium with the graphics card, 1440 by 900 at double density, 300 sessions. Each number is the page's own work for one frame out of a trace, in three runs: half of the frames under the first, 95 % under the second.

| | Moving | Zooming |
|---|---|---|
| far, the whole map | 5 to 8 / 11 to 14 ms | 5 to 7 / 14 ms |
| mid, 40 %, about 90 cards | 5 to 13 / 23 to 30 ms | 11 to 16 / 30 ms |
| mid, 63 %, 40 to 80 cards | 3 to 4 / 15 to 29 ms | 13 to 23 / 26 to 85 ms |
| near, 100 %, about 20 cards | 3 to 7 / 16 to 18 ms | 9 to 13 / 21 to 26 ms |

There a frame came only every 50 to 130 ms, so nearly every one had a pass of React in it, which on a running screen is one in four: these are the dear frames.

- Drawing the canvas is 0.8 ms of script for 300 tiles, 2.7 ms with its pixels. Without a graphics card it is 10 ms at double density and 4 ms at single. So the canvas is always drawn at the screen's density, up to 2.
- The longer frames are those in which new cards enter the page; zooming out past 63 % is the dearest, as many come at once.
- **Do not measure by the time between two frames.** A headless browser on a Mac whose screen sleeps draws an empty page every 50 to 130 ms. Take a trace and add up the page's tasks.
- What once cost the most was not the drawing: each pass of React wrote every session's sentence for the reader's list again, and each rest drew the app's column again for the new address. `MapList` and each card are kept until a session changes, and nothing follows the whole address (`useLocation` with a `select`).

## Not built

What a session shows in its card (its chat or terminal) and writing to it from the map; choosing several; moving a session or a region by hand; a small map of the whole; the map on a phone. A node has its room and a place its `by` (`auto` or `person`) for them.

## Tests

`tests/map-layout.test.ts` and `tests/map-places.test.ts` (places stay, regions grow, who is on it), `tests/gate.test.ts` (who may ask), `tests/model.test.ts` (the migration), `web/src/lib/map/*.test.ts`, and `tests/e2e/map.e2e.ts` with 300 invented sessions (`tests/e2e/map-rows.ts`): no session in the page far out, 120 cards at most nearer, nothing asked of single sessions, nothing entering the page as it moves.
