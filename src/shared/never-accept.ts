// The permission prompts never accepted by themselves, whatever the setting (docs/chat.md): what
// each does, in the owner's words. The server's rules are in src/core/auto-accept.ts (NEVER); the
// Settings page lists these.
export const NEVER_ACCEPT = [
  {
    id: 'delete-recursive',
    label: 'deletes a folder and what it holds (rm -r, find -delete, git clean)',
  },
  { id: 'force-push', label: 'force-pushes (git push --force, -f, +branch)' },
  {
    id: 'remote-history',
    label: 'deletes or rewrites branches on a remote (git push --delete, :branch, --mirror)',
  },
  { id: 'sudo', label: 'runs as another user (sudo, doas)' },
  { id: 'download-to-shell', label: 'runs a download in a shell (curl … | sh)' },
  { id: 'outside-home', label: 'writes a file outside your home folder' },
  {
    id: 'credentials',
    label: 'touches credentials (~/.ssh, ~/.aws, ~/.gnupg, ~/.netrc, keychains)',
  },
  {
    id: 'shell-profile',
    label: 'changes the files every shell starts with (~/.zshrc, ~/.bashrc, ~/.profile)',
  },
  { id: 'outside-sandbox', label: 'runs a command outside Claude Code’s sandbox' },
] as const;

export type NeverAcceptId = (typeof NEVER_ACCEPT)[number]['id'];

export const neverLabel = (id: NeverAcceptId): string =>
  NEVER_ACCEPT.find((n) => n.id === id)?.label ?? id;
