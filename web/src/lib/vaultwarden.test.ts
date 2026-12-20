// The Vaultwarden part's logic (vaultwarden.ts): the add form's checks, what is sent, the scope's
// words, failures and the bw notice.
import { describe, expect, test } from 'bun:test';
import { VAULTWARDEN } from './glossary-vault';
import {
  type AccessForm,
  accessInput,
  accessProblem,
  accessScope,
  bwNotice,
  countsText,
  EMPTY_ACCESS,
  failureText,
  serverUrlOk,
} from './vaultwarden';

const READY: AccessForm = {
  name: ' Home server ',
  url: 'https://vault.example.com/ ',
  clientId: ' user.0000-example ',
  clientSecret: ' example-secret ',
  password: ' spaces kept ',
  projectId: '',
};

describe('the add form', () => {
  test('says its first problem, in order', () => {
    expect(accessProblem(EMPTY_ACCESS)).toBe(VAULTWARDEN.problems.name);
    expect(accessProblem({ ...READY, url: 'vault.example.com' })).toBe(VAULTWARDEN.problems.url);
    expect(accessProblem({ ...READY, url: 'ftp://vault.example.com' })).toBe(
      VAULTWARDEN.problems.url,
    );
    expect(accessProblem({ ...READY, clientId: '  ' })).toBe(VAULTWARDEN.problems.clientId);
    expect(accessProblem({ ...READY, clientId: 'organization.1234' })).toBe(
      VAULTWARDEN.problems.orgKey,
    );
    expect(accessProblem({ ...READY, clientSecret: '' })).toBe(VAULTWARDEN.problems.clientSecret);
    expect(accessProblem({ ...READY, password: '' })).toBe(VAULTWARDEN.problems.password);
    expect(accessProblem(READY)).toBeNull();
  });

  test('takes http and https addresses with a host and no user name', () => {
    expect(serverUrlOk('https://vault.example.com')).toBe(true);
    expect(serverUrlOk('http://192.168.1.20:8080/')).toBe(true);
    expect(serverUrlOk('https://user:pw@vault.example.com')).toBe(false);
    expect(serverUrlOk('https://')).toBe(false);
    expect(serverUrlOk('')).toBe(false);
  });

  test('sends trimmed values, the master password as typed, every session as null', () => {
    expect(accessInput(READY)).toEqual({
      name: 'Home server',
      url: 'https://vault.example.com',
      clientId: 'user.0000-example',
      clientSecret: 'example-secret',
      password: ' spaces kept ',
      projectId: null,
    });
    expect(accessInput({ ...READY, projectId: 'p-shop' }).projectId).toBe('p-shop');
  });
});

describe('the list', () => {
  test('says who may use an access', () => {
    const name = (id: string) => (id === 'p-shop' ? 'shop' : id);
    expect(accessScope({ global: true, projectId: null }, name)).toBe(VAULTWARDEN.everySession);
    expect(accessScope({ global: false, projectId: 'p-shop' }, name)).toBe('Sessions of shop');
  });

  test('says failures in plain words, bw’s own words for the rest', () => {
    expect(failureText(null)).toBeNull();
    expect(failureText('wrong-key')).toBe(VAULTWARDEN.failure['wrong-key']);
    expect(failureText('two-step', 'ignored')).toBe(VAULTWARDEN.failure['two-step']);
    expect(failureText('other', 'bw failed. bw said: ••••')).toBe('bw failed. bw said: ••••');
    expect(failureText('other')).toBe(VAULTWARDEN.failure.other);
  });

  test('says when bw is missing or too old, nothing when it is fine', () => {
    expect(bwNotice(undefined)).toBeNull();
    expect(bwNotice({ found: false, minVersion: '2023.2.0' })).toBe(VAULTWARDEN.bwMissing);
    expect(
      bwNotice({ found: true, version: '1.22.1', tooOld: true, minVersion: '2023.2.0' }),
    ).toContain('1.22.1');
    expect(
      bwNotice({ found: true, version: '2026.3.0', tooOld: false, minVersion: '2023.2.0' }),
    ).toBeNull();
  });

  test('counts only once listed', () => {
    expect(countsText({ items: null, withCode: null })).toBeNull();
    expect(countsText({ items: 1, withCode: 0 })).toBe('1 item, 0 with a one-time code');
    expect(countsText({ items: 12, withCode: 3 })).toBe('12 items, 3 with a one-time code');
  });
});
