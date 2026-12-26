---
title: Pair a phone or another device
summary: Pair a phone, a tablet or another computer with this Mac so it can use your sessions over your private network.
section: Remote access
order: 820
keywords: [pair, pairing, pair a device, pair phone, connect phone, connect my phone, link device, link phone, link iphone, add device, code, pairing code, QR, QR code, scan, iPhone, iPad, Android, tablet, mobile, use on phone]
---

Pairing lets one device reach this Mac's Vitrine at its remote address. You open the address on the device, make a code on the Mac and type it on the device. It takes a minute.

## Before you start

- Remote access is on: [Turn on remote access](turn-on-remote-access.md). Its address looks like `https://mac.example.ts.net`.
- The device has Tailscale installed and connected, signed in with the same Tailscale account as the Mac. Only your own login gets through.
- You are at the Mac. Only the Mac makes a code; a paired device cannot pair another.

## Pair it

1. On the Mac, open **Settings** (at the foot of the sidebar) and choose the **Remote access** group. The palette (⌘K) has **Pair a device** too.
2. Press **Pair a device**. A code of 8 letters and digits shows in its place, with the time it has left ("4:59 left"). It works once, for 5 minutes.
3. On the device, open the address shown above it under **Address**, such as `https://mac.example.ts.net`: scan its QR code with the phone's camera, which opens it in the browser, or type it into a browser. **Copy** copies the address, to send it to the device another way. With the iPhone app, press **Scan the code** on its first screen, or type the Mac's name shown large there (`mac.example.ts.net`) under **Your Mac's address**, then press **Connect** ([The iPhone app](../iphone/the-iphone-app.md)).
4. The device shows **Pair this device with your Mac**. Type the code from the Mac into **Code**. Upper or lower case, spaces and dashes do not matter.
5. Optionally type a **Name** for the device, such as "iPhone". Left empty, the browser's own name is used ("iPhone, Safari").
6. Press **Pair**.

## What you see afterwards

- The device opens Vitrine. A phone gets its own layout, with a bar at the bottom ([Vitrine on a phone](vitrine-on-a-phone.md)); a computer has the Mac's layout, in the simple view until you turn on **Advanced mode** there. It stays paired: closing the browser or the app keeps it paired.
- On the Mac, the device shows under **Paired devices** with when it was paired and last seen and until when it is let in, and the Inbox says "A device was paired" with its name and where it came from. If that was not you, [revoke it](revoke-a-device.md).
- On the device, Settings shows **This device** with **Forget this device**, and the Mac's own settings read **only on the Mac**.

## If it does not work

| You see | What to do |
|---|---|
| "That code does not work: it is wrong, used, or over 5 minutes old. Ask the Mac for a new one: Settings, Remote access, Pair a device." | Check the code and type it again. If it ran out, make a new one: once the Mac shows **New code**, press it (reloading Settings on the Mac brings back **Pair a device** at once). A new code replaces the old one |
| "The code ran out. Pair a device again for a new one." (on the Mac) | The 5 minutes passed. Press **New code** |
| "Too many tries from this device. Wait 10 seconds, then try again." | After five tries a device waits between tries, up to a minute. Wait as long as it says, check the code and try again |
| "2 wrong tries" beside the code (on the Mac) | Wrong codes were typed on a device while this one was live. If it was not you, see which machines are signed in to your Tailscale account; the code still works for your device |
| "The Mac did not answer. Check that it is awake and on your network, then try again." | Wake the Mac, check that Tailscale is connected on both, then press **Pair** again |
| The address does not open at all, or the iPhone app shows **Cannot reach your Mac** | See [When the Mac cannot be reached](when-the-mac-cannot-be-reached.md) |
| **Pair a device** says "Turn remote access on first." | [Turn on remote access](turn-on-remote-access.md), then pair |


## Next

- [What a paired device can and cannot do](what-a-paired-device-can-do.md)
- [What follows you between devices](what-follows-you.md)
- [Revoke a device](revoke-a-device.md) when you lose it or stop using it.
