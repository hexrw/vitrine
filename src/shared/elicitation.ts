// An MCP server's question to the owner (an elicitation) of a session through the Agent SDK: the
// fields a card draws from the request's JSON schema, and the check of what was filled in. The
// server makes the card's fields and checks the answer by them (src/server/sdk-live.ts); the page
// draws them (web/src/lib/elicitation.ts).
//
// The schema is the MCP server's, so nothing of it is trusted to have the right shape. MCP allows
// a flat object of texts, numbers, yes or no and choices; anything else is not drawn, and the
// answer is then JSON the owner writes.
import type { ElicitField } from './types.ts';

/**
 * How long the session daemon holds an MCP server's question before it declines it by itself
 * (ELICIT_DECLINE_MS in src/daemon/sdk-sessions.ts: the two must agree). It counts from the
 * request's `arrivedAt`, and only while no server says that it shows the question (sdkHold).
 */
export const ELICIT_ANSWER_MS = 30_000;
/** ChatRequest.until of a request nothing ends by time: the latest date there is. */
export const NO_EXPIRY = 8_640_000_000_000_000;
/** An answer with more characters of JSON than this is refused. */
export const ELICIT_CONTENT_CHARS = 100_000;
const FIELDS = 30;
const OPTIONS = 200;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A choice's options, from `enum` (with `enumNames`) or `oneOf`; null when it cannot be read. */
function optionsOf(schema: Obj): ElicitField['options'] | null {
  const options: ElicitField['options'] = [];
  if (Array.isArray(schema.enum)) {
    const names: unknown[] = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    for (const [i, value] of (schema.enum as unknown[]).entries()) {
      if (typeof value !== 'string') return null;
      options.push({ value, label: str(names[i]) ?? value });
    }
    return options;
  }
  if (!Array.isArray(schema.oneOf)) return null;
  for (const raw of schema.oneOf as unknown[]) {
    const one = obj(raw);
    if (typeof one?.const !== 'string') return null;
    options.push({ value: one.const, label: str(one.title) ?? one.const });
  }
  return options;
}

function fieldOf(name: string, raw: unknown, required: boolean): ElicitField | null {
  const schema = obj(raw);
  if (!schema) return null;
  const given = schema.default;
  const base: ElicitField = {
    name,
    type: 'text',
    label: str(schema.title) ?? name,
    description: str(schema.description),
    required,
    whole: false,
    min: null,
    max: null,
    format: null,
    options: [],
    initial: null,
  };
  if (schema.enum !== undefined || schema.oneOf !== undefined) {
    if (schema.type !== undefined && schema.type !== 'string') return null;
    const options = optionsOf(schema);
    // An empty value cannot be told from none chosen.
    if (!options?.length || options.length > OPTIONS || options.some((o) => !o.value)) return null;
    const initial = options.find((o) => o.value === given)?.value ?? null;
    return { ...base, type: 'choice', options, initial };
  }
  switch (schema.type) {
    case 'string':
      return {
        ...base,
        min: num(schema.minLength),
        max: num(schema.maxLength),
        format: str(schema.format),
        initial: str(given),
      };
    case 'number':
    case 'integer':
      return {
        ...base,
        type: 'number',
        whole: schema.type === 'integer',
        min: num(schema.minimum),
        max: num(schema.maximum),
        initial: num(given),
      };
    case 'boolean':
      return { ...base, type: 'boolean', initial: typeof given === 'boolean' ? given : null };
    default:
      return null;
  }
}

/**
 * The fields of a form's schema, in its order; none for a form that asks for nothing. Null when
 * any of it cannot be drawn: a form with a field missing would send an answer the server refuses.
 */
export function elicitFields(schema: unknown): ElicitField[] | null {
  if (schema === undefined || schema === null) return [];
  const form = obj(schema);
  if (!form || (form.type !== undefined && form.type !== 'object')) return null;
  const properties = obj(form.properties ?? {});
  if (!properties) return null;
  const required: unknown[] = Array.isArray(form.required) ? form.required : [];
  // One it requires but does not describe.
  if (required.some((name) => typeof name !== 'string' || !Object.hasOwn(properties, name))) {
    return null;
  }
  const entries = Object.entries(properties);
  if (entries.length > FIELDS) return null;
  const fields: ElicitField[] = [];
  for (const [name, raw] of entries) {
    const field = fieldOf(name, raw, required.includes(name));
    if (!field) return null;
    fields.push(field);
  }
  return fields;
}

/** What is wrong with a field's value; least and most: its own limits. */
export type ElicitProblem = 'missing' | 'number' | 'whole' | 'least' | 'most' | 'other';

/** Why a value does not fit its field, null when it does. Undefined: left out. */
export function elicitProblem(field: ElicitField, value: unknown): ElicitProblem | null {
  if (value === undefined) return field.required ? 'missing' : null;
  const within = (size: number): ElicitProblem | null => {
    if (field.min !== null && size < field.min) return 'least';
    return field.max !== null && size > field.max ? 'most' : null;
  };
  switch (field.type) {
    case 'text':
      return typeof value === 'string' ? within([...value].length) : 'other';
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'number';
      return field.whole && !Number.isInteger(value) ? 'whole' : within(value);
    case 'boolean':
      return typeof value === 'boolean' ? null : 'other';
    case 'choice':
      return field.options.some((o) => o.value === value) ? null : 'other';
  }
}

/** The first field whose value in `content` does not fit; null when all do. */
export function elicitMisfit(
  fields: readonly ElicitField[],
  content: Record<string, unknown>,
): ElicitField | null {
  const given = (name: string) => (Object.hasOwn(content, name) ? content[name] : undefined);
  return fields.find((f) => elicitProblem(f, given(f.name)) !== null) ?? null;
}

/** An address the card may offer as a link: http or https, nothing a page would run. */
export function elicitUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    return /^https?:$/.test(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}
