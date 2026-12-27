// A read that a write of this page overtook: its answer may be from before the write, so it must not
// put the old value back over what the page shows (the change at once, then the server's answer to
// it). The write calls off the reads under way as it starts (api/mutations.ts, api/settings.ts);
// this is for one that starts meanwhile, when a change event asks for it. Pure: api/queries.ts runs
// the settings' reads through it.

export class Overtaken {
  private begun = 0;
  private running = 0;

  async write<T>(send: () => Promise<T>): Promise<T> {
    this.begun++;
    this.running++;
    try {
      return await send();
    } finally {
      this.running--;
    }
  }

  /** `shown`: what the page has now, which stands when a write ran at any time during the read. */
  async read<T>(ask: () => Promise<T>, shown: () => T | undefined): Promise<T> {
    const { begun, running } = this;
    const answer = await ask();
    const overtaken = running > 0 || this.begun !== begun;
    return (overtaken ? shown() : undefined) ?? answer;
  }
}
