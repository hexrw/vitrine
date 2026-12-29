---
title: Open Vitrine in its own window
summary: Add the desktop app, a window of its own for Vitrine, with what waits on you in the menu bar, a panel you open from any program with a shortcut, notifications you can answer, and a session's folder in your own editor or terminal.
section: Start here
order: 120
keywords: [desktop app, quick capture, capture, applescript, osascript, jxa, shortcuts, automation, script, d-bus, dbus, saved action, native app, mac app, linux app, own window, dock, launcher, without a browser, vitrine is not running, start vitrine, close window, quit, menu bar, tray icon, badge, number, needs you panel, floating panel, shortcut, hotkey, global shortcut, wayland, vitrine link, deep link, notifications, notify, allow, deny, turn on notifications, system settings, focus, open in editor, open in vs code, open in zed, open in terminal, show in finder, reveal, file manager, open folder, start at login, autostart, session opens a page, open url, open browser, allow list, let a session open, vitrine system, drop a file, drag and drop, file path, screenshot, picture of a window, screen recording, proposed action, propose]
since: 2026-12
---

The desktop app is a window onto the Vitrine that already runs on this computer. It shows the same pages as the browser, and you can use both at once. Your sessions do not depend on it: they keep running when you close or quit it.

## Add it

It is built on your own computer, so it needs Rust and, on a Mac, Apple's Command Line Tools. On Linux it needs a C compiler, WebKitGTK 4.1 and the library for tray icons; on Ubuntu or Debian, `sudo apt install build-essential libwebkit2gtk-4.1-dev libayatana-appindicator3-dev` installs them.

1. In Vitrine's folder, run `./install.sh --desktop`. The first build takes several minutes.
2. If it says something is missing, run the command it prints for it, then `./install.sh --desktop` again. The rest of Vitrine is installed either way.
3. Open Vitrine from Applications, or from your launcher on Linux. It opens on **Sessions**.

Later updates with `./install.sh` keep the app up to date. Quit it and open it again to use the new one.

## Use it

- Closing the window hides it, and Vitrine stays in the menu bar. Choose "Open Vitrine" there to bring it back, or click the icon in the Dock on a Mac. "Quit Vitrine" in the same menu ends the app; your sessions go on.
- ⌘R loads the page again, ⌘[ goes back and ⌘] goes forward (on a Mac).
- A link to another site opens in your browser. A download goes to your Downloads folder.
- A page a session made may show something from another site. The app leaves that part empty; open the page in your browser to see it.

## See what waits on you in the menu bar

Vitrine's icon sits in the menu bar (the tray on Linux). The number beside it is how many things wait on you, the same as **Needs you** in the app; on a Mac the Dock's icon shows it too. Click the icon for the menu:

- The sessions that ask now, each with what it asks. Click one to open it.
- What else waits, as "more in To do". It opens **To do**.
- The sessions at work.
- Under "Actions", the first five of the actions you saved. Click one to run it.
- "Needs you panel", "Open Vitrine" and "Quit Vitrine".

If your Linux desktop shows no tray icons (GNOME needs its AppIndicator extension), open Vitrine from your launcher again to bring its window back.

## Answer from any program

1. Press Ctrl+Option+Space (Ctrl+Alt+Space on Linux), whatever program you are in. A small panel opens near the top of the screen with what waits on you.
2. Answer it there.
3. Press the same keys again or Escape, or click elsewhere, to hide the panel. The program you came from has the keyboard again.

To use other keys, open **Settings**, **Desktop app**, click the field of **Shortcut for the needs-you panel** and press the new combination. The app takes it over within 15 seconds. **Reset** goes back to the usual one.

The panel opens only when you ask for it. If another program already uses the keys, the menu shows none beside "Needs you panel" and says so in the line under it. Choose other keys, or open the panel from the menu.

On Linux with Wayland no app can have a shortcut of its own. In your desktop's keyboard settings, add one that runs `xdg-open vitrine://panel`.

## Write a prompt from any program

1. Press Ctrl+Option+N (Ctrl+Alt+N on Linux). A small box opens near the top of the screen. "Quick capture" in the menu bar opens it too.
2. Type what should be done. **Send to** says where it goes: the Master, or a new session in one of the folders you used lately.
3. Press Enter. The box goes away and the program you came from has the keyboard again.

Shift+Enter starts a new line. Escape hides the box and keeps what you typed for the next time.

In **Settings**, **Desktop app**, **Shortcut for quick capture** changes the keys, and **Quick capture sends to** what is chosen first. On Linux with Wayland, add a shortcut in your desktop's keyboard settings that runs `xdg-open vitrine://capture`.

## Get notifications you can answer

While the app runs, it tells you when a session Vitrine runs needs you, or finishes a turn after working a while.

1. In the app's window, open **Settings**, **Desktop app**. Under **Notifications from the desktop app**, press **Turn on**.
2. On a Mac, allow Vitrine's notifications when the system asks. On Linux nothing asks: they are on as soon as the app runs.

Then:

- Click a notification to open the session.
- On a Mac, one about a permission has "Allow", "Deny" and "Open" when all it asks fits in it: a command, an address or a file to read. "Allow" and "Deny" answer the session, and you stay in the program you are in. When a session asks to open something on your screen, "Allow" is for this once. On a locked Mac, "Allow" asks you to unlock it first.
- On Linux none has "Allow" or "Deny", since another program could press them there. Click it and answer in Vitrine.
- A change to a file has no buttons, as the notification cannot show the change. Neither has a longer command, one that cannot be taken back (such as deleting a folder), a question or a plan. Click it and answer on the session's page.
- If the session asks something else by the time you press, nothing is answered, and its page opens.
- You get none for a session whose page is in front of you, at most one per session in 30 seconds, and at most six a minute. When you answer elsewhere, the notification goes away.

When you quit the app, or never turn its notifications on, the ones you had before go on: they come from Vitrine itself, without the buttons.

If others can see your screen, turn on **Hide what a session asks** there: a notification then names the session alone. To get none at all, turn off **System notifications** in **Settings**, **Sessions**.

If you pressed "Don't Allow", Vitrine cannot ask again. On a Mac, open System Settings, Notifications, choose Vitrine and turn them on there.

## Open a session's folder in your own programs

In the app, a session's menu (right-click its row, or its "more" button) has these under **Open elsewhere**, and so do the menu on its page and the palette (⌘K):

- "Open in" and your editor's name, such as "Open in Zed".
- "Open in terminal".
- "Show in Finder" ("Show in Files" on Linux).

A session's page also lists the files it changed. Open one there to see its changes, and the same buttons open the file in your editor or show it in its folder. They are not there for a session that works in a part of a repository.

The app finds the editors and terminals you have. To choose another one, open **Settings**, **Desktop app** and set **Editor** or **Terminal**.

In a browser and on a phone there are none of these.

## Drop files on a chat or a terminal

- Drop a file on a chat's message box. A file of the session's folder is added as its path. A picture, or a file from elsewhere, is attached as a copy. A short notice says which it was, with a button that makes it the other.
- A folder, or a file larger than 10 MB, is added as its path.
- Drop files on a terminal to type their paths there. Nothing runs until you press Enter.

Rest a dragged file on another session in the list and that session opens, so you can drop it there ([Send a message](../chat/send-a-message.md)).

In a browser a dropped file is always a copy.

## Attach a picture of a window

1. Beside a chat's message box, press **+** and choose **Attach a picture of a window**.
2. Choose the window in the system's own picker. On Linux you can choose a part of the screen too.
3. The picture is attached to your message. Nothing is sent until you send it.

Your Mac does not ask for the Screen Recording permission for this. A session cannot ask for a picture.

## Let a session open something for you

A session can ask to open a page in your browser, its own folder, or a file of that folder. Nothing opens until you say so.

1. The question shows in the needs-you panel, on **To do**, in the session's chat and as a notification. It has the whole address or path, and the session's own reason.
2. Press **Allow once**, or **Don’t allow**. To stop being asked, press **Allow in this session** or **Allow in this project**: that counts for the same site, or for the same folder in the same program, and nothing else.
3. The app opens it behind the program you are in, so you can go on typing.

A question nobody answers goes after 12 hours, or when the session ends. While you are at the computer, a session you allowed opens one thing a minute; more than that waits for you with **Open**.

**Settings**, **Desktop app** lists **What sessions may do here**. **Remove** takes a line away, and the session asks again. A line you have not needed for 30 days goes by itself. **What sessions asked for** under it is the whole list, with what became of each.

A session cannot ask to type or click in your programs, to read your screen, clipboard or passwords, or to open Vitrine itself. On a phone you see that something waits, and answer at the computer.

## Save an action of your own

An action is a script or a command of yours that Vitrine runs when you press **Run**: an AppleScript, a JavaScript for Automation or a Shortcut on a Mac, a D-Bus call on Linux, or a command on either.

1. Open **Settings**, **Desktop app** and find **Actions**. Press **New action**, or open **Examples** and press **Look** on one.
2. Give it a name, choose the kind and write the text. The line above the text says how that kind is written.
3. If it needs a value each time, such as a folder, press **Add an input**. There can be three.
4. Press **Test**. It runs the text for real, and an input you leave empty gets a made-up value.
5. Press **Save**. **Run** beside the action runs it from then on, and shows what it answered.

You can run it from two other places:

- In the app's window, press ⌘K and type its name. It is in the group "Actions".
- In the menu bar, click Vitrine's icon and then its name. The menu has the first five. If one failed the last time, the line under it says why.

An action with inputs has three dots after its name, and asks for them first.

It runs as you, with all you may do on this computer, and is stopped after a minute. Save only what you have read and understand. The app has to be open.

On a Mac, the first time an action controls another program, the system asks whether Vitrine may. Allow it, or the action fails. If you refused, open System Settings, Privacy & Security, Automation and turn it on under Vitrine. After an update that rebuilt the app, the system asks again.

### Let sessions ask for it

Turn on **Sessions may ask for it** on the action. Every session then sees its name and its inputs, not its text, and can ask you to run it. You see the name and every value, and answer as for a page or a folder. If you allow it for a session or a project, it runs without a question until its text changes, or a program or script it names does, or you turn this off or remove the line under **What sessions may do here**. While you are away it waits, unless you turn on **Also while I am away**.

An action that types or clicks in other programs, or is about passwords or administrator's rights, cannot be turned on for sessions. Nor can a command that names its program without a whole path (write `/usr/bin/say`, not "say"), or a script that hands an input to `do shell script` without `quoted form of`: a session could then have something else run. You can still run it yourself.

### Save an action a session wrote

A session that did something for you in another program can write an action for it. It shows on **To do** under "Proposed actions", and in the session's chat.

1. Read all of its text. Once you run it, it can do whatever you can on this computer.
2. Press **Save** to keep it, or **Dismiss**.

Save runs nothing. The action is then in **Settings**, **Desktop app**, **Actions**, for you alone: no session can ask for it until you turn on **Sessions may ask for it**. A proposal you leave alone goes after a week.

## Start it when you log in

In **Settings**, **Desktop app**, turn on **Start at login**. The next time you log in, Vitrine is in the menu bar and shows no window. Choose "Open Vitrine" there when you want it.

Vitrine's sessions do not need this: they run whether the app is open or not.

## Open Vitrine with a link

Other programs, notes and scripts can open these:

- `vitrine://open` shows the window.
- `vitrine://panel` shows the panel.
- `vitrine://capture` shows the box for a prompt, empty or with what you left in it.
- `vitrine://sessions/` with a session's id after it shows that session's page. It does not wake the session.

## "Vitrine is not running"

The app shows this when nothing answers, and so does its menu in the menu bar. Press "Start Vitrine" in the window. It opens by itself as soon as Vitrine answers, usually within a few seconds. If it does not, run `vitrine doctor` in a terminal ([Check Vitrine with vitrine doctor](../troubleshooting/vitrine-doctor.md)).

If the page says Vitrine is not installed as a service, it shows the two commands that install it ([Install, update or remove Vitrine](install-update-remove.md)).

The app does not start from inside a Claude Code session. Open it from the Dock or your launcher.

## Remove it

Turn off **Start at login** if you had it on, then delete the app as you delete any other; later updates leave it out. `vitrine uninstall` removes it together with the rest.

Related: [Start here](start-here.md).
