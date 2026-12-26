---
title: A phone cannot connect
summary: What to check when a phone or other device cannot open Vitrine or cannot pair.
section: Troubleshooting
order: 1930
keywords: [phone cannot connect, cannot pair, pairing fails, code does not work, cannot reach your mac, phone not working, remote not working, iphone app not loading]
---

Go through these in order:

1. On the Mac, Settings, **Remote access**: is it on, with an **Address**? If not, [Turn on remote access](../remote/turn-on-remote-access.md).
2. On the phone: is Tailscale connected, signed in with the same account as the Mac?
3. Is the Mac awake, with Vitrine running?
4. Does the phone open exactly the **Address** Settings shows (`https://mac.example.ts.net`)?

## By what the phone shows

| The phone shows | Go to |
|---|---|
| A pairing screen, with a code refused | [Pair a phone or another device](../remote/pair-a-device.md#if-it-does-not-work) |
| **Cannot reach your Mac** (iPhone app) | [The iPhone app](../iphone/the-iphone-app.md#cannot-reach-your-mac) |
| **Vitrine did not answer** | Wake the Mac; check that Vitrine runs there (`vitrine doctor`) |
| The pairing screen again, after it worked before | The device was revoked, forgotten, unused for 30 days or paired 90 days ago: pair it again |
| Nothing loads at all | [When the Mac cannot be reached](../remote/when-the-mac-cannot-be-reached.md) |
