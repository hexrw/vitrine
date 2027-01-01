---
title: The iPhone app
summary: Vitrine's small iPhone and iPad app, which shows your Mac's Vitrine at its remote address.
section: The iPhone app
order: 910
keywords: [iphone app, ios, ipad, app, native app, notifications, notification on my phone, mac address, your mac's address, change address, cannot reach your mac, app store]
---

The iPhone app is a window onto your Mac's Vitrine: everything in it is the Mac's own page, reached over your private network. It keeps no sessions or data of its own. It needs remote access on and the phone paired, as a browser does.

## First start

1. Open the app. It asks for **Your Mac's address**, the address shown on the Mac in **Settings**, **Remote access**, under **Address**.
2. Press **Scan the code** and point the camera at the QR code beside the address: the app fills the address in and says whose it is. Or type the Mac's name shown large there, such as `mac.example.ts.net` (`https://` is added for you). If it is your Mac's name, press **Connect**.
3. The first time, the Mac's page asks to pair this phone: follow [Pair a phone or another device](../remote/pair-a-device.md) from step 4. The pairing is kept when the app closes.

The app then shows Vitrine in its phone layout, with a bar at the bottom ([Vitrine on a phone](../remote/vitrine-on-a-phone.md)).

The app asks to use the camera at the first scan; if you refused, press **Open Settings** to allow it, or type the address. A code that is not a Vitrine address says so, and the camera keeps looking.

If the address is refused, the app says why: for example "Only an https address works. Type the address the Mac shows." or "The address has no Mac name in it."

## Cannot reach your Mac

When the page does not load, the app shows **Cannot reach your Mac** with the reason in one line (such as "The Mac did not answer in time." or "This phone is not online.") and **Check that:**

- "The phone's VPN app is on."
- "The Mac is awake."
- "Remote access is on in the Mac's Settings."

It tries again by itself after a few seconds, then every 20 seconds while the app is open. Press **Try again** to try at once. A certificate problem is never skipped: the connection is stopped. More: [When the Mac cannot be reached](../remote/when-the-mac-cannot-be-reached.md).

## Change the address

- On **Cannot reach your Mac**, press **Change address**.
- Or in the iPhone's Settings app, under Vitrine: change "Mac's address", or turn on "Ask for the address again at next start".

Changing the address keeps the pairing. To unpair, use **Forget this device** in Vitrine's own Settings, on the phone.

## Notifications

The app can show what your Mac tells you while it is open: that a session asks you something, or is done, with the session's picture. A tap opens the session.

1. In the app open **Settings**, **Notifications**.
2. Turn on **Notifications in this app**. The phone asks once whether Vitrine may notify: allow it.
3. Press **Send a test notification** to see one.

They come beside the ones on the Mac, and say the same. Which kinds are told, and how much one says, is set on the Mac ([Notifications on your computer](../todo/notifications.md)). One about the session you have on the screen does not cover it, and one you answered on the Mac goes from the phone.

They come only while the app is open, and for a few moments after you leave it. Once the phone has stopped the app, or you closed it, none come, however much waits: that needs a service of Apple's the app does not have. So look at **To do** and the **Inbox** when you open it again. None has buttons: you answer on the session's page.

If you refused the phone's question, **Settings** in the app says so. Turn it on in the iPhone's Settings app, under Vitrine, Notifications.

## Links

Links to Vitrine stay in the app; links to other sites open in the phone's browser.

## Getting the app

It is not in the App Store: it is built with Xcode and put on the phone by cable. That is for developers: see `docs/ios.md` in the repository.
