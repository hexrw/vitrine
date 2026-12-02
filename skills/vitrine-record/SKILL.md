---
name: vitrine-record
description: Use when a video would show the work better than words - recording a user flow, a click-through, a bug reproduction, a before/after of behaviour, a demo of a finished feature in Chrome, or when the user asks for a recording, screen capture or video of a page.
---

# Recording a video with Vitrine

`vitrine record` drives a headless Chrome through Playwright, records the page, and puts the video on this session's Vitrine page. Nothing appears on screen. The video shows a pointer, click pulses and a caption bar, so it can be followed without any text beside it.

## The one command

```bash
vitrine record flow.mjs --url http://localhost:3000/cart/42 \
  -t "Removing a coupon updates the total" \
  -c "The total row at the bottom changes after the save."
```

`flow.mjs` exports one function. Write it in the scratchpad.

```js
export default async ({ page, step, shot, pause }) => {
  await step('Open the coupons tab');                  // caption in the video, chapter in the UI
  await page.getByRole('tab', { name: 'Coupons' }).click();

  await step('Set the discount to 15%');
  await page.getByLabel('Discount').fill('15');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Cart updated').waitFor();       // wait for the result, never for a guessed time

  await shot('Cart after the change');                 // also publishes a screenshot
  await pause(1500);                                   // hold the final state so it can be read
};
```

| Helper | Does |
|---|---|
| `page`, `context`, `browser` | The Playwright objects. Use them as in any Playwright test |
| `step(text)` | Shows a caption and marks a chapter the user can jump to |
| `shot(title, { selector, fullPage, caption })` | Publishes a screenshot taken at this moment |
| `pause(ms)` | Holds the frame |

With `--url` and no script, the page is recorded for `--seconds` (default 3).

`--url` waits for the page to load and for its first requests to settle (five seconds at most). After that the script owns the waiting: wait for the element that proves the screen is ready.

To find selectors on a page you have not seen, run a throwaway script that prints the page as roles and names, then delete the screenshot it publishes:

```bash
printf 'export default async ({ page }) => { console.log(await page.locator("body").ariaSnapshot()); };\n' > look.mjs
vitrine shot look.mjs --url http://localhost:3000/cart/42 -t "look"
```

## Options

| Option | Use |
|---|---|
| `--url URL` | Page opened before the script runs. The blank lead-in before it loads is cut |
| `--storage-state FILE` | A Playwright storage state, to start logged in |
| `--viewport 1440x900` | Window size, default 1280x800 |
| `--crop-selector CSS` | Crop the video to one element, such as a panel or a dialog. The first match is used, measured when the script ends |
| `--crop X,Y,W,H` | Crop to a fixed rectangle of the viewport |
| `--slowmo MS` | Delay between actions, default 150 |
| `--base-url URL` | Lets the script use relative paths in `page.goto` |
| `--timeout SECONDS` | Give up after this long, default 180 |
| `--section NAME` | Groups the video, and the screenshots `shot()` takes, under a heading on the page, such as "Before", "After" or "Staging" |

Cropping needs `ffmpeg`. Use it only when one part of the screen is the whole story. A full-window video is the default.

## Logging in

- If the project keeps a Playwright storage state (often under `playwright/.auth/` or `e2e/.auth/`), pass it with `--storage-state`.
- Otherwise log in at the top of the script through the real form, using the project's test account.
- To keep the login out of the video, run a first script that logs in and ends with `await context.storageState({ path: '/abs/path/state.json' })`, remove that video with `vitrine rm`, then record the real flow with `--storage-state`.

## Rules that keep videos useful

- One flow per video, under a minute. Two flows are two videos.
- Call `step()` before each meaningful action. The captions are how the user follows along.
- Wait on what the page shows (`waitFor`, `expect`), then `pause` on the result. A recording that ends the instant the last click lands shows nothing.
- The app must already be running. This command starts no server.
- Success prints the video's length, crop and chapter count. Check them against what you meant to record.
- A script error publishes nothing. The message names the failing line, the URL the page was on, any page errors, and a file holding the video up to the failure. Fix the script and run it again.

## Playwright and the browser

Vitrine has its own Playwright, so the command works from any folder. `vitrine doctor` shows whether it is installed. If a run ends with `No usable browser` or `Playwright not found`, tell the user to run `vitrine setup-browser` once (`--with-deps` on Linux). It is an install, so it follows the machine's rules for installs. `VITRINE_PLAYWRIGHT_FROM=/path/to/project` uses a project's Playwright instead.

## Videos made elsewhere

A video that already exists, such as one Playwright saved from a test run, goes in with `vitrine add path/to/video.webm -t "..."`.
