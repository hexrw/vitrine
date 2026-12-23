---
title: When the Mac cannot be reached
summary: What to check when a paired phone or the iPhone app cannot open Vitrine on the Mac.
section: Remote access
order: 860
keywords: [cannot connect, cannot reach, not loading, offline, phone cannot connect, mac asleep, did not answer, no connection, timeout, tailscale off]
---

A device reaches the Mac only while the Mac is awake, Vitrine runs on it, remote access is on and both are connected to your tailnet.

## Check, in this order

1. The device's Tailscale (VPN) app is on and signed in with your account.
2. The Mac is awake. A sleeping Mac answers nothing; wake it. To keep it from sleeping when idle, set **Keep this Mac awake** ([Keep this Mac awake](keep-this-mac-awake.md)).
3. Remote access is on in the Mac's Settings, under **Remote access**. If it reads **Remote access went off by itself**, the line under it says why: fix that and turn it on again ([Turn on remote access](turn-on-remote-access.md)). Just after the Mac starts it may say that it waits for Tailscale to answer: it goes on again by itself, within 10 minutes, or says why not.
4. The address is right: the device opens exactly the **Address** Settings shows, such as `https://mac.example.ts.net`.
5. The device is still paired: if it shows **Pair this device with your Mac** again, it was revoked, forgotten, unused for 30 days or paired 90 days ago. Pair it again ([Pair a phone or another device](pair-a-device.md)).

## What the device shows

| You see | It means |
|---|---|
| **Vitrine did not answer** with **Try again** | The address answered but Vitrine did not. Check that the Mac is awake, then press **Try again** |
| "The Mac did not answer. Check that it is awake and on your network, then try again." | Pairing could not reach the Mac |
| **Cannot reach your Mac** (iPhone app) | The app could not load the page; it says why, tries again by itself, and offers **Try again** and **Change address** ([The iPhone app](../iphone/the-iphone-app.md)) |
| A page that loads but loses its connection | The device was revoked, or remote access was turned off |

The Mac cannot be woken from the phone: remote access works only while the Mac is awake. **Keep this Mac awake** stops idle sleep only: a closed lid or Sleep in the Apple menu still puts the Mac to sleep.
