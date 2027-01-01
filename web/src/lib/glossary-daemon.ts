// The session daemon's restart on the Settings page, in the Inbox and in the palette.

/**
 * The session daemon restarted once nothing works (features/settings/session-daemon-row.tsx). What it
 * waits for and how the last one went is said in src/shared/daemon-restart.ts, as the command does.
 */
export const SESSION_DAEMON = {
  title: 'Restart the session daemon',
  about:
    'The session daemon runs your sessions and keeps the version it started with until it is restarted. A restart ends each running session, whose conversation stays; here it waits until none works.',
  /** What else people look for it by. */
  words: 'update new version idle quiet moment older',
  ask: 'When nothing works',
  cancel: 'Cancel restart',
  within: {
    label: 'How long the restart may wait',
    hours: (n: number) => `Within ${n} hours`,
    days: (n: number) => `Within ${n} days`,
  },
  reading: 'Reading which version runs…',
  failed: 'Which version runs could not be read.',
  none: 'It does not run now.',
  older: 'It runs an older version than the one installed.',
  current: 'It runs the installed version.',
  restarting: 'It restarts now: the sessions are back in a moment.',
  cancelled: 'The restart is called off',
  refused: 'The restart could not be changed',
} as const;

/** The palette's way to it. */
export const SESSION_DAEMON_PALETTE = {
  id: 'restart-session-daemon',
  label: 'Restart the session daemon…',
  words: 'daemon update older version idle quiet when nothing works settings',
  search: { q: SESSION_DAEMON.title },
} as const;
