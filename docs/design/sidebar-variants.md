# The sidebar: three variants to choose from

The column (`components/app-sidebar.tsx` and the Sessions list, `features/terminal/session-list.tsx`) is unchanged. These are three directions for it; A and B can be seen on the dev server, C is described only.

**To look at one:** start the dev server and open any page with `?sidebar=a` or `?sidebar=b` (for example `/sessions?sidebar=a`). The root route reads the flag once (`lib/sidebar-variant.ts`, tested in `sidebar-variant.test.ts`: only `a`, `b` and `c` count, and `c` draws nothing) and puts `data-sidebar-variant` on `<html>`; each variant is one block at the end of `web/src/styles/app.css` under that attribute. A build ignores the flag (`DEV` in `web/src/build.ts`, false outside the dev server), there is no setting and nothing is stored, and without the flag the page is as before. Reload without the flag to go back.

What all three answer: the rows are tall for what they say (two lines, a wash of colour each, a mark that is a full icon), the page icons at the top compete with the list for attention, group headings read like rows, the open row is marked by a ring that is close to the hover's, and the folded strip shows the pages but no session at all.

## A. Dense rows (behind the flag)

**Idea.** One line a session: its icon, its title, a state dot in the state marks' shapes and colours, the unread dot and how long ago it was active. The washes go; the dot carries the state, so twice as many sessions fit and the eye runs down one column of dots to find what needs you. The second line's facts (what it does now, the cache, the context, the marks) stay where they are more useful: the session's bar once it is open, and the row's tooltip.

At 280 px:

```
+----------------------------------+
| [S][T][I][U] [/]  [...]          |  page icons, Search, More
|----------------------------------|
| [+ New session]  [Filter.......] |
| [ All | Running | Needs you ]    |
| v shop                  3  1 needs
|  (S) Coupon rounding    o*  4m   |  o = needs-you dot, * = unread
|  (C) Checkout copy      .   1h   |  . = working dot
| > catalog               5        |
|  (I) Image sizes        o   2d   |
|----------------------------------|
| [gear] [bot] [?] [kbd] [sun]     |
+----------------------------------+
```

Folded (unchanged): the strip of page icons.

```
+----+
|[S] |
|[T] |
|[I] |
| .. |
|[gear]
+----+
```

**Changes.** Tokens: in the column only, `--list-mark` 4.5 (was 5.5), `--list-indent` 9 (was 10.5), `--list-mark-top` centred on one line. Markup: none for the flag (CSS hides the row's state words, facts and context, clamps the title to one line and draws the dot from `data-shade`). Done for real, `Row` in `session-list.tsx` would drop its second line and draw `StateMark`, and `--list-*` would get a one-line set beside compact and comfortable.

**Cost.** About 70 lines of CSS for the flag. For real: about 60 lines changed in `session-list.tsx` and `app.css`, low risk; the e2e specs that read a row's second line (`data-row-line`, `data-row-state`) would change.

**Fixes.** Density (about 28 px a row against about 44), the active row (a plain fill, no ring), hierarchy (state by one dot in a fixed place). Leaves the page icons row, the headings and the folded strip as they are.

## B. Quiet hierarchy (behind the flag)

**Idea.** Keep the rows, give each level its own voice. The page icons become a muted strip over a hairline, so the list below reads as the column's content; group headings turn into small capitals with room above them, so they read as headings and not as rows; a state is a thin edge in its colour at the row's left instead of a wash over the whole row; the open row has an accent bar, which nothing else uses.

At 280 px:

```
+----------------------------------+
| [S][T][I][U] [/]  [...]          |  muted, the current page full strength
|__________________________________|  hairline
| [+ New session]  [Filter.......] |
|                                  |
| SHOP  3                 1 needs  |  small capitals
|| (S) Coupon rounding         4m  |  | = orange edge (needs you)
|| Waiting on your answer          |
|# (C) Checkout copy          1h   |  # = accent bar (open), fill
|  Writing tests                   |
|                                  |
| CATALOG  5                       |
|| (I) Image sizes            2d   |  | = green edge (working)
|----------------------------------|
| [gear] [bot] [?] [kbd] [sun]     |
+----------------------------------+
```

Folded: unchanged.

**Changes.** Tokens: `--list-heading-size` 0.6875rem in the column. Markup: none; CSS on `[data-slot="sidebar-header"]`, `[data-column-icon]`, `[data-group-row]`, `[data-group-heading]` and the row's `data-shade` and `data-active`. For real, `ROW_LOOK` in `lib/session-row.ts` would swap the washes for the edges, and the heading's classes would move into `GroupHeading`.

**Cost.** About 45 lines of CSS for the flag; for real about 30 lines in `session-row.ts`, `session-list.tsx` and `app.css`. Low risk: no layout change, the rows keep their height. Contrast: the edges are the state marks' colours, which meet 3:1 on the sidebar in both themes.

**Fixes.** Hierarchy (page icons, headings, rows each look different), group headings, the active row's mark. Density stays as it is; the folded strip too.

## C. A rail for the pages, the column for sessions (described only)

**Idea.** Split the column in two: a fixed rail of 48 px on the far left holds the page icons, the foot's buttons and the theme, always; the column beside it is only the Sessions list, full height, with no icon row above it. Folding the sidebar folds the sessions column only: the rail stays, and shows one dot per session that needs you or is working, in the state marks' shapes, at the rail's middle, each opening its session; hovering or pressing ⌘B over the rail opens the column as an overlay without moving the page.

At 280 px (48 px rail + 232 px list):

```
+------+---------------------------+
| [S]  | [+ New] [Filter........]  |
| [T]  | v shop            1 needs |
| [I]  |  (S) Coupon rounding   4m |
| [U]  |      Waiting on you       |
| [/]  |  (C) Checkout copy     1h |
|      | > catalog                 |
|      |  (I) Image sizes       2d |
| ...  |                           |
|[gear]|                           |
|[bot] |                           |
+------+---------------------------+
```

Folded: the rail alone, with the sessions that want attention as dots.

```
+------+
| [S]  |
| [T]  |
| [I]  |
|  o   |  needs you: Coupon rounding
|  .   |  working: Checkout copy
|[gear]|
+------+
```

**Changes.** Markup: a rail element outside the stock sidebar (or a second `Sidebar` with `collapsible="none"`), the icon row and foot moved into it from `SidebarHeader` and `SidebarFooter`, a new list of session dots for the folded state fed from the hosted sessions and the now poller's marks, the hover overlay, and `lib/column.ts`'s row folding rewritten for a vertical rail. Tokens: `--sidebar-width` becomes the list's width plus the rail's 48 px; `--sidebar-width-icon` the rail's.

**Cost.** Well over 60 lines of markup (about 250 across `app-sidebar.tsx`, `lib/column.ts`, `root.tsx` and a new rail component), so it is not behind the flag. Medium to high risk: the drawer on a phone, the column's drag to resize, `keyboard-reach.e2e.ts`'s Tab counts and every spec that finds a page icon in the column's header would change.

**Fixes.** The page icons row (out of the list's way, never folded behind More), the folded rail (sessions that need you stay visible with the sidebar folded, which also covers what the header's session switcher answers today), hierarchy (pages and sessions are two places). Density and the rows themselves are unchanged; it combines with A or B.

## Recommendation

B first: the most fixed for the least risk, and nothing about the rows' height changes. A if more sessions must fit at once; C later, as its own change, once the header's switcher has shown whether sessions need to be visible with the sidebar folded.
