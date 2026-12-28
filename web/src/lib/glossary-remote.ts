// Remote access's words: Settings' Remote access group on the Mac, This device on a paired one,
// and the pairing screen a device sees before it is paired (docs/remote.md). The way in's own
// refusals and what to do about each come from the server (RemoteRefusal).

export const REMOTE = {
  title: 'Remote access',
  /**
   * Remote access on while nothing keeps this Mac awake: the quiet line, followed by a link named
   * by the setting's own label (Keep this Mac awake, src/shared/settings-registry.ts).
   */
  macWillSleep: 'This Mac will sleep when idle, and then it cannot be reached:',
  about:
    'Use your sessions from your phone, over your private network. Off until you turn it on here; only this Mac can turn it on, pair a device or revoke one.',
  switch: 'Remote access',
  switchOn: 'On: paired devices reach this Mac at the address below.',
  switchOff: 'Off: nothing outside this Mac can reach Vitrine.',
  switchWaiting: (way: string) =>
    `Waiting for ${way} to answer; remote access then goes on again by itself.`,
  /** In place of the server's one sentence while Tailscale is not here: every step to a phone. */
  setupLabel: 'Steps to use Vitrine on your phone',
  setup: [
    'On this Mac, install Tailscale from tailscale.com, open it and sign in.',
    'On your phone, install the Tailscale app too, and sign in with the same login.',
    'Back here, turn on the switch above, then press Pair a device.',
  ],
  setupGuide: 'Turn on remote access, in the guide',
  turningOn: 'Turning on…',
  turningOff: 'Turning off…',
  turnedOn: 'Remote access is on',
  turnedOff: 'Remote access is off',
  couldNotTurnOn: 'Remote access did not turn on',
  address: 'Address',
  addressHint: "Type this into the phone's app, or scan the code. The app adds https:// itself.",
  copyAddress: 'Copy',
  copiedWhat: 'the address',
  qrLabel: (address: string) => `QR code of ${address}`,
  qrCaption: "Scan with the phone's camera, or type it into the app",
  way: 'Way in',
  wayReady: (way: string) => `${way}: running, HTTPS on`,
  wayOn: (way: string) => `${way} serves this Mac`,
  offByHand: 'Turn it off without Vitrine',
  offByHandHint: 'Run this in a terminal on this Mac if Vitrine cannot.',
  wentOff: 'Remote access went off by itself',
  certificatesTitle: 'Before remote access goes on',
  certificatesBody:
    "Turning remote access on puts this Mac's remote name in public certificate logs, where anyone can read it. Only the name: nothing outside your private network can reach the Mac through it. This is asked once.",
  certificatesConfirm: 'Turn on',
  cancel: 'Cancel',
  pair: 'Pair a device',
  pairHint:
    'Shows a code to type on the device, on the first screen it sees at the address. The code works once, for 5 minutes.',
  pairNeedsOn: 'Turn remote access on first.',
  code: 'Code',
  left: (time: string) => `${time} left`,
  codeOver: 'The code ran out. Pair a device again for a new one.',
  newCode: 'New code',
  wrongTries: (n: number) => (n === 1 ? '1 wrong try' : `${n} wrong tries`),
  devices: 'Paired devices',
  devicesHint:
    'Each paired device, when it was paired and last seen, and until when it is let in. A device unused for 30 days, or paired 90 days ago, is let in no more.',
  noDevices: 'No device is paired.',
  pairedOn: (when: string) => `paired ${when}`,
  seen: (when: string) => `seen ${when}`,
  neverSeen: 'not seen yet',
  until: (when: string) => `let in until ${when}`,
  untilUnused: (when: string) => `let in until ${when} unless used before then`,
  revoked: (when: string) => `revoked ${when}`,
  expired: 'unused for 30 days: no longer let in',
  tooOld: 'paired over 90 days ago: no longer let in, pair it again',
  revoke: 'Revoke',
  revokeTitle: (name: string) => `Revoke ${name}?`,
  revokeBody:
    'It can no longer reach this Mac, and its open pages lose their connection at once. To use it again, pair it again here.',
  revokedDone: (name: string) => `${name} was revoked`,
  lastOpened: (session: string, when: string) => `Last opened: ${session}, ${when}`,
  opened: 'What it opened',
  noOpened: 'No session opened from it yet.',
  openedView: { terminal: 'terminal', chat: 'chat' },
  records: 'What it changed',
  noRecords: 'Nothing changed from it yet.',
  onlyOnMac: 'only on the Mac',
  /** After a dev server's address, which a paired device cannot open. */
  onTheMac: 'on the Mac',
  linkOnMac: 'This address opens only on the Mac',
  vaultOnMac: 'The vault opens only on the Mac.',
  dismissOnMac: 'Remote access’s own notices are dismissed only on the Mac',
  thisDevice: 'This device',
  thisDeviceHint:
    'This device is paired with the Mac. Remote access and the paired devices change only on the Mac.',
  forget: 'Forget this device',
  forgetTitle: 'Forget this device?',
  forgetBody:
    'This device stops reaching the Mac at once. To use it again, pair it again with a code from the Mac.',
  forgotten: 'This device was forgotten',
  // The pairing screen (no data of the app's loads before it).
  pairTitle: 'Pair this device with your Mac',
  pairHow: 'On the Mac: Settings, Remote access, Pair a device. Type the code it shows.',
  codeLabel: 'Code',
  nameLabel: 'Name',
  namePlaceholder: 'iPhone',
  pairButton: 'Pair',
  pairing: 'Pairing…',
  pairNote: 'A code works once, for 5 minutes.',
  pairFailed: 'Could not pair this device.',
  pairOffline:
    'The Mac did not answer. Check that it is awake and on your network, then try again.',
  // Over HTTPS, when "who am I" got no answer: the app is not drawn.
  noAnswerTitle: 'Vitrine did not answer',
  tryAgain: 'Try again',
} as const;

/** Every word the Settings group shows, for the Settings page's search. */
/** The palette's entries: Settings at Remote access, and Pair a device there. */
export const REMOTE_PALETTE = {
  open: {
    id: 'remote-access',
    label: REMOTE.title,
    words: 'phone iphone pair paired devices revoke address turn on off settings',
    search: { q: REMOTE.title },
  },
  pair: {
    id: 'remote-pair',
    label: REMOTE.pair,
    words: 'phone iphone code remote access settings',
    search: { q: REMOTE.title },
  },
} as const;

export const REMOTE_WORDS: readonly string[] = [
  `${REMOTE.title} ${REMOTE.about} phone network pairing paired devices iPhone remote`,
  REMOTE.address,
  `${REMOTE.pair} ${REMOTE.pairHint}`,
  `${REMOTE.devices} ${REMOTE.devicesHint} ${REMOTE.revoke}`,
  REMOTE.offByHand,
  `${REMOTE.thisDevice} ${REMOTE.forget}`,
];
