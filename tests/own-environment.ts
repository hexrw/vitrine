// The names of the environment that say whose home a test reads, and the value each had when the
// run began. `bun test` runs all its files in one process, and a file that points HOME at a folder
// of its own leaves it so for every file after it. tests/heavy-preload.ts puts them back before
// the next one loads (docs/testing.md, "Known causes of flaky tests").
export const OWN = [
  'HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
  'PATH',
] as const;

type Environment = Record<string, string | undefined>;

/** Remembers the names as they stand in `env`; what it returns puts them back, the unset ones too. */
export function keepOwn(env: Environment): () => void {
  const own = OWN.map((name) => [name, env[name]] as const);
  return () => {
    for (const [name, value] of own) {
      if (value === undefined) delete env[name];
      else if (env[name] !== value) env[name] = value;
    }
  };
}
