# Logo

Six drawings of Vitrine's mark, each built on the letter V on a 32-unit grid. This folder is not part of the web build. Each candidate has three files: `mark.svg` (the mark alone, `currentColor`), `icon.svg` (in its app-icon square) and `mono.svg` (one colour, no tints).

| | Candidate | Idea | Verdict |
|---|---|---|---|
| A | `a-cut/` | A V cut through a rounded square from its top edge; the piece between the arms stands in the case like an exhibit | **Shipped.** The sharpest V at 16 px, and the cut through the edge makes it recognisable among other square icons |
| B | `b-panes/` | Two glass panes leaning together; where they overlap, a darker prism | Faint at 16 px without its square; in one colour the overlap becomes a hole and the V reads as a W |
| C | `c-plinth/` | The V standing on a plinth, a case's two lids opened over its base | Reads as a Y or a trophy at small sizes |
| D | `d-cradle/` | The V as a stand holding a round exhibit | Reads as a figure with raised arms; the dot merges with the V at 16 px |
| E | `e-line/` | A monoline V with round ends | Reads as a dropdown chevron; nothing to remember it by |
| F | `f-tick/` | The V as a tick | Reads as "done" rather than V |

## Where the shipped mark lives

- `MARK` in `web/src/lib/app.ts`: the square (`tile`), the `v` and the `exhibit` between its arms, as path data. `Mark` in `web/src/components/brand.tsx` draws it inline in the sidebar, coloured by the `--primary` and `--primary-foreground` tokens; `faviconSvg` draws the tab icon and its count badge.
- `web/public/`: `favicon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `apple-touch-icon.png`, all written by `node scripts/render-icons.mjs` from `MARK`. `web/src/lib/app.test.ts` fails when `favicon.svg` and `MARK` disagree.

## Switching to another candidate

1. Copy the candidate's paths from its `icon.svg` into `MARK`: the square into `tile`, its glyph into `v`. B needs two paths with their opacities, E and F are strokes: draw them in `Mark`, `faviconSvg` and the script the way the candidate's `icon.svg` does. Drop `exhibit` (and its use in the script) for any candidate but A.
2. Run `node scripts/render-icons.mjs` from the repository root.
3. Run `web/src/lib/app.test.ts` and look at the tab, the sidebar and the installed icon.
