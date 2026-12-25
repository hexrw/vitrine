---
title: Turn off remote access
summary: Stop every paired device from reaching this Mac, from Settings or by hand in a terminal.
section: Remote access
order: 840
keywords: [turn off, disable, remote access off, stop remote, close access, tailscale serve off]
---

## In Settings

1. On the Mac, open **Settings** and choose the **Remote access** group.
2. Turn off the **Remote access** switch.

It reads "Off: nothing outside this Mac can reach Vitrine." Every paired device loses its connection at once, and a pairing code that was showing stops working. The devices stay listed under **Paired devices**: turn it on again and they get back in without pairing, unless you revoked them.

Uninstalling Vitrine (`vitrine uninstall`) turns it off too.

## Without Vitrine

If Vitrine cannot turn it off (the server is down, or Settings says Vitrine could not read what Tailscale serves on this Mac), run this in a terminal on the Mac, as **Turn it off without Vitrine** in Settings shows:

```sh
tailscale serve --https=443 off
```

`tailscale serve status` should then say that nothing is served.

Related: [Revoke a device](revoke-a-device.md) to shut out only one device.
