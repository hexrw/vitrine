// The environment as it stood when the run began. `bun test` runs all its files in one process, and
// most test files point VITRINE_HOME, CLAUDE_CONFIG_DIR, HOME or the daemon's socket at a folder of
// their own: left so, every file after them reads it too. tests/heavy-preload.ts puts all of it
// back before the next one loads (docs/testing.md, "Known causes of flaky tests").
type Environment = Record<string, string | undefined>;

/**
 * Remembers `env` as it stands; what it returns puts it back: a changed or deleted name has its
 * value again, an added one is gone.
 */
export function keepOwn(env: Environment): () => void {
  // Not Object.keys: Bun has names of its own here, unset and not listed (TZ, the proxies and a few
  // more), and acts on what they are set to. Deleting one changes nothing in Bun, so it is set to
  // what it does without: no proxy, and UTC, which is the zone `bun test` runs in.
  const own = new Map(Object.getOwnPropertyNames(env).map((name) => [name, env[name]] as const));
  return () => {
    for (const name of Object.getOwnPropertyNames(env)) if (!own.has(name)) delete env[name];
    for (const [name, value] of own) {
      if (env[name] !== value) env[name] = value ?? (name === 'TZ' ? 'Etc/UTC' : '');
    }
  };
}
