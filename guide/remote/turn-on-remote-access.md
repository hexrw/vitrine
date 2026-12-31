---
title: Turn on remote access
summary: Let your paired phone or another device reach this Mac's Vitrine over your private Tailscale network.
section: Remote access
order: 810
keywords: [remote access, turn on, enable, from phone, away from desk, outside, tailscale, address, https, remote, use remotely]
---

Remote access is off until you turn it on, and only on the Mac. It uses Tailscale, so Vitrine is reachable only inside your own private network (your tailnet), never from the open internet.

## Before you start

- Tailscale is installed on the Mac, running, connected and signed in as you (not a tagged machine).
- The phone has the Tailscale app too, signed in with the same login.
- In the Tailscale admin console, under DNS, MagicDNS is on and HTTPS Certificates are enabled.

## Turn it on

1. On the Mac, open **Settings** and choose the **Remote access** group.
2. Turn on the **Remote access** switch.
3. The first time, **Before remote access goes on** explains that the Mac's remote name goes into public certificate logs (only the name; nothing outside your network can reach the Mac through it). Press **Turn on**. This is asked once.
4. Wait while it reads "Turning on…".

## What you see afterwards

- "On: paired devices reach this Mac at the address below."
- **Address**: the address devices open. The Mac's name shows large (`mac.example.ts.net`, what you type into the iPhone app), the full address under it (`https://mac.example.ts.net`), with **Copy** and a QR code to scan with the phone's camera or in the iPhone app.
- **Way in**: what serves the Mac, "Tailscale: running, HTTPS on".
- The Inbox says "Remote access was turned on", with where that was asked from. Only you can clear it, in the Inbox on the Mac. If you see it and did not turn it on, turn it off here; a Claude Code session is refused when it tries.
- While nothing keeps the Mac awake, a line says "This Mac will sleep when idle, and then it cannot be reached:" with a link to **Keep this Mac awake** ([Keep this Mac awake](keep-this-mac-awake.md)).

Next: [Pair a phone or another device](pair-a-device.md). The whole set-up in one place: [Use Vitrine away from home](away-from-home.md).

## If it does not turn on

**Remote access did not turn on** shows why, with what to do. The common ones:

| Vitrine says | What to do |
|---|---|
| "Tailscale is not installed on this Mac." | Follow the numbered steps under it: Tailscale here, the Tailscale app on the phone with the same login, then the switch and **Pair a device** |
| "Tailscale is not running or not connected on this Mac." | Open the Tailscale app and connect, then try again |
| "Tailscale is not signed in on this Mac." | Sign in from the Tailscale app, then try again |
| "This Mac has no name on your tailnet: MagicDNS is off." | Turn on MagicDNS in the Tailscale admin console (DNS) |
| "HTTPS certificates are not enabled for your tailnet." | Enable HTTPS Certificates in the Tailscale admin console (DNS) |
| "Tailscale already serves something else on this Mac's port 443; Vitrine does not take it over." | See what with `tailscale serve status`; remove it yourself if you no longer need it |
| "This Mac's port 443 is open to the internet through Tailscale Funnel." | Close it with `tailscale serve --https=443 off`; Vitrine never opens it to the internet |

If remote access was on and the Settings group says **Remote access went off by itself**, the line under it says why (for example Tailscale stopped serving the Mac, you signed in as someone else, or something else forwards to Vitrine's port), and the Inbox says it too. Fix that and turn it on again.

While it is on, Vitrine checks every 3 minutes that Tailscale forwards nothing else to it. It cannot see a forward you make another way, such as an SSH tunnel to its port: whoever reaches the other end of one counts as you at this Mac.
