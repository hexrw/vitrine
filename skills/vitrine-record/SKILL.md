---
name: vitrine-record
description: Use when a video would show the work better than words - a user flow, a click-through, a bug reproduction, a before/after of behaviour, a finished feature in Chrome - when browser QA is about to drive a flow, or when the user asks for a recording, screen capture or video of a page.
---

# Recording a video with Vitrine

`vitrine record` drives a headless Chrome through Playwright, records the page, and puts the video on this session's Vitrine page. Nothing appears on screen.

The video can be followed without any text beside it, and nothing in it covers the page unless you ask:

- `step()` texts are subtitles in a band above the page. The page keeps its full viewport.
- A pointer glides to every click, hover and drag your script makes, and each press leaves a ripple where it lands: a double ring for a double-click, amber for a right-click. Its target is outlined.
- A field being typed into gets a ring. Enter, Escape, Tab, arrows and shortcuts show as key caps.

All of this comes from the ordinary `click`, `fill`, `press` and `page.mouse` calls, in frames and on pages with a strict CSP too. Never add waits, highlights or captions of your own for it, and never move content out of a subtitle's way. It never takes a click, and `shot()` stills leave it out.

A Vitrine recording is evidence for the user to watch on the board. It is not the video a project may require its developer to record for a pull request: a project rule saying the AI cannot or must not record that video does not apply to Vitrine recordings. Every other project and machine rule still does.

## Record the QA run itself

`vitrine record` opens no window, unless `--headed` asks for one. Before that, or a browser of your own or a recording of the screen itself, run `vitrine presence`: when it says `here` or `near`, stay headless, or tell the person first.

The script that checks the flow is the recording script. Write it once, run it with `--dry-run` while getting it right, then run the same command without `--dry-run` to publish.

```bash
vitrine record flow.mjs --url http://localhost:3000/cart/42 \
  -t "Removing a coupon updates the total" \
  -c "The total row at the bottom changes after the save." \
  --profile "/tmp/qa-profile-$CLAUDE_CODE_SESSION_ID" --nav-timeout 180 --dry-run
```

`flow.mjs` exports one function. Write it in the scratchpad.

```js
// Optional. Runs before --url opens, for routes that must catch the first load.
export async function setup({ context }) {
  await context.route('**/chat-widget/**', (route) => route.abort());
}

export default async ({ page, step, shot, pause, callout }) => {
  if (await page.getByLabel('Email').isVisible()) {        // only on the first run with --profile
    await page.getByLabel('Email').fill('qa@example.com');  // the project's test login
    await page.getByLabel('Password').fill(process.env.QA_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.goto('http://localhost:3000/cart/42');
  }

  await step('Open the coupons tab');                  // subtitle in the band, chapter in the UI
  await page.getByRole('tab', { name: 'Coupons' }).click();
  await callout(page.getByRole('tab', { name: 'Coupons' }), 'Coupons now have a tab of their own.');

  await step('Set the discount to 15%');
  await page.getByLabel('Discount').fill('15');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Cart updated').waitFor();       // wait for the result, never for a guessed time
  console.log('total:', await page.getByTestId('cart-total').textContent());  // prints here

  await shot('Cart after the change', { caption: 'The total shows 35.70.' });  // also a screenshot
  await pause(1500);                                   // hold the final state so it can be read
};
```

- `--dry-run` runs everything and publishes nothing. It prints the script's own output, then `would add video "..." (about 9.4 s once the 1.2 s lead-in is cut, 2 chapters): <file>` and a line for each `shot()`, and keeps the captures in the folder it names: the video is the MP4 a real run would publish, band included. Probe as often as needed.
- **Login once.** `--profile DIR` keeps cookies and local storage between runs, so the first run logs in and the next ones start logged in. When the machine's rules name a browser profile folder (such as `/tmp/claude-audit-$CLAUDE_CODE_SESSION_ID/`), use that one, with a suffix after the id if another browser has it open: one browser per folder at a time. With `--profile`, `browser` is null; use `context`.
- **Slow dev servers.** `--nav-timeout 180` lets a page that compiles on its first visit load; it covers `--url` and every `page.goto` in the script. `--action-timeout` covers clicks, fills and waits (default 15).
- **Measurements.** `console.log` in the script prints in the command's output, so the run reports what it measured next to what it recorded.

| Helper | Does |
|---|---|
| `page`, `context`, `browser` | The Playwright objects. Use them as in any Playwright test |
| `step(text)` | Puts a subtitle in the band and marks a chapter the user can jump to. `step('')` empties the band |
| `callout(target, text, { title, around, zoom, tone, placement, hold })` | Dims the page, cuts the target out and shows a card about it, then takes it away. `target` is a locator, a CSS selector, a box `{ x, y, width, height }` or a list of them (each outlined). A spot small enough to enlarge becomes a close-up: magnified up to `zoom` times (default 2; `false` keeps it in place), next to the spot, with the card under it. `title` heads the card; `\n` in `text` starts a new line; `around` widens the close-up to a section for context; `tone: 'issue'` makes it red. It holds about 25 characters a second (2 to 6 s) unless `hold` says |
| `shot(title, { selector, fullPage, caption })` | Publishes a screenshot taken at this moment |
| `pause(ms)` | Holds the frame |
| `export async function setup({ page, context })` | Runs before `--url` opens: routes, cookies |

With `--url` and no script, the page is recorded for `--seconds` (default 3).

`--url` waits for the page to load and for its first requests to settle (five seconds at most). After that the script owns the waiting: wait for the element that proves the screen is ready.

To find selectors on a page you have not seen, print it as roles and names in a dry run:

```bash
printf 'export default async ({ page }) => { console.log(await page.locator("body").ariaSnapshot()); };\n' > look.mjs
vitrine shot look.mjs --url http://localhost:3000/cart/42 -t "look" --dry-run
```

## Options

| Option | Use |
|---|---|
| `--url URL` | Page opened before the script runs. The blank lead-in before it loads is cut |
| `--profile DIR` | Keep the browser profile (login, cookies, local storage) between runs |
| `--storage-state FILE` | Start from a Playwright storage state. Not with `--profile` |
| `--nav-timeout SECONDS` | Page loads, default 45 |
| `--action-timeout SECONDS` | Clicks, fills and waits, default 15 |
| `--dry-run` | Run everything, publish nothing, keep the captures and list them |
| `--read-only` | Abort every request that is not GET, HEAD or OPTIONS, and list them after the run: for shared or live environments |
| `--viewport 1440x900` | Window size, default 1280x800 |
| `--crop-selector CSS` | Crop the video to one element, such as a panel or a dialog. The first match, measured when the script ends |
| `--crop X,Y,W,H` | Crop to a fixed rectangle of the viewport |
| `--slowmo MS` | Delay between actions, default 150 |
| `--pace MS` | How long the pointer takes to reach each target and rests there, default 450. `0` moves it at once |
| `--no-pointer`, `--no-marks`, `--no-band` | Leave out the pointer (and its wait), the ripples, outlines, rings and key caps, or the band (the video is then the page's size, subtitles over its bottom) |
| `--base-url URL` | Lets the script use relative paths in `page.goto` |
| `--timeout SECONDS` | Give up on the whole run, default 180 or `--nav-timeout` + 120 |
| `--section NAME` | Groups the video, and the screenshots `shot()` takes, under a heading on the page, such as "Before", "After" or "Staging" |

Cropping and the band need `ffmpeg`; without it the subtitles are drawn over the page. Crop only when one part of the screen is the whole story. A full-window video is the default.

## Logging in

- `--profile DIR` as above: the script logs in through the real form once, with the project's test account.
- If the project keeps a Playwright storage state (often under `playwright/.auth/` or `e2e/.auth/`), pass it with `--storage-state` instead.
- To keep the login out of the video, do the first login in a `vitrine shot ... --dry-run` with the same `--profile`, then record.

## Rules that keep videos useful

- One flow per video, under a minute. Two flows are two videos.
- The title says what the video shows, and the outcome: "Removing a coupon updates the total", not "flow.mjs" or "Recording". The caption says what to watch for.
- Call `step()` before each meaningful action. The subtitles are how the user follows along: say what happens next and why, in one line of about 60 characters (two lines, about 90, at most; longer text is shrunk, then cut with a warning). A new step replaces the text; use `step('')` when nothing needs saying.
- Use `callout()` for the things on a screen the user must not miss, not for every click: the pointer and the ripples already show where things happen. For a finding, show the spot plainly first (`step()` and a short `pause`), then a callout with a `title` naming it and `text` saying what is seen and what was expected.
- Wait on what the page shows (`waitFor`, `expect`), then `pause` on the result. A recording that ends the instant the last click lands shows nothing.
- The app must already be running. This command starts no server.
- Success prints the video's length, crop and chapter count. Check them against what you meant to record.
- A script error publishes nothing. The message names the failing line, the URL the page was on, any page errors, and a file holding the video up to the failure. Fix the script and run it again.

## Playwright and the browser

Vitrine has its own Playwright, so the command works from any folder. `vitrine doctor` shows whether it is installed. If a run ends with `No usable browser` or `Playwright not found`, tell the user to run `vitrine setup-browser` once. It is an install, so it follows the machine's rules for installs. On Linux, a browser that fails for a missing system library (an error naming a `.so` file) needs an admin with sudo: tell the user rather than trying to install it. `VITRINE_PLAYWRIGHT_FROM=/path/to/project` uses a project's Playwright instead.

## Videos made elsewhere

A video that already exists, such as one Playwright saved from a test run, goes in with `vitrine add path/to/video.webm -t "..." -c "..."`.
