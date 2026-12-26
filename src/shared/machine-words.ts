// How long ago the last input at this computer was, in the same words on the Settings page and in
// `vitrine presence` (docs/machine.md).

/** 12 s ago, 4 min ago, 3 h ago, 2 days ago. */
export function inputAgo(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s ago`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}
