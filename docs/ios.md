# The iPhone app

Vitrine on an iPhone or iPad, as an app. How to, step by step, and what to do when it does not work: [The iPhone app](../guide/iphone/the-iphone-app.md), [Pair a phone or another device](../guide/remote/pair-a-device.md).

## How it works

A small native shell for iPhone and iPad: one screen that is Apple's web view (WKWebView) showing the Vitrine that runs on your Mac, reached over your private network at its HTTPS address ([remote.md](remote.md)). It holds no server, no store and no copy of any session; everything you see is the Mac's page, with the pairing cookie the page sets. It needs remote access on and the device paired, as the browser does.

What it adds over Safari: its own icon and name, a first screen that asks for the Mac's address, links to other sites opened in the system browser, a native "Cannot reach your Mac" screen that tries again by itself, and notifications while it is open.

## Layout

| Path | Holds |
|---|---|
| `ios/VitrineKit/` | A Swift package, Foundation only: every rule as pure code, tested on the Mac with `swift test`. The address rules (`ServerAddress.swift`), the navigation rule (`NavigationRule.swift`), what opens at start, the retry timing, why a load failed, the user agent (`Screens.swift`), what the page may ask and what it hears (`NativeMessage.swift`), every word the native screens show (`Words.swift`) |
| `ios/App/` | The app: the SwiftUI app and its two native screens (`Screens.swift`), the scanner of the address's QR code (`AddressScanner.swift`), what is shown and the retry (`AppModel.swift`), the web view, its delegates and its one message handler (`WebController.swift`), the system's notifications (`Notices.swift`), `Info.plist`, the asset catalog (icon, accent colour, launch colour), `Settings.bundle` |
| `ios/project.yml` | XcodeGen's description of the project: one app target `Vitrine` for iPhone and iPad, iOS 17.0 and later, Swift 6, depending on the local package |
| `ios/Config.xcconfig` | The placeholder bundle identifier `app.vitrine.ios`; includes `ios/Local.xcconfig` when it exists |

Not tracked: `ios/Vitrine.xcodeproj` (generated), `ios/Local.xcconfig` (yours), `ios/build/`, `.build/`.

## What it does

**First start.** One field, "Your Mac's address", with Connect. The address the Mac shows in Settings, Remote access (`https://mac.example.ts.net`) is what goes in. The rules: trimmed; `https://` added when no scheme is typed; only `https`; no user or password; the path, query and fragment dropped (the origin is kept); a host required; a port from 1 to 65535 allowed (443 dropped); the host in plain ASCII letters, digits, hyphens and dots. An internationalised host (`mäc…` or `xn--…`) or any other odd one is refused in plain words rather than guessed at. The accepted origin is kept in `UserDefaults` (`serverAddress`).

**Scan the code.** A button under the field reads the QR code Settings shows (VisionKit's `DataScannerViewController`, iOS 16 and an A12 chip or later; hidden where it is not supported or there is no camera). The code holds the address alone, never a pairing code. Its text goes through `ServerAddress.scanned`: the typed address's own check (`parse`), and on top of it a path, a query, a fragment or a one-word text without `https://` is refused. A refused code says so in words ("This code is not a Vitrine address...") and scanning goes on. An accepted one closes the camera and is put in the field, with "The code is for mac.example.ts.net. If that is your Mac, press Connect." under it: nothing is loaded or saved from a scan until Connect is pressed, because the bare address of any other https site has the same form and only its name tells it apart. Connect then does what it does for a typed address, and the page's own pairing follows. With the camera refused the screen says so and offers Open Settings; typing still works.

**The web view.** The default persistent website data store, so the pairing cookie survives restarts; JavaScript on; back and forward swipes; inline media; ` VitrineApp/<version>` after WebKit's own application name in the user agent. It stays inside the safe areas, on the system's grouped background (`#f2f2f7` light, black dark, as the page's theme colour). Its scroll view does not bounce: the page never scrolls the document on a phone, only its own region (docs/web.md, "On a phone"), so a drag never pulls the whole page; the boxes inside the page scroll and stop at their ends as in Safari, and the keyboard makes room as before. JavaScript alerts, confirms and prompts show as native alerts. File inputs work as in Safari (camera, photo library, files); the three usage strings are in `Info.plist`. When the web content process dies, or the app comes back to the front with nothing on the page, it loads the address again.

**Which link goes where** (`NavigationRule`):

| Link | Main frame or a new window | A frame inside the page |
|---|---|---|
| `https` on the saved origin | loads in the app | loads |
| any other `https` or `http` | the system browser | loads |
| `mailto:`, `tel:` | the system | the system |
| `about:`, `blob:`, `data:` | refused | loads |
| anything else | refused | refused |

A new window (`target=_blank`, `window.open`) follows the main frame's rule; on the saved origin it loads in place.

**Cannot reach your Mac.** Shown when the main frame fails to load: no network, the name not found, a timeout, a refused or lost connection, a certificate problem, or the private network's proxy answering 502, 503 or 504 for a Vitrine that does not. It says why in one line, what to check (the phone's VPN app is on; the Mac is awake; Remote access is on in the Mac's Settings), Try again and Change address. It tries again by itself after 3, 6 and 12 seconds, then every 20, only while the app is in front. A certificate problem is never bypassed: the app has no authentication-challenge handler, so WebKit's own check stands and the load fails.

**Notifications.** The page hears of each over its live updates ([notifications.md](notifications.md#by-which-way)) and has the app show it, with the system's own `UNUserNotificationCenter`:

- **The right to** is asked for when the person turns on Notifications in this app in Settings, never at the first start. The phone asks once; after a No only its Settings app changes it, and the page says so.
- **The picture** is fetched by the app from the Mac and attached. It asks as the web view does, with the pairing cookie read from the web view's own store (`WKWebsiteDataStore`), through a session that keeps nothing on disk and follows no redirect. Without an answer in 4 seconds the notification comes without it.
- **The session** is the thread, so that its notifications stack. The identifier is the session and the kind, so that a newer one takes the older one's place.
- **In front,** the app shows a banner unless the page says that the session on the screen is the one it is about.
- **A tap** opens its page. One that starts the app waits until the page says that it listens; one from another Mac than the app is now for opens the app alone.
- **Left,** the app asks the phone for the time it gives an app that was left (`beginBackgroundTask`, about half a minute at most), and the web view is told not to rest meanwhile (`inactiveSchedulingPolicy`). The phone decides how much of that the page gets. What was answered while the app stood still is taken back as the page shows again.
- **Not there:** anything while the app is closed or stopped, which takes Apple's push service and the paid developer programme; time-sensitive ones, which take an entitlement; buttons to answer.

**Changing the address.** Change address on that screen, or in the Settings app, Vitrine: "Mac's address" (the same defaults key, read with the same rules when the app next comes to the front) and "Ask for the address again at next start". Changing the address clears nothing else; Forget this device stays the page's own action.

## What the page and the app say to each other

The whole contract. The page's side is `web/src/lib/phone-shell.ts`, the app's `ios/VitrineKit/Sources/VitrineKit/NativeMessage.swift`; a test of the page's compares the names and the limits of both. In a browser, and in an app from before, there is none of it and the page does without.

**That the app is there.** Before the page's own scripts the app runs one line in the main frame: `window.__VITRINE_NATIVE__ = { version: 1, can: ['notify'] }`. A new ability is a new word in `can`.

**From the page,** by the one message handler, `window.webkit.messageHandlers.vitrineNative.postMessage(…)`:

| Message | The app |
|---|---|
| `{kind: 'notify', id, title, subtitle, body, thread, replaces, urgent, sound, picture, where, onScreen}` | shows a notification |
| `{kind: 'permission', ask}` | answers how the phone stands to them; with `ask: true` after the phone has asked the person, if it still may. The first one also says that the page listens |
| `{kind: 'clear', id}` | takes back the notification with that `id`, if it still shows |

| Part of `notify` | Type and most UTF-16 units |
|---|---|
| `id`, `thread`, `replaces` | text, 1 to 300: the notification's own, the session's, the word a newer one replaces it by |
| `title` | text, 1 to 200 |
| `subtitle`, `body` | text, up to 200 and 1000, may be empty |
| `urgent`, `sound`, `onScreen` | true or false: it waits for an answer; with the phone's sound; the page shows that very session |
| `picture` | a path of 500 at most, of the form `/api/sessions/<id>/icon.png`, or null |
| `where` | a path of 500 at most: where a tap goes |

**From the app,** by one event on the window, `vitrine-native`, whose `detail` is:

| `detail` | When |
|---|---|
| `{kind: 'permission', state}`, `state` being `allowed`, `denied` or `not-asked` | after each `permission` |
| `{kind: 'opened', where}` | a notification was tapped; the page goes there |

**What the app refuses.** It hears only the main frame of a page on the saved origin (scheme, host and port, as WebKit gives them, not as the message says), so neither another site nor a frame or a sandboxed file inside the page. A message with a part missing, of another type or too long is dropped whole, and so is one of another kind. A path that leads off the origin (`//host`, `\`, a space, a control character) is none. Nothing in a message is run as a script, and the only address the app itself asks for is a session's picture. The page checks what it hears the same way: a place that is not a path of its own is not gone to.

## Build it

Needs Xcode 26 and XcodeGen (`brew install xcodegen`). With more than one Xcode, put `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` (the one you mean) in front of each command instead of switching the selected one.

```sh
cd ios/VitrineKit && swift test        # the rules
cd ios && xcodegen generate            # writes Vitrine.xcodeproj; run again after changing project.yml or adding files
open ios/Vitrine.xcodeproj             # or build from the command line, below
```

**The iOS platform component.** Xcode 26 builds for a device destination, and compiles any iOS asset catalog, only with the iOS platform installed (Xcode, Settings, Components; or `xcodebuild -downloadPlatform iOS`, about 8 GB). Without it, `-destination 'generic/platform=iOS'` answers "iOS 26.5 is not installed" and `actool` "No available simulator runtimes". A compile-only check that needs neither leaves the asset catalog out:

```sh
cd ios && xcodebuild -project Vitrine.xcodeproj -target Vitrine -configuration Debug -sdk iphoneos \
  SYMROOT=$PWD/build/Products OBJROOT=$PWD/build/Intermediates \
  CODE_SIGNING_ALLOWED=NO EXCLUDED_SOURCE_FILE_NAMES=Assets.xcassets build
```

For the simulator, with its platform installed and no signing:

```sh
cd ios && xcodegen generate && xcodebuild -project Vitrine.xcodeproj -scheme Vitrine \
  -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build
```

Where Xcode accepts the device destination and only `actool` fails, the same two settings work with `-scheme Vitrine -destination 'generic/platform=iOS'` too. Neither command compiles the UI tests.

**Your team and bundle identifier.** Create `ios/Local.xcconfig` (git ignores it):

```
DEVELOPMENT_TEAM = <your team identifier>
PRODUCT_BUNDLE_IDENTIFIER = com.example.vitrine
```

The team identifier is in Xcode, Settings, Accounts, your team (or developer.apple.com, Membership). The bundle identifier must be one no one else has registered; `app.vitrine.ios` is only a placeholder. Run `xcodegen generate` again after creating the file.

## Put it on a phone

By cable from Xcode: connect the phone, trust the Mac on it, turn on Developer Mode on the phone (Settings, Privacy & Security, Developer Mode; it restarts), choose the phone as the destination and Run. With a free account, the first start is refused until you trust your developer certificate on the phone (Settings, General, VPN & Device Management).

From the command line (the phone connected, the iOS platform installed):

```sh
xcrun devicectl list devices                                  # the phone's identifier
cd ios && xcodebuild -project Vitrine.xcodeproj -scheme Vitrine -configuration Debug \
  -destination 'id=<device identifier>' -derivedDataPath build -allowProvisioningUpdates build
xcrun devicectl device install app --device <device identifier> build/Build/Products/Debug-iphoneos/Vitrine.app
xcrun devicectl device process launch --device <device identifier> <your bundle identifier>
```

`-allowProvisioningUpdates` lets Xcode register the phone and make the development profile with the account signed in to Xcode.

**What signing means.** With a free Apple account (a Personal Team), the profile lasts 7 days: after that the app no longer opens until you build and install it again; at most 3 such apps per device. With the paid Apple Developer Program, a development profile lasts a year, and TestFlight becomes possible. Either way the app's own data (the address, the cookie) stays as long as the app is not deleted.

## Try the scan on a phone

The simulator has no camera, so the scan is tried by hand on a real phone, with Remote access on. Five minutes:

1. **The camera's question.** On a freshly installed app, press Scan the code. The phone asks to use the camera, with the text from `Info.plist`; press Allow. The camera opens at once, in a sheet titled "Scan the code", with "Point the camera at the code on the Mac, in Settings, Remote access." It must not show "Vitrine may not use the camera" right after Allow.
2. **A wrong code.** Point it at the code of a web page (an address with something after the host) or of a Wi-Fi network. The line changes to "This code is not a Vitrine address..." and the camera stays open.
3. **A good code.** Without closing the camera, point it at the code in Settings, Remote access. The sheet closes, the field holds the Mac's address, and the line under it names the Mac. Nothing has loaded yet. Press Connect: the Mac's page opens, asking to pair if this phone is not paired.
4. **A code for another host.** Change the address back to the first screen (the Settings app, Vitrine, "Ask for the address again at next start", then close and open the app). Scan a code that holds only `https://example.com` (any QR code maker gives one). The line says "The code is for example.com. If that is your Mac, press Connect." and nothing loads. Do not press Connect.
5. **Typing instead.** In the Settings app, turn Vitrine's Camera off and open the app again. Press Scan the code: "Vitrine may not use the camera..." shows in red with Open Settings, which opens Vitrine's page there. Type the Mac's name in the field and press Connect: it connects without the camera.

Also worth a look: Cancel closes the camera, and going to the home screen while it is open and coming back shows the address screen, not a frozen picture.

## Try the notifications on a phone

With the phone paired and a session that works on the Mac. The simulator does for all but step 5.

1. **Settings**, **Notifications**: **Notifications in this app** is off, and the phone has asked nothing so far. Turn it on: the phone asks. Allow. The line says "On: the phone lets Vitrine notify."
2. **Send a test notification**: a banner with the newest session's picture at its right. Tap it: the session's page opens.
3. Have a session ask something while another page is open on the phone: a banner. Have it ask again with its page open: none.
4. Answer on the Mac: the notification goes from the phone's list.
5. Go to the home screen and have a session ask at once: it still comes. After a minute or so none do. Open the app again: the page is up to date, and what was answered is gone from the list.
6. Close the app, tap a notification that is still in the list: the app starts and opens that session.
7. The phone's Settings app, Vitrine, Notifications off, and back in the app: the line says so.

## Not built

Notifications while the app is closed (Apple's push service), buttons on them, Face ID, the share sheet, downloads of files from the page and the app's own pairing (the page's pairing screen is used). The server reads ` VitrineApp/` in the user agent only to say where the owner wrote a message from ([sent-from.md](sent-from.md)).
