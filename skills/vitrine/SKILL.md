---
name: vitrine
description: Use when the user mentions Vitrine or asks to be shown what a session did ("show me", "show this with vitrine", "why didn't you use vitrine"), or when work is finishing and something visual or checkable proves it - a UI change, a user flow, a generated document, a log extract, how a system fits together.
---

# Vitrine

Vitrine is the user's local board of Claude sessions. Each session has one page. The user opens it to see what the session did, so the page carries pictures and video first and very few words.

`vitrine` is a command on PATH. It writes straight to the store, picks the session up from `$CLAUDE_CODE_SESSION_ID`, and prints a `view:` URL after every change. Subagents share the parent's session id, so their items land on the same page.

## What to put on the page

| The work | Put this | How |
|---|---|---|
| A flow: click through, submit, navigate | Video | `vitrine-record` skill |
| A state: a screen, a component, before and after | Screenshot | `vitrine-screenshot` skill |
| How parts connect, a sequence, a data model | Mermaid diagram | `vitrine diagram` |
| Raw proof: log extract, PDF, CSV, HAR, test report | File | `vitrine add` |
| Where it lives: PR, ticket, deployed page, dashboard | Link | `vitrine link` |
| What changed and how it ended, in two or three sentences | Summary | `vitrine summary` |

## Commands

```bash
vitrine summary "The cart total now updates when a coupon is removed. Checked on a cart with three items."
vitrine set --ticket SHOP-152 --pr https://github.com/org/repo/pull/123
vitrine add report.pdf -t "Generated contract" -c "Page 3 has the new signature block."
vitrine add errors.log -t "API log during the failed save"
vitrine link https://staging.example.com/cart/42 -t "Cart on staging"
vitrine diagram flow.mmd -t "Coupon removal" -c "The dashed step is new."
printf 'sequenceDiagram\n  UI->>API: PATCH /cart/42\n  API-->>UI: 200\n' | vitrine diagram - -t "Save request"
vitrine note "Blocked on the staging database until the migration runs." -t "Open point"
vitrine add before.png -t "Cart total" --section Before
vitrine add after.png -t "Cart total" --section After
vitrine link https://staging.example.com/cart/42 -t "Cart on staging" --section Staging
vitrine ls            # this session's items with their ids and sections
vitrine rm 12 13      # remove items that are wrong or out of date
vitrine url           # this session's page, <base>/s/<session-id>
vitrine doctor        # check the install when something fails
```

`--section NAME` works on `add`, `shot`, `record`, `diagram`, `link` and `note`, and groups the item under that heading on the page. Use it for a "Before" / "After" pair, for what was checked on "Staging", and, once a page holds more than about eight items, for one section per area of the work ("Cart", "Checkout", "API"). A short page needs none. Screenshots taken by `shot()` inside a `record` or `shot` script land in the command's section.

Diagrams are drawn by Mermaid in the browser. The command does not check the syntax, so keep to plain `flowchart`, `sequenceDiagram`, `stateDiagram-v2` or `erDiagram` and quote labels that contain punctuation. In a sequence diagram `#` starts a comment and `;` ends a line, so leave both out of labels.

`vitrine add` detects the kind from the file: video, image, PDF, HTML page (shown in a frame), text and logs (shown inline), anything else as a download. Several files can go in one call.

## Making the page worth opening

- Give every item a title that says what it shows and a caption that says what to look at. The user reads them without the chat beside them.
- Attach the lines of a log that matter, saved to their own file. A whole multi-megabyte log is not proof of anything.
- Stored files are plain copies on disk. Leave out secrets: `.env` files, tokens, customer exports.
- Replace instead of piling up. When a fix changes the result, remove the stale item and add the new one.
- Publishing an image needs no look at it. Hand `vitrine` the path.
- End the reply with the `view:` URL.

## When it fails

| Message | Cause | Fix |
|---|---|---|
| `no session id` | Run outside Claude Code | Pass `--session <id>` |
| `server NOT reachable` in `vitrine doctor` | Server is down. Items are still stored | `vitrine serve`, or rerun `install.sh` in the Vitrine folder |
| `Playwright not found` or `No usable browser` | Vitrine's own browser is not set up | The user runs `vitrine setup-browser` once |
| Older images show no thumbnail on the board | Stored before thumbnails existed | `vitrine reindex` |
