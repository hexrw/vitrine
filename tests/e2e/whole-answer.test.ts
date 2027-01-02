// A spec's changed answer (whole-answer.ts): JSON is changed, anything else goes through as it came.
import { expect, test } from 'bun:test';
import type { Route } from '@playwright/test';
import { changeAnswer } from './whole-answer.ts';

type Answer = { status: number; type?: string; body: string };

/** Runs one request through the helper: what was asked of the server, and what the page was given. */
async function through(answer: Answer, change: (body: { n: number }) => unknown) {
  const asked: Record<string, string>[] = [];
  const given: Record<string, unknown>[] = [];
  const response = {
    status: () => answer.status,
    ok: () => answer.status >= 200 && answer.status < 300,
    headers: () => (answer.type ? { 'content-type': answer.type } : {}),
    body: async () => Buffer.from(answer.body),
    json: async () => JSON.parse(answer.body),
  };
  const route = {
    request: () => ({ headers: () => ({ accept: '*/*', 'if-none-match': '"held"' }) }),
    fetch: async (o: { headers: Record<string, string> }) => {
      asked.push(o.headers);
      return response;
    },
    fulfill: async (o: Record<string, unknown>) => {
      given.push(o);
    },
  };
  await changeAnswer(route as unknown as Route, change, { 'sec-fetch-site': 'same-origin' });
  return { asked, given, response };
}

test('JSON reaches the page changed, asked for whole', async () => {
  const { asked, given, response } = await through(
    { status: 200, type: 'application/json; charset=UTF-8', body: '{"n":1}' },
    (body) => ({ n: body.n + 1 }),
  );
  expect(asked).toEqual([{ accept: '*/*', 'sec-fetch-site': 'same-origin' }]);
  expect(given).toEqual([{ response, json: { n: 2 } }]);
});

test('an answer with nothing to change goes through as it came', async () => {
  const never = () => {
    throw new Error('There was nothing to change');
  };
  for (const answer of [
    { status: 304, body: '' },
    { status: 204, type: 'application/json', body: '' },
    { status: 200, type: 'application/json', body: '' },
    { status: 200, type: 'text/html', body: '<p>Starting</p>' },
    { status: 503, type: 'application/json', body: '{"error":"Not now"}' },
  ]) {
    const { given, response } = await through(answer, never);
    expect(given).toEqual([{ response }]);
  }
});
