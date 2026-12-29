// The glossary's part for the owner's saved actions (Settings, Desktop app, "Actions").

export const SAVED_ACTIONS = {
  title: 'Actions',
  about:
    'Scripts, Shortcuts, D-Bus calls and commands of your own, run by the desktop app when you press Run. A session can ask for one by its name only when you allow that on it.',
  empty: 'None yet.',
  add: 'New action',
  edit: 'Edit',
  editLabel: (name: string) => `Edit ${name}`,
  run: 'Run',
  runLabel: (name: string) => `Run ${name}`,
  running: 'Running',
  remove: 'Remove',
  removeLabel: (name: string) => `Remove ${name}`,
  removeTitle: (name: string) => `Remove “${name}”?`,
  removeAbout: 'Its text is gone for good, and what sessions may do with it.',
  removed: 'Removed',
  saved: 'Saved',
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  offered: 'Sessions may ask for it',
  never: 'Not run yet',
  ran: (when: string) => `Ran ${when}`,
  failed: (when: string) => `Failed ${when}`,
  /** A run that said nothing. */
  silent: 'Done. It answered nothing.',
  noReason: 'It did not say why.',
  answer: 'What it answered',
  why: 'It failed',
  /** The end of one run from the palette, which shows no dialog. */
  ranNamed: (name: string) => `Ran “${name}”`,
  failedNamed: (name: string) => `“${name}” failed`,
  couldNot: {
    save: 'Could not save it',
    run: 'Could not run it',
    remove: 'Could not remove it',
  },
  examples: 'Examples',
  examplesAbout: 'Read one before you add it: Look opens it in the editor, and Save adds it.',
  look: 'Look',
  lookLabel: (name: string) => `Look at ${name}`,
  editor: {
    create: 'New action',
    change: 'Edit action',
    about:
      'It runs as you, with all you may do on this computer. Save only what you have read and understand.',
    name: 'Name',
    kind: 'Kind',
    does: 'What it does, in your words',
    text: 'Text',
    shell:
      'This script runs shell commands. An input goes to one only through “quoted form of”, or it could be a command itself.',
    inputs: 'Inputs',
    inputsAbout:
      'Up to three. A value is handed over beside the text and never becomes part of it.',
    addInput: 'Add an input',
    inputName: (n: number) => `Name of input ${n}`,
    inputType: (n: number) => `What input ${n} is`,
    removeInput: (name: string) => `Remove the input ${name}`,
    sessions: 'Sessions may ask for it',
    sessionsAbout:
      'Every session then sees its name and its inputs, and can ask you to run it with any values it likes. You are asked each time, unless you allow it for a session or a project; a change to its text, or to a program or script it names, ends that. Leave this off for anything you would not hand to somebody else.',
    whileAway: 'Also while I am away',
    whileAwayAbout:
      'What you allowed a session to run then runs with nobody at the computer. Off: it waits until you are back.',
    test: 'Test',
    testAbout:
      'Test runs the text above for real, saved or not. An input you leave empty gets a made-up value.',
  },
  /** The first time one controls a program. */
  permission:
    'The first time an action controls another program, macOS asks whether Vitrine may. After an update that rebuilt the app it asks again.',
} as const;
