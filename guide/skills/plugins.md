---
title: Plugins
summary: See the Claude Code plugins the marketplaces offer, what each runs in every session, and install, update or uninstall them.
section: Skills and plugins
order: 1220
keywords: [plugins, plugin, marketplace, install plugin, update plugin, uninstall plugin, claude plugin, hooks, mcp server]
---

The **Plugins** tab of the Skills page lists every plugin the marketplaces Claude Code knows offer, grouped by marketplace, with whether each is installed, where, whether it is on, and whether a newer version exists (the tab shows how many).

## A plugin's page

It sets apart what the plugin runs in every session (hooks and their commands, MCP and language servers, monitors, programs), then its skills, commands and agents and what their descriptions add to every session's context.

## Install, update, uninstall

1. Open the plugin's page.
2. Press **Install…**, **Update…** or **Uninstall…**, and choose where (for you, for the project, or only locally).
3. The confirmation repeats what the plugin runs. Confirm.

**Refresh** reads the marketplaces again. Running sessions need `/reload-plugins` to pick up a change. Adding a marketplace stays a terminal command: `claude plugin marketplace add`.

Turning a plugin off and on is the switch on any of its skills ([Skills](skills.md)). All of this works only from the Mac.
