---
name: vitrine-screenshot
description: Use when a still image would show the work - a screenshot of a page, a component, a dialog, an error state, a before/after pair, a full-page capture - or when a screenshot file already exists and the user should see it.
---

# Screenshots with Vitrine

Two ways in. Both put the image on this session's Vitrine page.

## A screenshot that already exists

```bash
vitrine add /path/to/shot.png -t "Cart header after the fix" -c "The status badge no longer wraps."
vitrine add before.png after.png      # several at once; titles default to the file names
```

Use this for images from a browser tool, a test run or a design export. Publishing needs no look at the image: pass the path.

## A new screenshot from headless Chrome

```bash
vitrine shot --url http://localhost:3000/cart/42 -t "Cart overview"
vitrine shot --url http://localhost:3000/cart/42 -t "Line items" --selector '[data-testid="line-items"]'
vitrine shot --url http://localhost:3000/pricing -t "Pricing page, whole length" --full
vitrine shot open-dialog.mjs --url http://localhost:3000/cart/42 -t "Upgrade dialog"
```

| Option | Use |
|---|---|
| `--selector CSS` | Only that element. Best for a component or a dialog |
| `--full` | The whole scrollable page |
| `--clip X,Y,W,H` | A fixed rectangle of the viewport |
| `--viewport 390x844` | Window size, default 1280x800. Use a phone size for a mobile view |
| `--storage-state FILE` | A Playwright storage state, to start logged in |
| `--wait MS` | Extra wait before the capture, for animations or slow data |
| `--scale 1` | Pixel density, default 2 |
| `--section NAME` | Groups the image under a heading on the page, such as "Before" or "After" |

A script given before the options runs first, to reach a state that needs clicks. It has the same shape as in the `vitrine-record` skill:

```js
export default async ({ page }) => {
  await page.getByRole('button', { name: 'Upgrade' }).click();
  await page.getByRole('dialog').waitFor();
};
```

Inside a script, `shot(title, { selector, fullPage, caption })` publishes extra screenshots along the way, in the command's `--section`.

## Making them useful

- Title each one by what it shows. For a comparison, publish the pair with `--section Before` and `--section After`, the same title and the same viewport.
- Prefer `--selector` over a full window when one component is the point.
- When several steps matter, record a video with the `vitrine-record` skill and call `shot()` at the moments worth a still.
- `--url` waits for the page to load and its first requests to settle. For a screen that needs more than that, use a script that waits for the element that proves it is ready.
- Success prints what was captured (`element …`, `full page`, or the window size). A selector that matches nothing fails and publishes nothing.
- The app must already be running. Browser setup is described in the `vitrine-record` skill.
