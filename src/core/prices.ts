// What Claude's models cost at list price, in one table: the Usage page, the heavy-use flag and the
// helper turn stored token counts into US dollars with it. List price is what the Claude API
// charges per token; on a Claude subscription nobody pays it per token, so every screen says "at
// list price", never what was paid.
//
// Source: https://platform.claude.com/docs/en/about-claude/pricing (PRICES_SOURCE), read on
// PRICES_CHECKED. To update: read that page, change or add the model's row below (base input and
// output per million tokens, its cache-hit share, fast mode and long-prompt prices where it has
// them), move PRICES_CHECKED, and run tests/prices.test.ts, which checks the rows against the
// page's own numbers. Nothing is stored in dollars, so history is priced again with the new table.
//
// How a reply is priced (the page's "Feature-specific pricing"):
//   input, output    the model's base price per million tokens
//   cache writes     1.25x input for a five-minute lifetime, 2x for an hour
//   cache reads      input times the model's cache-hit share (0.1 on most models, less on some)
//   fast mode        its own input and output prices; the cache multipliers apply on top
//   long prompts     a model priced by prompt length (Claude Haiku 5.5 over 100,000 tokens) uses
//                    its higher prices for the whole request
//   US-only          inference_geo "us": 1.1x everything
//   web search       $10 per 1,000 searches
// Batch discounts, partner clouds' own prices and code execution hours are not in transcripts.

export const PRICES_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing';
/** When the table below was last checked against PRICES_SOURCE. */
export const PRICES_CHECKED = '2027-01-02';

export const CACHE_WRITE_5M = 1.25;
export const CACHE_WRITE_1H = 2;
export const US_ONLY = 1.1;
/** One web search, in USD. */
export const WEB_SEARCH_USD = 0.01;

export interface ModelPrice {
  /** The model's name on screens. */
  name: string;
  /** USD per million tokens. */
  input: number;
  output: number;
  /** Cache hits and refreshes, as a share of `input`. */
  cacheRead: number;
  /** Fast mode's input and output prices, for a model that has it. */
  fast?: { input: number; output: number };
  /** A request whose prompt is over `over` tokens pays these instead. */
  long?: { over: number; input: number; output: number };
}

// biome-ignore format: a table
const PRICES: Record<string, ModelPrice> = {
  'claude-fable-5-2':  { name: 'Fable 5.2',  input: 8,  output: 40, cacheRead: 0.025, fast: { input: 16, output: 80 } },
  'claude-mythos-5-2': { name: 'Mythos 5.2', input: 8,  output: 40, cacheRead: 0.025, fast: { input: 16, output: 80 } },
  'claude-fable-5-1':  { name: 'Fable 5.1',  input: 10, output: 50, cacheRead: 0.025 },
  'claude-mythos-5-1': { name: 'Mythos 5.1', input: 10, output: 50, cacheRead: 0.025 },
  'claude-fable-5':    { name: 'Fable 5',    input: 10, output: 50, cacheRead: 0.1 },
  'claude-mythos-5':   { name: 'Mythos 5',   input: 10, output: 50, cacheRead: 0.1 },
  // Opus 5.6 and Sonnet 5.6: PRICES_SOURCE, read on 2027-01-02.
  'claude-opus-5-6':   { name: 'Opus 5.6',   input: 4,  output: 20, cacheRead: 0.05, fast: { input: 8, output: 40 } },
  'claude-opus-5-5':   { name: 'Opus 5.5',   input: 4,  output: 20, cacheRead: 0.05, fast: { input: 8, output: 40 } },
  'claude-opus-5':     { name: 'Opus 5',     input: 5,  output: 25, cacheRead: 0.1, fast: { input: 10, output: 50 } },
  'claude-opus-4-8':   { name: 'Opus 4.8',   input: 5,  output: 25, cacheRead: 0.1 },
  'claude-opus-4-7':   { name: 'Opus 4.7',   input: 5,  output: 25, cacheRead: 0.1 },
  'claude-opus-4-6':   { name: 'Opus 4.6',   input: 5,  output: 25, cacheRead: 0.1 },
  'claude-opus-4-5':   { name: 'Opus 4.5',   input: 5,  output: 25, cacheRead: 0.1 },
  'claude-opus-4-1':   { name: 'Opus 4.1',   input: 15, output: 75, cacheRead: 0.1 },
  'claude-opus-4':     { name: 'Opus 4',     input: 15, output: 75, cacheRead: 0.1 },
  'claude-sonnet-5-6': { name: 'Sonnet 5.6', input: 2,  output: 10, cacheRead: 0.05 },
  'claude-sonnet-5-5': { name: 'Sonnet 5.5', input: 2,  output: 10, cacheRead: 0.05 },
  'claude-sonnet-5':   { name: 'Sonnet 5',   input: 2,  output: 10, cacheRead: 0.1 },
  'claude-sonnet-4-6': { name: 'Sonnet 4.6', input: 3,  output: 15, cacheRead: 0.1 },
  'claude-sonnet-4-5': { name: 'Sonnet 4.5', input: 3,  output: 15, cacheRead: 0.1 },
  'claude-sonnet-4':   { name: 'Sonnet 4',   input: 3,  output: 15, cacheRead: 0.1 },
  'claude-haiku-5-5':  { name: 'Haiku 5.5',  input: 0.1, output: 0.5, cacheRead: 0.1, long: { over: 100_000, input: 0.5, output: 2.5 } },
  'claude-haiku-4-5':  { name: 'Haiku 4.5',  input: 1,  output: 5,  cacheRead: 0.1 },
};

/**
 * A model id as the table knows it: lower case, without a cloud's prefix (`us.anthropic.`),
 * a dated snapshot (`-20251001`, `@20251001`), a Bedrock version (`-v1:0`) or a context tag
 * (`[1m]`). `claude-opus-4-0` is `claude-opus-4`.
 */
export function modelKey(model: string): string {
  let id = model.trim().toLowerCase();
  const at = id.indexOf('claude-');
  if (at > 0) id = id.slice(at);
  id = id
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/[@-]\d{8}$/, '')
    .replace(/-0$/, '');
  return id;
}

/** The model's prices, or null for a model the table does not know (it is then not priced). */
export function priceOf(model: string): ModelPrice | null {
  return PRICES[modelKey(model)] ?? null;
}

/** The model's name on screens: from the table, else the id without its `claude-` prefix. */
export function modelLabel(model: string): string {
  return priceOf(model)?.name ?? model.replace(/^claude-/, '');
}

/** What a request was priced by besides its model: `fast`, `long` and `us`, joined by `+`. */
export type Rate = string;

/**
 * The rate of one reply: fast mode, a prompt over the model's long-prompt threshold (input,
 * cache reads and cache writes together), US-only inference. '' for the standard price.
 */
export function rateOf(
  model: string,
  usage: { input: number; cacheRead: number; cacheWrite: number; speed?: string; geo?: string },
): Rate {
  const parts: string[] = [];
  const price = priceOf(model);
  if (usage.speed === 'fast') parts.push('fast');
  if (price?.long && usage.input + usage.cacheRead + usage.cacheWrite > price.long.over) {
    parts.push('long');
  }
  if (usage.geo === 'us') parts.push('us');
  return parts.join('+');
}

/** Token counts of one model at one rate. */
export interface PricedTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  webSearch: number;
}

/** What tokens cost at list price, in USD, by kind. */
export interface CostParts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  webSearch: number;
}

export const noCost = (): CostParts => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  webSearch: 0,
});

export const costTotal = (c: CostParts): number =>
  c.input + c.output + c.cacheRead + c.cacheWrite5m + c.cacheWrite1h + c.webSearch;

/** The cost of `tokens` of `model` at `rate`; null when the table does not know the model. */
export function costOf(model: string, rate: Rate, tokens: PricedTokens): CostParts | null {
  const price = priceOf(model);
  if (!price) return null;
  const mods = new Set(rate.split('+').filter(Boolean));
  let input = price.input;
  let output = price.output;
  if (mods.has('long') && price.long) ({ input, output } = price.long);
  if (mods.has('fast') && price.fast) ({ input, output } = price.fast);
  const geo = mods.has('us') ? US_ONLY : 1;
  const per = (n: number, usd: number) => (n * usd * geo) / 1_000_000;
  return {
    input: per(tokens.input, input),
    output: per(tokens.output, output),
    cacheRead: per(tokens.cacheRead, input * price.cacheRead),
    cacheWrite5m: per(tokens.cacheWrite5m, input * CACHE_WRITE_5M),
    cacheWrite1h: per(tokens.cacheWrite1h, input * CACHE_WRITE_1H),
    webSearch: tokens.webSearch * WEB_SEARCH_USD,
  };
}

/** Every model the table prices, for the docs and the tests. */
export function pricedModels(): [string, ModelPrice][] {
  return Object.entries(PRICES);
}
