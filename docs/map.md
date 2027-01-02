# The map

`/map` shows every session that runs, or rested for less than a day, as one large drawing: those of a team, a project or a linked computer stand together, each at a place of its own, with lines between those that have to do with each other. It is for the eye that knows where something stands; the Sessions list is for reading. In both modes, under Sessions on the rail with its word; on a phone in More.

Three levels, by the zoom and by how many are in view (`web/src/lib/map/levels.ts`):

| Level | From | A session is |
|---|---|---|
| far | the whole map | a tile on the canvas, pale in its icon's colour (16 %, so that orange stands out) with its state's mark. What waits for the person has the orange edge of its card too; its mark is drawn last, over everything, and never smaller than 10 px. Under 17 % a region's head is higher than the layout has it, 16 px for its name, and its tiles are drawn that much lower and flatter (`underHead` in `view.ts`). A long-living session's tile has the gold edge of its card ([long-living.md](long-living.md#how-it-is-told-apart)) |
| mid | 33 % | a card in the page: mark, title, state, what it asks or does |
| near | 74 % | the same card; the nearest show their chat or their terminal live, and take a message. Any other says what is known of it and what it was first asked |

The same sessions can also stand as a grid of tiles that show their screens ([All screens](#all-screens)).

Each level ends a little lower than it begins, so a zoom at rest on the border does not flicker. With more than 120 sessions in view the map stays far, whatever the zoom.

## Files

| File | Holds |
|---|---|
| `src/shared/map-layout.ts` | Where things stand: regions and their cells, placed once, and what a person moves (`moveNode`, `moveRegion`). Pure; the server and a page agree by it |
| `src/shared/map-regions.ts` | Who is on the map, and each one's region and key |
| `src/core/map/places.ts`, `db.ts` (entry 70) | The places in the store (`map_places`), what changed, the answer |
| `src/server/map-keeper.ts`, `map-routes.ts` | Looks after every change; `GET /api/map`, `PUT /api/map/places`, `POST /api/map/tidy` |
| `src/core/map/preview.ts`, `src/server/map-previews.ts` | What a session shows from near, read at its end and cut; the stream that tells it |
| `src/shared/map-still.ts`, `src/server/map-stills.ts` | What a tile shows when all screens show: a few lines of plain text; the route that answers them for many sessions |
| `web/src/lib/map/` | `scene.ts` (the nodes, regions and lines from what the list knows), `head.ts` (what stands in a region's head, and where), `camera.ts` (the sums of moving), `levels.ts`, `view.ts` (what is in view, neighbours, where a card stands beside another), `lines.ts` (which lines), `live.ts` (who shows live), `several.ts` (one text to several), `arrange.ts` (where what one holds would land), `minimap.ts`, `phone.ts` (where it opens on a phone), `screens.ts` (all screens: the grid, its order, where the camera may be, which tiles are live), `still.ts` (what is asked for which tile, its letters, its picture of lines), `stills-held.ts` (the stills held, and which are asked for next) |
| `web/src/features/map/` | `map-page.tsx` (what is chosen, searched, shown; bar and keys), `map-stage.tsx` (canvas, cards' layer, hands), `map-camera.ts`, `use-map-view.ts`, `map-canvas.ts`, `map-paint.ts`, `map-card.tsx`, `map-overlay.tsx` (in a narrow window the counts beyond the edges, a tile's words), `map-list.tsx` (a screen reader's), `use-previews.ts` and `map-preview.tsx` (the live part of a card), `map-front.tsx` (the message box and what a session asks), `map-box.tsx` (that box, the sheet's too), `map-several.tsx` (the dialog for several), `use-arrange.ts` (what a hand moved: shown, sent, undone), `map-minimap.tsx`, `map-sheet.tsx` (one session, on a phone), `use-screens.ts` (when all screens show, and the camera with them), `use-stills.ts` (when the stills are asked for), `map-still.tsx` and `screen-rows.tsx` (one drawn), `map-ask.ts` (what the palette asks of the page) |
| `web/src/lib/glossary-map.ts` | Its words |

## Places

- **Who.** A session that runs here or in another terminal, or came to rest less than 24 hours ago; never an archived one. Of a linked computer, those its list names.
- **Keys.** A session is `s:<hosted id>`, one of a linked computer `c:<computer>/<its key>`. A region is `t:<team>`, else `p:<project>`, else `f:<folder>`; all of a linked computer's are in `c:<computer>`.
- **Placed once.** The server gives a session the first free cell of its region as it first belongs there, the team's lead the first of all, and a region the nearest free spot to the middle. Nothing else ever moves for it, and what a person put somewhere stays there ("Arranging"). A region that is full and hemmed in moves as a whole to where there is room, and the open page says so, with **Go there**. A session that left and comes back within the same region gets its cell again while it is free.
- **New ones in order of age**, so the page that meets them first puts them where the server will. Of a linked computer's sessions the age is not told: there both go by the key.
- **Kept by the server.** A page writes a place only when a person moves something. `MapKeeper` looks 300 ms after a change, at most every 2 seconds and once a minute, and tells the pages `only: ['map']` when something moved.
- **One map for all devices**: the places are this computer's, and a desk and a laptop paired to it see the same.

The whole map grows about as wide as it is high (`SHAPE`, 1.15): the page beside the Sessions list is 1.24 on a laptop's screen and about 1 in half of one.

Everything is a multiple of 24: a card 360 by 240, 24 between two, 96 for a region's head, 48 between regions. A region is drawn down to its last session; the rows kept free for more are the map's ground until one comes (`shownRect` in `scene.ts`). Its name stays in sight while a part of it is: at the window's left edge, and once its head is above the window, in a strip at the top (`stripOf` in `view.ts`), which one can press as the name itself.

`GET /api/map` answers the places and who started whom, and changes nothing. What a session is called, does and asks comes from `GET /api/hosted-sessions`, which the Sessions list holds already; so the map is open with one small request (1.2 ms and 9 kB gzipped with 300 sessions). A paired device may read it, a Claude Code session may not.

## Arranging

A session goes into another cell of its own region, a region anywhere there is room. Both are kept as a person's (`placed_by`), and the map moves neither by itself.

- **By hand.** A drag on the session in focus takes it along; a drag on any other card, or on the ground, moves the map. Nearer than far the cards cover nearly everything, so with a drag on any card one could not move the map at all, and would move sessions by accident. A region is held by the words of its name. Mouse and pen only: a finger always moves the map. Near the window's edge the map goes along, and Escape gives up.
- **By the keys.** Alt and an arrow put the session in focus one cell that way, with Shift its region: 96 further, or to the next place that way with room for it.
- **Where it lands** (`landingOf` in `lib/map/arrange.ts`) is worked out at each frame with the sums the server uses, and shown: the cell or the region's rectangle outlined, in the failed colour where it cannot go, with a dashed edge round those in the way. In its region a session takes the cell most of it lies on, and who stood there takes the one it left, which has a dashed outline then. Over a team it opens the team's own dialog, since a place follows from being in the team and never the other way round (in the simple mode, which arranges no teams, it goes back); over another project or computer it goes back, and a line says why. A region counts as far down as it is drawn: the rows it keeps free are the ground, but for the session's own region, which is drawn whole meanwhile. A region stands on a multiple of 24 and is refused nearer than 48 to another.
- **What one sees meanwhile** (`carry` in `map-canvas.ts`). The card in the hand is the page's own, moved, with a shadow and without its ring (`data-map-held`); the frame of its place is drawn on the canvas over the cards, so the card is cut out of it. A region goes along under the hand as a picture of itself: its name, and its sessions as tiles from far, nearer with the colour, icon or tick, title, state and age of their cards, each where the card has it (`cardPicture`, `map-icon.ts`), but without what a card shows live, and its lines with it from far. The frame alone stands on the grid, over the picture, and the edges of those in the way lie under it. At its place its cards and tiles are pale. Words over what is carried go under it where they would lie on a region's name (`handWords`). Nothing is dimmed: one looks for a place among all of them.
- **At once.** The page applies the same pure function to what it has, then sends the change; changes go one after the other, in the order they were made (`useArrange`). One that is refused goes back, with the server's words. Two pages at once: the last one wins, and the `map` change tells both.
- **What a person placed.** A region of theirs grows to the left and up too before the map may move it; if it must move after all, it is the map's again and the line with **Go there** says so. It stays while it is empty, until its team ends or its computer's link does. A session of theirs keeps its cell while it rests for longer than a day, though it is not on the map then: a region in which only such sessions stand gives way to one that is put there, since nobody can see what would be in the way.
- **Tidy up** (`POST /api/map/tidy`) places everybody anew, as if nobody had a place, and answers the places before; **Undo**, which stays for ten seconds, sends those back. The palette asks the page for it (`map-ask.ts`), so the map shows the whole of it either way. They are taken only when they could be this map's (`soundPlaces`): every session in a cell of its own, no region on another. Who came or left meanwhile is then placed or let go as always.

| `PUT /api/map/places` with | Does |
|---|---|
| `{node, col, row}` | Puts a session into that cell of its region |
| `{region, x, y}` | Puts a region there, on the nearest multiple of 24 |
| `{places}` | All as they were: Undo |

It answers the map as `GET /api/map` does; 404 when the session or the region is gone, 409 when something is in the way, 400 for anything else. The owner's page and a paired device may call both routes. A linked computer may not, having a map of its own, nor a Claude Code session: the places are the owner's.

## Lines

| Line | Drawn |
|---|---|
| Who started whom (an arrow) | for all, at most 60 at once, those that wait first, then the newest |
| Same files (dashed; never orange, which means that something waits) | for all, as above |
| Branch, same ticket; same folder while at most 4 sessions share it, not within a project's own region | for the session one points at or chose |

Far out, lines between the same two regions are one with their number, and those inside a region are left out. They run over the tiles, since one that went under a tile came out again as if that session had it, and under the marks and the names, which have the region's ground under them. They are pale; one that touches a session that waits is stronger. Between cards only the lines of the session one points at or chose are drawn, on a second canvas over the cards: under them, all of them were stubs in the gaps. None while one searches. The one chosen shows all of its own, with words on them unless the map is far (the other session's title, which may be out of sight), and everything else fades. The search has a row of its own over the map: lying on it, it hid a region. **Show** in the bar switches the first two; the setting is `mapLines`, and it is the person's, so linked computers share it.

## Moving

- The camera (`MapCamera`) lives outside React. What follows it draws in one frame of the browser, however many events moved it. React learns only the level, the size letters are set at and which sessions are cards, at most every 60 ms and with at most 6 new cards at a time while the map moves.
- The cards' layer has one transform. While the fingers move, cards are scaled; at rest they are laid out at the nearest of eleven sizes, so letters are never blurred and never under 12 px.
- A wheel's notch and a pinch zoom at the pointer, two fingers and a drag move, as in the screenshot viewer (`lib/zoom.ts`). With less motion asked for, flights are jumps.
- The address keeps the view (`at=<x>,<y>,<percent>`), written when the map rests and twice a second at most; Back from a session returns to it. `to=<key>` flies to a session and is then forgotten: the palette's and the row menu's *Show on the map* use it.
- The row's menu on the map is the Sessions list's own, asked from it (`features/terminal/row-menu-ask.ts`); asked for while the list's code still loads, it opens with it. Where no list is drawn, as on a phone, `SessionMenuAlone` opens the same menu, and Rename is a dialog with Save: a row's field saves as one leaves it, which in a dialog would be its cross.
- **The small map** (`map-minimap.tsx`) stands in the lower right corner while the window shows only a part, from 640 px on: the regions, a dot for each session that waits, a frame round what one sees. A press goes there, a drag takes the frame along. It is as wide as the map needs (`SHAPE`) and its frame stays whole inside it. It goes while it would lie on the card of the session in focus (`coversIt` in `lib/map/minimap.ts`), but never out of the hand that drags it, while what a session asks is up, and out of sight while a session is carried, which would go under it. It is drawn once for each change of the map; only the frame moves as the map does. It is hidden from a reader, who has the list, and the keys have `0`.

## What shows live

- **Who.** At most 12 (`MOST_LIVE`): the one chosen, then those that wait for the person, then the nearest to the window's middle, of this computer's sessions in view (`liveIn`). They are chosen 0.3 s after the map came to rest, never while it moves. A linked computer's card has **Open** alone.
- **What.** The chat or the terminal, whichever this browser showed last in a session; the two buttons on a card turn that one. The chat's part is its last 8 messages, drawn by the chat's own rows (`ItemRow`) with every call as one closed line; the terminal's is its last 32 rows as plain text, without colours and without Claude Code's own input box (`conversationText`), since the card has a box. Its long rows go on in the next, a table or a rule is cut instead. A preview is `inert`: a press on it is a press on the card.
- **One stream.** `GET /api/map/previews?chat=<ids>&screen=<ids>` on the terminal bridge, with the terminal token, a JSON line for each change (`MapPreviewEvent`). Another set of sessions is another request. More than 12 are refused. At most 8 streams are open at once: the next one ends the oldest, whose page asks again. It is one of the streams a browser's tabs share and takes turns with the chats ([web.md](web.md), "Many tabs, few connections"). A paired device may follow it, a linked computer and a Claude Code session may not.
- **Cheap to follow.** A transcript is looked at twice a second by its size and time, and when it changed only its end is read: from 64 kB back, twice as much until eight messages are found, 512 kB at most (`tailOf`); a 25 MB transcript takes 0.4 to 3 ms. Each message is cut (`previewItem`), so eight of them are 2 to 8 kB. A screen is asked of the session daemon each second, every 3 s once it stood still for 10 s, and never of a session that sleeps. Nothing is sent that did not change, and nothing is read once no page follows: the page lets go 5 s after it is hidden, and at once when it goes further out.

## All screens

**All screens** (`a`, the bar, the palette) shows every session on the map as a tile with its screen, in a grid that fills the window. It is the same map laid out another way: `asScreens` gives the sessions and the regions other rectangles, and the canvas, the cards, the keys, the menu, the message box, the sheet and the choice of several work on them as they do on the map. So a press on a tile is the map's own flight, one zoom from the tile to the chat with its box. Arranging, the lines and the small map are off meanwhile, and the places in the store are not touched.

- **The grid** (`screensOf` in `lib/map/screens.ts`). The regions in shelves, in their order, each as a field with its name over its tiles; of all ways to part them into shelves the lowest, and of a few forms of tile the one whose widest tiles cover most of the window. A tile is as wide as a card on the map (360), so the camera's zoom is the tile's size. At most three quarters of `MOST_CARDS` stand in the window: where tiles of 160 px do not fit, the grid is higher than the window and scrolls, and a line says how many one sees. On a phone two stand side by side.
- **The order** is made as the grid comes up: regions and tiles with sessions that wait first, the longest first, then by who last did something. It is kept while one looks. Who comes meanwhile stands at the end of its region; who begins to wait gets the orange edge where it is, and `w` goes there.
- **When the map opens with them:** the setting `mapAllScreens` is on, the address names no place on the map and no session to go to, all tiles fit in the window, and each is at least 200 px wide (`READ_FROM`), the least in which its words can be read. A number of sessions is no rule: twenty are read beside the Sessions list on a laptop's screen, thirty on a larger one. A phone's tiles are narrower, so there the map opens on a region as before.
- **What a tile shows** goes by its size (`gridLevel`): under 200 px its screen as a picture of lines, drawn on the map's one canvas (`screenTile`), with no element of its own; from there on a card with the words themselves, 6 to 12 px high, a chat's larger than a terminal's, whose rows have their width; and near, what a card shows there.
- **The camera** never goes further out than the grid and only scrolls in it, by a mouse wheel's notch too; nearer there is a margin round it, so that a tile in a corner can stand in the middle (`heldIn`, through `MapCamera.keepTo`).
- **Back out:** Escape goes from a tile to all of them, then to where the map was. The address has `all=true`, and in `at` still the map's place behind them. The order and the place in the grid are kept in the page's memory, so Back from a session finds the grid as it was; after a reload it is ordered anew.
- **The search** narrows the grid to what it finds.

**What is not live.** Twelve tiles are followed by the map's stream: the one under the pointer or in focus and those nearest to it (`liveAround`); they stay the same while the pointer moves among them, so a hand that wanders over the grid does not open a stream at each tile. On a phone none is, but the one whose sheet is up. All others show a still:

- `GET /api/map/stills?chat=<ids>&screen=<ids>` on the terminal bridge, with the terminal token, at most 100 sessions. Each is its newest messages as up to 26 lines of plain text (`stillLines`), or the last rows of its running terminal. One that sleeps has no screen, since the daemon would load the whole of it: its last messages stand for it. A session on a linked computer has none: its tile says what the list knows of it. A paired device may ask, a linked computer and a Claude Code session may not.
- An id may carry the version the page has (`<id>~<v>`); what did not change is answered with that word alone. A transcript is read again only when its size or time changed. A screen is asked of the session daemon at most every 3 s, every 12 s once it stood still for 20 s, four at a time.
- The page asks for all of them as the grid comes up, those in view first, then for those in view every 4 s, never while the map moves and never while the page is hidden. One not looked at for a minute says how old it is.
- What the stream says of a live one is turned into the same lines by the same function, so a tile does not change its look as it goes live.

**Secrets.** A call's command and output are redacted wherever a session shows. On the map what was written and a terminal's rows are too (`redact` in `src/core/redact.ts`), in the previews and in the stills: many sessions are in sight there at once, and nobody chose to look at this one.

## Sending and answering

- The message box of the chosen session lies on its card and is scaled with it. It is the chat's own (`PromptBox`) with the same draft, so a text begun here goes on in the chat; it sends with a one-time id as the chat does. `i` goes to it, Escape gives the keys back to the map. The card leaves it the room it takes (`--map-box`).
- The box is empty at the press, since one that sleeps answers only once it woke and the box may be gone by then. What is on its way is kept outside it (`CardSends` in `lib/map/sends.ts`): a text that did not arrive comes back into the box, or into the session's draft when its box is not drawn (`putTextBack` in `features/conversation/change-draft.ts`), and keeps its id until it arrived. After Interrupt, what Claude Code put back in its own input comes back too, as in the chat.
- When the session begins to ask something while one writes, the box stays as long as it has the focus: without it the next letters would be keys of the map.
- What a session asks is never on its card, where a press meant for the map could allow something. **Answer…** brings it up beside the session: right, left, under or above it, and the map moves by the least that lets both stand whole in the window (`roomBeside`). It takes no press until it stood still for half a second, and for that time again after any move but its own growth under what one writes in it. It is over once the focus goes to another session, the map goes further out or nothing is asked any more; a later request does not bring it up by itself. `careful` on `RequestCard` (`carefulStep` in `lib/chat-cards.ts`) keeps **Allow once** off until the command was read to its end, and has no Allow at all for what the chat asks a click for: that is answered in the session.

## Several at once

`x`, Shift and a click, Shift and a drag, and Shift on a region's name choose up to 20 sessions of this computer; the bar then says how many, with **Message…** (`i`) and a way to clear them (Escape). They wear the tick and the colour of chosen rows in the Sessions list, without an edge: the ring is the focus's alone, in ink while several are chosen. Meanwhile the map draws no lines of the one in focus and no message box or buttons on a card, but for **Answer…**; from far the name of the one in focus shows when the keys brought it there, and a right click on one of them opens the list's menu for several (`ChoiceThere` in `features/terminal/row-menu-ask.ts`), whose Choose is the map's.

The dialog says for each what happens to the text or why it cannot go, and what it costs where the owner's rule asks before a large context is read again (`sendRows`). Each is a send of its own with its own id, and says what became of it. They go one at a time, those awake first: one that sleeps holds its connection until it woke, and a browser has six for all its tabs. The sending outlives the dialog (`SeveralRun` in `lib/map/several-run.ts`): closed and opened again, it shows the same one and starts no second. Who got it is no longer chosen; for those that missed it a second press sends the same id, so nothing is typed twice. Exactly a team's sessions, all of them, go through the team's own dialog and are kept on its page (`wholeTeam`; [teams.md](teams.md)). A prompt is never answered for several at once.

## On a phone

Where the phone's layout shows (`usePhoneLayout`), the map is for finding and answering, not for arranging.

- **It opens on one region** (`firstLook` in `lib/map/phone.ts`): that of the session that has waited longest, else of the one that last did something, at the window's width, never further out than cards and never nearer than three of them side by side; round a small region the map shows. All of 300 sessions on 393 px are tiles a few px wide. **Fit** shows them, and while a tile is narrower than a finger hits (44 px) a tap goes to its region in the same way (`lookAt`), and a second one within 0.4 s is the same tap.
- **No near level** (`levelAt` with `most: 'mid'`): a card with a chat would take the whole window, and a live chat in something one also drags fights the finger. Nor is there a small map, Tidy up or dragging.
- **A tap opens one session in a sheet** (`map-sheet.tsx`, loaded with the first tap): its state and whose it is, its chat or terminal live (`alone` on `MapPreview`, in the chat's own size), the message box, **Answer…** and **Open session**. It is the only one followed, and at once, not when the map rests (`only` in `use-previews.ts`). Over the sheet stands the head of its own card, under the strip with its region's name: the map moves there by the least (`overSheet`, with the height a sheet with a chat has, `chatSheet`), further than a hand could move it (`loose` in `MapCamera.fly`), and back as the sheet goes, also when the phone was turned meanwhile (`look` in `map-page.tsx`), and while the sheet is up a window of another size moves nothing by itself (`stays`); the address keeps where one looked. A swipe down closes the sheet (`useSheetSwipe`, the chat's own). Its **…** puts the session's menu in its place, and a menu closed with nothing chosen gives it back (`left` in `row-menu-ask.ts`). Closed, only the ring says where one was. The sheet has the looks and the measures of the chat's own ([web.md](web.md), "On a phone"). What is asked stands in it as beside a card: the whole sheet scrolls, but what must be read to its end keeps a box of its own, since it would count as read at once without one (`useSheetScrolls` in `request-card.tsx`).
- **A tap is read from the finger, not from the browser's click** (`lib/map/taps.ts`, `onTouchEnd` in `map-stage.tsx`): a browser may take a tap right after a swipe for the end of that swipe and make no click of it, and the tap would do nothing. A finger that came down alone and lifts without having wandered is a press; the stage sends the click itself and holds back the browser's. A second one at the same spot within 0.4 s is the second of a pair, as with a mouse.
- **The bar holds the half** (`map-bar.tsx`): what waits as its mark and a number, each button as its icon, and while several are chosen only what is done with them.
- **A long press opens the session's menu**, by the rows' own triggers (`menuTriggers`); a finger that wanders moves the map alone.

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

With previews, near at 100 %, moving: 12 chats 4 / 23 ms (about 1,500 elements in them), 12 terminals 3 to 5 / 17 to 24 ms, against 4 / 13 to 17 ms with none. So the chat's own rows are drawn, and no simpler ones of the map's.

In a phone's size (393 by 852 at triple density, the processor slowed down four times), the same 300 sessions: far, moving 6 to 7 / 10 to 22 ms; cards at 33 and 40 %, 60 of them, 8 to 9 / 29 to 31 ms; at 50 % 7 / 23 ms; zooming 2 to 11 / 6 to 38 ms. So a phone draws the map as it is. Half of those 60 cards were the margin of 160 px kept ready round the window, which is why it is a quarter of a narrow window's width (`readyAround`).

Moving something by hand: the sums of one move are 0.003 to 0.008 ms with 300 and with 1,000 sessions, so each frame tries the real one. A whole new layout is 0.3 and 1.5 ms.

In the table a frame came only every 50 to 130 ms, so nearly every one had a pass of React in it, which on a running screen is one in four: these are the dear frames.

- Drawing the canvas is 0.8 ms of script for 300 tiles, 2.7 ms with its pixels. Without a graphics card it is 10 ms at double density and 4 ms at single. So the canvas is always drawn at the screen's density, up to 2.
- The longer frames are those in which new cards enter the page; zooming out past 63 % is the dearest, as many come at once.
- All screens with 300 sessions, scrolling, half of the frames and 95 % of them: 4 to 6 / 7 to 12 ms on a laptop's screen (tiles on the canvas, 40 to 50 in the window), 2 to 4 / 4 to 12 ms in a window of 720 px, 5 to 10 / 13 to 58 ms at 2560 by 1440, where the tiles are cards with words, some 65 in the window and more kept ready round it. While the window changes its size the grid is laid out again for each frame: 12 to 60 / 23 to 112 ms, the page's own layout for the most part. Beside the Sessions list one frame in some three seconds takes 60 to 120 ms: that is the list of 300 rows when it hears what each session does, not the grid, and with the list away there is none. `map-screens.e2e.ts` prints the longest task of the page while they scroll for a second.
- **Do not measure by the time between two frames.** A headless browser on a Mac whose screen sleeps draws an empty page every 50 to 130 ms. Take a trace and add up the page's tasks.
- What once cost the most was not the drawing: each pass of React wrote every session's sentence for the reader's list again, and each rest drew the app's column again for the new address. `MapList` and each card are kept until a session changes, and nothing follows the whole address (`useLocation` with a `select`).

## Tests

`tests/map-layout.test.ts` and `tests/map-places.test.ts` (places stay, regions grow, who is on it, what a person moves, Tidy up and back), `tests/map-preview.test.ts` (the end of a transcript, a screen's part, what the stream says and when it reads nothing), `tests/map-stills.test.ts` (the lines of a still, what is not read or sent again, that one asleep is not asked, no secret, who may ask), `tests/gate.test.ts` (who may ask), `tests/model.test.ts` (the migration), `web/src/lib/map/*.test.ts`, and `tests/e2e/map.e2e.ts` with 300 invented sessions (`tests/e2e/map-rows.ts`): no session in the page far out, 120 cards at most nearer, nothing asked of single sessions, nothing entering the page as it moves; from near 12 live at most and none once the page is hidden, a message from a card, Allow off until what is asked was read, one text to several; what is dragged or moved by a key stays where it was put, and tidied up it can be undone; on a phone a tap, a long press, a swipe, a message and an answer from the sheet. All screens have their own, `tests/e2e/map-screens.e2e.ts`; the map's own spec turns the setting off, since with a few sessions the map would open with them.
