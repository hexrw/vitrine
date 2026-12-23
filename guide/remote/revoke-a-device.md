---
title: Revoke a device
summary: Stop a paired phone or other device from reaching this Mac, at once.
section: Remote access
order: 830
keywords: [revoke, unpair, remove device, delete device, lost phone, stolen phone, forget device, disconnect phone, paired devices]
---

Revoke a device you lost, sold or no longer use. Its open pages lose their connection at once; every other device keeps working.

## On the Mac

1. Open **Settings** and choose the **Remote access** group.
2. Under **Paired devices**, find the device by its name, when it was paired and when it was last seen.
3. Press **Revoke** beside it.
4. Confirm: the dialog says it can no longer reach this Mac and its open pages lose their connection at once. Press **Revoke**.

The device's row then reads "revoked" with the time, and the Inbox says "A device was revoked". To use it again, pair it again: [Pair a phone or another device](pair-a-device.md).

Under each device, "Last opened" names the session it opened last and when, **What it opened** lists the last 20, and **What it changed** lists what was done from it.

## On the device itself

A paired device can drop its own pairing: open **Settings** on the device, find **This device**, press **Forget this device** and confirm. It stops reaching the Mac at once. It cannot revoke any other device.

## Devices nobody uses

A device unused for 30 days is let in no more; its row says "unused for 30 days: no longer let in". So is any device 90 days after it was paired: "paired over 90 days ago: no longer let in, pair it again". Pair it again to use it.

Turning remote access off revokes nothing: a paired device works again once it is back on. Revoke a lost one even while remote access is off.

## Every device at once

Turning remote access off ends every device's connection: [Turn off remote access](turn-off-remote-access.md). Paired devices get back in when you turn it on again, unless you revoked them.

## Away from the Mac

If you cannot reach the Mac, remove the lost device from your tailnet in Tailscale's admin console: it can no longer reach the Mac at all. Revoke it at the Mac when you are back, since its pairing stays valid until then.
