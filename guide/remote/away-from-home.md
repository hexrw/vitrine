---
title: Use Vitrine away from home
summary: Everything to set up once at home so your phone reaches your sessions from anywhere, and what to do when it does not.
section: Remote access
order: 805
keywords: [away from home, from anywhere, outside, on the go, travel, over the internet, mobile data, from work, from my phone, reach vitrine, remotely, leave the house, holiday]
---

Your sessions run on your Mac. Your phone, or another computer, can show and answer them from anywhere, over Tailscale, a private network between your own devices. Nothing is opened to the internet. Set it up once, at home.

## Set it up

1. Install Tailscale on the Mac and on the phone, and sign in to both with the same account.
2. On the Mac, open **Settings**, **Remote access** and turn on **Remote access** ([Turn on remote access](turn-on-remote-access.md)).
3. Press **Pair a device**, open the **Address** on the phone and type the code ([Pair a phone or another device](pair-a-device.md)).
4. Keep the Mac from going to sleep: in **Settings**, **Sessions**, set **Keep this Mac awake** to **While remote access is on** ([Keep this Mac awake](keep-this-mac-awake.md)). Leave a laptop plugged in with its lid open: a closed lid puts it to sleep whatever you set.
5. Try it before you leave: turn off the phone's Wi-Fi and open the address again.

## While you are away

- Open the address, or the [iPhone app](../iphone/the-iphone-app.md). **To do** lists what waits on you; **Sessions** has every session ([Vitrine on a phone](vitrine-on-a-phone.md)).
- The phone gets no notifications, but in the iPhone app while it is open ([how](../iphone/the-iphone-app.md#notifications)). So look at **To do** and the **Inbox** now and then.
- You can start, answer, prompt and stop sessions. A few things only the Mac does ([What a paired device can and cannot do](what-a-paired-device-can-do.md)).
- On mobile data, know that a page which rests fetches what you most likely open next, so that it opens at once. With data saving on, in a browser that tells pages so, such as Chrome, it fetches only what you open.
- To let sessions go on without you: [Leave a session to work alone](../sessions/leave-a-session-to-work-alone.md).

## What can go wrong

| What you see | What to do |
|---|---|
| The page does not open | Check that Tailscale is on in the phone. Then the Mac is most likely asleep, off or without internet: nothing on the phone can wake it ([When the Mac cannot be reached](when-the-mac-cannot-be-reached.md)) |
| The phone asks to be paired again | It was revoked, not used for 30 days, or paired 90 days ago. Only the Mac makes a new code |
| You lost the phone | Revoke it on the Mac ([Revoke a device](revoke-a-device.md)), and remove it in Tailscale's own admin console too |

## When the Mac cannot stay on

Install Vitrine on a computer that is always on, such as a server at home ([how, in the README](https://github.com/hexrw/vitrine#on-a-server)), and [link the two](link-two-computers.md). A session you started on the laptop can [move there](move-a-session.md) before you leave.
