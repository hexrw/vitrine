# System notifications

What the computer tells the person while they do something else, each like the session it is about. For the person: [Notifications on your computer](../guide/todo/notifications.md). What comes into the Inbox is another thing ([inbox.md](inbox.md)); some of it can be told this way too.

## Where it is

| Part | What it does |
|---|---|
| `src/core/notices.ts` | The one description (`SystemNotice`) of what happened: title, kind and project, text, picture, group, sound, where a click goes, buttons; what a request may offer (`offerOf`) and what a press answers (`answerOf`). Pure |
| `src/core/notice-way.ts` | `wayOf`: by which way one goes. Pure |
| `src/shared/notice-kinds.ts` | The groups of kinds the setting `notifyKinds` turns on and off, and the Inbox kinds each tells |
| `src/server/notices.ts` | Finds what is new, sends it, hands it to the page that claims it, answers a press |
| `src/server/notice-sender.ts` | The server's own way: `terminal-notifier`, `osascript`, `notify-send` |
| `src/server/notice-routes.ts` | A page's claim, and the test from Settings; what a phone reads |
| `src/core/session-picture.ts` | The session's mark as a PNG ([icons.md](icons.md#as-a-picture)) |
| `src/server/desktop-lease.ts` | Whether the desktop app notifies, and whether the session daemon may |
| `desktop/src-tauri/src/notices.rs`, `notices_mac.rs`, `notices_linux.rs`, `notifying.rs` | The app's side ([desktop.md](desktop.md)) |
| `web/src/lib/system-notice.ts`, `web/src/features/terminal/notifier.tsx` | The page's side |
| `web/src/lib/phone-shell.ts`, `web/src/features/terminal/phone-notifier.tsx` | The page's side in the iPhone app ([ios.md](ios.md#what-the-page-and-the-app-say-to-each-other)) |
| `web/src/features/settings/notifications-section.tsx` | The rows of Settings, Notifications that are no plain setting |

## What is told

- **A session Vitrine runs that asks**: a question, a permission, a plan, a dialog of Claude Code's own. New is one that did not ask the same at the look before. One with no request held yet is told at the look after, as the request comes a moment later and says what is asked.
- **A turn that ended** after 45 seconds or more, with the line that sums up its last message (`resultLine`), or that it may have stopped before the end.
- **What nobody answered**, once more (`src/server/unanswered.ts`), with the buttons the first one had, and **what waits on a linked computer** (`src/server/link/notices.ts`).
- **An Inbox notification** of a kind in `notifyKinds` that did not arrive read. By default only a blocker ([blocked.md](blocked.md)). A kind turned on is told from the next look on, not what came before. One a session sent carries that session's name and picture, whatever it is about; a click opens what it is about.

A look every 5 seconds, and one second after something changed on this server. A look that finds the store, the daemon's list and the held requests as they were ends there. The first look tells nothing: what asked before was told before. One per session in 30 seconds and six a minute; a question they hold back comes at a later look, a finished turn does not. None through a page or the server for a session whose terminal somebody typed in during the last 10 seconds.

## By which way

One event, one notification, on one way (`wayOf`):

1. None when System notifications or its kind is off.
2. None here while a linked computer tells it ([computers.md](computers.md#one-notification)).
3. The desktop app while it holds the lease.
4. A page: the stream says `notice` with an id to the open pages, and those with Browser notifications on and allowed answer `POST /api/notices/:id/claim`. The first gets it and shows it. The page in front asks at once and the others after 250 ms, so that one that shows the very session can take it and show nothing.
5. The server itself, also when no page has claimed it in 3 seconds.

**The phones with the iPhone app open** are told beside that way (`phonesToo`), as the person holding one has left this computer: when notifications and the kind are on, a page is open and nobody types in the session's terminal; also when a linked computer or an older desktop app tells it here. The stream says `phone-notice` with an id to every page, and the page in the app reads it with `GET /api/phone-notices/:id`, which takes it from nobody. Once what it asked is answered, the stream says the same with `over: true` and the app takes it back. Which page shows one by which way is `wayHere`: the app around it, the browser here, or none. A test from this computer's Settings goes to no phone; the app's own is `GET /api/phone-notices/test`.

**The session daemon** sends plain ones of its own, for when no server runs. It reads the row `sessionNotifications` in the store at each, whatever build it is, and a server that runs writes `false` there (`DesktopLease`, `tells`), and the owner's switch as it stops. After a server that was killed outright it stays silent until one runs again.

**An older desktop app** takes its lease without `notices: true`. It works out its own from `asking`, `working` and `resting`, as before, and the server sends only what such an app does not know. A newer app beside an older server does the same.

## What each way can show

| | App on a Mac | App on Linux | Page | `terminal-notifier` | `osascript` | `notify-send` | iPhone app |
|---|---|---|---|---|---|---|---|
| Second line | yes | in the text | in the text | yes | yes | in the text | yes |
| Picture | attachment | `image-path`, where the desktop draws one | `icon`; Safari shows its own | `-contentImage` | no | `--icon` | attachment |
| Stacks by session | `threadIdentifier` | no | no | no | no | no | `threadIdentifier` |
| A newer one replaces | its identifier | no: the older one is closed when answered | `tag` | `-group` | no | no | its identifier |
| Taken back when answered | yes | yes | no | no | no | no | yes, at the latest when the app is opened again |
| Click | the session's page | the same | the same | `-open` | Script Editor | no | the session's page |
| Buttons | yes | Open | no: they need a service worker, and there is none | no | no | no | no |
| Sound | the system's | no | the browser's | yes | yes | no | the phone's |
| Comes with it closed | no | no | no | yes | yes | yes | no: that takes Apple's push service |

Time-sensitive, which passes a Focus, takes an entitlement of Apple's, so none asks for it.

## A press

The server decides which buttons one has as it makes it: **Allow once** and **Deny** where `wholeOf` (`src/core/desktop.ts`) finds all that is asked on one short line and the notification shows that line letter by letter (`isWhole` in `src/core/redact.ts`: nothing cut, folded, left out or unseen; the Inbox's Allow of a declined prompt goes by the same rule); a single question's choices when there are two to four of at most 40 characters; else **Reply** for a single question that stands in it whole. None with `notificationAnswers` off or `notificationsHide` on, and none through any way but the app on a Mac, where a press can only be the person's.

`POST /api/desktop/notices/:id/press` `{action, text, shows}`, with the app's proof, answers by `ChatLive.respond`, the way of the card. Nothing is sent, and the answer is 409, when the notification is not known, had no such button, or when the request it was made for is not the one that is asked, word for word as it showed it; the app then opens the session's page.

**What ties a press to what was read.** `shows` is the server's name for the request and the words shown, made with a key of its own at each start; the app sends back the one of the notification that was pressed. A notification's id is never given to a second request, and one that tells again keeps the request it told of. For the app `replaces` ends with `shows`, so that a newer request never stands under the name of an older one that may still be on the screen. An app that does not send `shows` is answered for by the id.

## Who may

| Route | The owner's page here | A session | A paired device | A linked computer |
|---|---|---|---|---|
| `GET /api/sessions/:id/icon.png` | yes | yes | yes | from Work on, as the session |
| `POST /api/notices/:id/claim`, `/api/notices/test` | yes | no: it could keep one from the owner | no | never |
| `GET /api/phone-notices/:id`, `/api/phone-notices/test` | no | no | yes | never |
| `notices` in `GET /api/desktop/status`, `POST /api/desktop/notices/:id/press` | the app alone, with its proof | no | no | never |

## Add a kind

Of the Inbox: its kind in a group of `NOTICE_GROUPS`, off. Another: a case in `NoticeKind` and `whatOf`, a group, and one call of `SystemNotices.tell` where it happens.

## Tests

`tests/notices.test.ts` (the description, the answers, the way, the kinds), `tests/system-notices.test.ts` (what is new, the limits, each way, each refusal), `tests/notice-routes.test.ts`, `tests/notice-sender.test.ts`, `tests/session-picture.test.ts`, `tests/desktop-lease.test.ts`, `web/src/lib/system-notice.test.ts`, `web/src/lib/phone-shell.test.ts` (the page's words to the iPhone app, and the picker), `tests/e2e/notifications.e2e.ts`, `tests/e2e/phone-notices.e2e.ts`; the iPhone app's in `ios/VitrineKit/Tests/`, the desktop app's in `notices.rs` and `service.rs`. By hand: **Send a test notification**.
