---
title: A server and this computer
summary: Link two computers that each run Vitrine, such as a server and your laptop, and see in one place what the sessions of both are doing.
section: Remote access
order: 870
keywords: [what a link may do, look work host, link, link a computer, link two computers, linked computers, computers, server, two computers, second computer, second Mac, laptop, connect a server, pair a server, other computer, remote sessions, sessions on my server, unlink, end the link]
since: 2026-12
---

When Vitrine runs on two computers of yours, link them. Each then shows what the other's sessions are doing, live. A session stays on the computer it runs on and opens there, until you [move it](move-a-session.md). A new link only looks; you may let it do more.

## Before you start

- Vitrine runs on both computers, up to date.
- Both are on your private network, signed in as you. A server signed in with a tag instead cannot be linked yet: sign it in as yourself.
- Remote access is on at the computer to be reached, usually the server ([Turn on remote access](turn-on-remote-access.md)). With it on at both, each sees the other's sessions; with it on at one, only the other one sees anything.
- You need each computer's own page: codes are neither made nor typed on a paired device. For a server with no screen, run `ssh -L 4848:localhost:4747 server.example` on your laptop and open `http://localhost:4848` there while it runs.

## Link them

1. On the computer to be reached, open **Settings** and choose **Computers**.
2. Beside **Let another computer in**, press **Make a code**. A code of 8 letters and digits shows with the time it has left and the address to type. It works once, for 5 minutes.
3. On the other computer, open **Settings**, **Computers**. The palette (⌘K) has **Link a computer** too.
4. Under **Link a computer**, type the first one's **Address**, such as `https://server.example`, and the **Code**.
5. Press **Link**. The two try to reach each other, which can take 20 seconds.

## What you see afterwards

- "Linked with" and the computer's name, with who sees what: "You see its sessions here, and it sees yours." When it goes one way, it says why.
- Under **Linked computers**, on both, the other computer with its state and **Sessions there now**: each session's title, its state and what it waits for. They change as they change there.
- In the **Sessions** list, under your own, the same sessions below the other computer's name ("On office-server"). To see one computer's alone, open **View** over the list, then **Filters**, and choose it under **Computer**.
- The Inbox on both says "A computer was linked". If that was not you, end the link.

Press a session's title to open it on its own computer, in a new tab. The first time, that computer asks to pair this browser, as it does with any device ([Pair a phone or another device](pair-a-device.md)). There you read it, answer it and write to it as usual.

| State | What it means |
|---|---|
| **Live** | Its sessions show as they are now |
| **One way** | One of the two cannot reach the other, so only one sees sessions. The line under it says what to turn on |
| **Away** | It is off, asleep or off your network. Its last sessions stay, dimmed, with when it was last seen. It comes back by itself |
| **Refused** | It answers and does not let this one in. The line under it says why; most often, link the two again |

## What a link may do

Each computer decides what the other may do on it. In **Settings**, **Computers**, under **Linked computers**, choose it beside **What it may do here**:

| Choice | The other computer may |
|---|---|
| **Look** | See the titles of the sessions here, their states, what they wait for, and their project, branch and ticket. It reads no conversation, opens no file, answers nothing and changes nothing. Every link starts here |
| **Work** | Also read and answer the sessions here, and type into them. A prompt makes Claude run things, so this is close to a shell on this computer |
| **Host** | Also start sessions here and receive one that is [moved](move-a-session.md) |

A higher choice asks once and says what it adds; a lower one counts at once. You choose it on the computer itself; a paired phone only shows it. No choice gives the other computer the vault, the mailboxes, your logins, a backup or the settings of this computer. A Claude Code session can neither make a link nor see the linked computers.

Where both let each other **Work**, these are the same on both, whichever you change: your settings that are about you and not about the computer, your saved prompts, and your own groups in the Sessions list. When a session needs you, the computer you are at tells you, and the other one stays silent.

Not built yet: answering or prompting a session of the other computer from this one's pages. Press its title to open it there.

**What crossed the link**, under each computer, lists the last requests both ways. A computer that asks nothing for 30 days is let in no more; link it again.

## End a link

1. In **Settings**, **Computers**, press **End the link** beside the computer. A paired phone can do this too, for when a laptop is lost.
2. Confirm with **End the link**. The two stop seeing each other's sessions at once. No session stops, on either computer.

If it says "It could not be told: end the link there too, in its Settings under Computers.", the other computer was off or out of reach. Until you end the link there as well, or 30 days pass, that side still counts this one as linked.

A lost laptop may also be paired as a device: [revoke it](revoke-a-device.md) too.

## If it does not work

| You see | What to do |
|---|---|
| "Turn remote access on first: without it no other computer can reach this Mac." | Turn it on at this computer, then make the code |
| "That code does not work: it is wrong, used, or over 5 minutes old." | Check the code. If it ran out, make a new one |
| "Nothing answered at" the address | See that the other computer is awake, on your private network and has remote access on, and that the address is the one it shows |
| "What answers at" the address "is no Vitrine that can be linked." | Check the address, and update Vitrine there |
| "refused this computer before the code was looked at" | One of the two is signed in to the private network as somebody else, or with a tag. Sign it in as yourself |
| "Too many tries from this computer." | Wait as long as it says, then type the code again |
