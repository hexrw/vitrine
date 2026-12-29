// What the never-run list holds until the owner changes it, and how long it may be. How a line is
// matched is never-run.ts: apart, since every page loads this with the settings' registry.

/** What is on the list until the owner changes it: only what no agent is ever wanted to do. */
export const NEVER_RUN: readonly string[] = [
  // Erasing a disk or a volume.
  'diskutil erase*',
  'diskutil partitionDisk*',
  'mkfs*',
  'newfs_*',
  'dd of=/dev/*',
  // Removing everything, the home folder, or all of a user's.
  'rm -r /',
  'rm -r ~',
  'rm -r /Users/*',
  'rm -r /home/*',
  // A fork bomb, by any name.
  ':(){ :|:& };:',
  // Turning off System Integrity Protection or the firewall.
  'csrutil disable',
  'pfctl -d',
  'socketfilterfw --setglobalstate off',
  'ufw disable',
  'systemctl stop firewalld',
  // Running a download as root.
  'curl | sudo sh',
  'wget | sudo sh',
];

export const NEVER_RUN_MAX = 50;
export const NEVER_RUN_CHARS = 200;
