// What the vault refuses, by code (docs/vault.md). Every message is fixed text: none ever holds a
// password, a recovery key, a 2FA secret or anything read from an entry, so a message may be
// logged and answered as it is.

export type VaultErrorCode =
  | 'not-set-up'
  | 'set-up'
  | 'locked'
  | 'wrong-password'
  | 'wrong-recovery-key'
  | 'damaged'
  | 'truncated'
  | 'unknown-version'
  | 'not-found'
  | 'bad-input'
  | 'in-use'
  /** The file on disk is no longer the one the open vault read or wrote (a restore, a copy): locked. */
  | 'changed'
  /** Too many wrong master passwords or recovery keys in a row: the next try waits. */
  | 'too-soon';

const MESSAGES: Record<VaultErrorCode, string> = {
  'not-set-up': 'The vault is not set up yet.',
  'set-up': 'The vault is already set up.',
  locked: 'The vault is locked.',
  'wrong-password': 'Wrong master password.',
  'wrong-recovery-key': 'Wrong recovery key.',
  damaged: 'The vault file was changed or damaged; it was not opened.',
  truncated: 'The vault file is incomplete (cut short or not JSON); it was not opened.',
  'unknown-version': 'The vault file was written by a newer Vitrine; it was not opened.',
  'not-found': 'No such vault or entry.',
  'bad-input': 'That is not something the vault takes.',
  'in-use': 'That vault still holds entries: move or delete them first.',
  changed: 'The vault’s file changed on disk: unlock again.',
  'too-soon': 'Too many wrong tries in a row: wait before the next one.',
};

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string = MESSAGES[code],
  ) {
    super(message);
    this.name = 'VaultError';
  }
}
