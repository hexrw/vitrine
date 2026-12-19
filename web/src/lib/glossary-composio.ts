// Composio's entry in Settings (docs/composio.md), in words: its key, region, Test and Remove.
// The setting's own name, and the group's description (what leaves this Mac and what Composio
// keeps), come from src/shared/settings-registry.ts; Test, Save, Remove and Cancel are the
// Connections' words (glossary-tickets.ts). Loaded with the Settings page and the palette.

export const COMPOSIO = {
  title: 'Composio',
  /** While the setting is off. */
  off: 'Composio is off. Turn it on above to add its key and test it.',
  offKept: 'A key is kept. Turn Composio on to test it, or remove it.',
  key: 'Project API key',
  keyPlaceholder: 'Paste the key',
  keyKept: 'Leave empty to keep the key',
  keyAbout:
    'A project API key: Settings → Project Settings → API Keys on Composio’s dashboard. A user key (uak_…) is refused: it reaches every project of the organisation.',
  keyPage: 'Composio’s dashboard',
  keyPageUrl: 'https://dashboard.composio.dev',
  /** Where the key is kept, and why not in the vault. */
  keptWhere:
    'Kept on this Mac in connections.json, readable by you only, never shown again and never handed to a session. Not in the vault: every call needs it, and the vault locks.',
  userKey: 'That is a Composio user key (uak_…). Make a project API key instead.',
  region: 'Region',
  regions: { us: 'US', eu: 'EU (Frankfurt)' },
  regionAbout: 'The region the key was made in: a key works only in its own region.',
  /** The kept key, in one line. */
  kept: (region: string, user: string, hint: string) =>
    `${region} region · acts as user ${user} · key ${hint}`,
  as: (who: string) => `Answered as ${who}`,
  works: (who: string) => `Works: Composio answered as ${who}.`,
  lastFailed: (problem: string) => `Last test failed: ${problem}`,
  notTested: 'Not tested since it was added',
  saved: 'Composio key saved.',
  removed: 'Composio key removed.',
  change: 'Change key',
  removeAsk:
    'Vitrine forgets the key and stops using Composio. Apps connected at Composio stay there: remove them on Composio’s dashboard.',
  unreadable: 'The Composio login could not be read.',
} as const;
