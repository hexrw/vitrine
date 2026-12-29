// The glossary's part for quick capture, /capture.
export const CAPTURE = {
  title: 'Quick capture',
  box: 'Prompt',
  placeholder: 'What should be done?',
  to: 'Send to',
  master: 'The Master',
  session: (folder: string) => `New session in ${folder}`,
  send: 'Send',
  keys: 'Enter sends, Shift+Enter starts a new line, Escape hides.',
  /** What Escape does, beside its key. */
  hides: 'hides',
  nowhere: 'Turn the Master on, or start a session in a folder first: then a prompt can go there.',
  failed: 'Could not send it',
  sent: { master: 'Sent to the Master', session: 'A new session has it' },
} as const;
