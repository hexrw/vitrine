# Security

## Report a vulnerability

Report it in private through GitHub: [Report a vulnerability](https://github.com/hexrw/vitrine/security/advisories/new), or the repository's **Security** tab. Please do not open a public issue for it.

Say which version (`vitrine --version`), what an attacker needs to begin with, the steps, and what they get. Leave out real tokens, session contents and host names.

Vitrine is looked after in spare time and promises no answer by a certain day. Only the newest version on `main` gets fixes.

## What counts

Vitrine runs commands as you, so a way in is a way to your account. Reports about these matter most:

- **The gate**, which every request meets first: a web page, another computer or another user account getting past it, or a caller doing what only the owner may ([docs/architecture.md](docs/architecture.md)).
- **Remote access and pairing**: using the page without a paired device, or a device doing more than it may ([docs/remote.md](docs/remote.md)).
- **The link between computers**: a linked computer doing more than its level allows, or anyone else speaking for it ([docs/computers.md](docs/computers.md)).
- **The vault and mailboxes**: a secret readable while the vault is locked, or written to a log, the store or a session it was not meant for ([docs/vault.md](docs/vault.md), [docs/mail.md](docs/mail.md)).
- **Hooks, commands and the desktop app**: text from a session, a web page, a mail or a repository that makes Vitrine run something, answer a permission prompt or open a file by itself.
- **The installer**: writing outside what it lists, or running something it did not say.

## What is known and by design

- The page has no password. A program that runs under your user account can read it and type into your sessions.
- Another user account on the same computer can read much of the page, and change nothing without the board's access token.
- While the vault is unlocked, a program running as you that sets out to get at it can.

[Read this before you install](README.md#read-this-before-you-install) says the same to everyone who installs Vitrine. A case that goes further than these lines is worth a report.
