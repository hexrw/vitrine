---
name: vitrine-screenshot
description: Use when a still image would show the work - a page, a component, a dialog, an error state, a before/after pair, a full-page capture - when browser QA is about to take screenshots, or when a screenshot file already exists and the user should see it.
---

# Screenshots with Vitrine

Take screenshots while checking, with `vitrine shot`: the QA script that logs in, reaches the state and measures the page is the capture script. Iterate with `--dry-run`, then run the same command without it to publish. `vitrine add` is for image files that already exist.

## Capture during QA

`vitrine shot` opens no window, unless `--headed` asks for one. Before that, or a browser of your own that opens one, run `vitrine presence`: when it says `here` or `near`, stay headless.

```bash
vitrine shot qa.mjs --url http://localhost:3000/cart/42 \
  -t "Cart total after removing a coupon" -c "The total row drops from 42.00 to 35.70." \
  --selector '[data-testid="cart-total"]' --profile "/tmp/qa-profile-$CLAUDE_CODE_SESSION_ID" \
  --nav-timeout 180 --dry-run
```

`qa.mjs`, written in the scratchpad:

```js
// Optional. Runs before --url opens, for routes that must catch the first load.
export async function setup({ context }) {
  await context.route('**/analytics/**', (route) => route.abort());
}

export default async ({ page, shot }) => {
  if (await page.getByLabel('Email').isVisible()) {        // only on the first run with --profile
    await page.getByLabel('Email').fill('qa@example.com');  // the project's test login
    await page.getByLabel('Password').fill(process.env.QA_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.goto('http://localhost:3000/cart/42');
  }
  await page.getByRole('button', { name: 'Remove coupon' }).click();
  const total = page.getByTestId('cart-total');
  await total.getByText('35.70').waitFor();                 // wait for the result, never a guessed time
  console.log('total height', (await total.boundingBox())?.height);  // measurements print here
  await shot('Coupon list after the removal', {
    selector: '[data-testid="coupons"]', caption: 'The removed coupon is gone from the list.',
  });
};
```

1. Run it with `--dry-run` until the printed measurements are right. Each run prints `would add image "..." (...): <file>` and the folder that keeps the captures. Nothing reaches the board, so probe runs cost nothing.
2. Run the same command without `--dry-run`. That publishes the final screenshot and every `shot()` inside the script.

- **Login once.** `--profile DIR` keeps cookies and local storage between runs, so the script logs in on the first run and is still logged in on the next. When the machine's rules name a browser profile folder (such as `/tmp/claude-audit-$CLAUDE_CODE_SESSION_ID/`), use that one, with a suffix after the id if another browser has it open: one browser per folder at a time. With `--profile`, `browser` is null; use `context`. `--storage-state FILE` starts from a saved Playwright state instead.
- **Slow dev servers.** `--nav-timeout 180` lets a page that compiles on its first visit load; it covers `--url` and every `page.goto` in the script. `--action-timeout` covers clicks, fills and waits (default 15).
- **Blocking requests.** `page.route()` / `context.route()` in the script; inside `setup()` when the first load must already be blocked.

Without a script:

```bash
vitrine shot --url http://localhost:3000/cart/42 -t "Cart with three items" -c "The badge shows 3."
vitrine shot --url http://localhost:3000 -t "Header on a phone" --selector header --viewport 390x844
vitrine shot --url http://localhost:3000/pricing -t "Pricing page, whole length" --full
```

| Option | Use |
|---|---|
| `--selector CSS` | Only that element. Best for a component or a dialog |
| `--full` | The whole scrollable page |
| `--clip X,Y,W,H` | A fixed rectangle of the viewport |
| `--viewport 390x844` | Window size, default 1280x800. Use a phone size for a mobile view |
| `--widths 1440,400` | The same shot at each width (320 to 2560, four at most), side by side on the page under one title. A script runs once per width |
| `--profile DIR` | Keep the browser profile (login, cookies, local storage) between runs |
| `--storage-state FILE` | Start from a Playwright storage state. Not with `--profile` |
| `--nav-timeout SECONDS` | Page loads, default 45 |
| `--action-timeout SECONDS` | Clicks, fills and waits, default 15 |
| `--dry-run` | Run everything, publish nothing, keep the captures and list them |
| `--read-only` | Abort every request that is not GET, HEAD or OPTIONS, and list them after the run: for shared or live environments |
| `--wait MS` | Extra wait before the capture, for animations |
| `--scale 1` | Pixel density, default 2 |
| `--section NAME` | Groups the images under a heading on the page, such as "Before" or "After" |

## Files that already exist

```bash
vitrine add /path/to/shot.png -t "Cart header after the fix" -c "The status badge no longer wraps."
vitrine add before.png after.png \
  -t "Cart total before the fix" -t "Cart total after the fix" -c "The total row at the bottom."
```

With several files, give one `-t` per file, matched in order, and one `-c` per file or one for all. Any other count is refused and nothing is stored. For many files, or when chained commands are refused, use `vitrine batch` with a manifest (`vitrine` skill). Publishing needs no look at the image: pass the path.

## Titles and captions

- The title says what the image shows and in what state: "Cart total after removing a coupon". A file name, "Screenshot" or "After" is no title.
- The caption says what to look at: "The total row drops from 42.00 to 35.70."
- For a comparison, publish the pair with `--section Before` and `--section After`, the same title and the same viewport.
- Items still missing either are named on stderr after publishing. Fix them with `vitrine edit ID -t "..." -c "..."`.

## Making them useful

- Prefer `--selector` over a full window when one component is the point.
- When several steps matter, record a video with the `vitrine-record` skill and call `shot()` at the moments worth a still. Those stills show the page only, without the recording's pointer, marks or callouts.
- `--url` waits for the page to load and its first requests to settle (five seconds at most). After that the script waits for the element that proves the screen is ready.
- Success prints what was captured (`element …`, `full page`, or the window size). A selector that matches nothing fails and publishes nothing.
- The app must already be running. Browser setup is described in the `vitrine-record` skill.
