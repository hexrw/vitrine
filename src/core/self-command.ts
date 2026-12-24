/** The command that runs this same vitrine: the binary, or bun with the script. */
export function selfCommand(): string[] {
  const compiled = Bun.main.startsWith('/$bunfs') || Bun.main.startsWith('B:\\~BUN');
  return compiled ? [process.execPath] : [process.execPath, Bun.main];
}
