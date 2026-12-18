// The mail extractor (src/core/mail/extract.ts, html.ts, sender.ts; docs/mail.md): every invented
// fixture mail in tests/mail-fixtures.ts against its class, code, link and refused hosts, and its
// sender against `--from` filters; the filter's parse and the registrable domain; HTML read as
// visible text; and enormous or hostile bodies, which return by construction because at most
// 200 kB of a part is read, shown by a code placed past that point that is never found.
import { describe, expect, test } from 'bun:test';
import { extract } from '../src/core/mail/extract.ts';
import { htmlToText, MAX_TEXT } from '../src/core/mail/html.ts';
import {
  parseSenderFilter,
  registrableDomain,
  type SenderFilter,
  senderMatches,
} from '../src/core/mail/sender.ts';
import { FIXTURES, mail, NONE, one } from './mail-fixtures.ts';

const filterOf = (input: string): SenderFilter => {
  const filter = parseSenderFilter(input);
  if (!filter) throw new Error(`not a filter: ${input}`);
  return filter;
};

describe('fixture mails', () => {
  test('there are at least 40', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(FIXTURES.map((f) => f.name)).size).toBe(FIXTURES.length);
  });

  for (const f of FIXTURES) {
    test(`${f.name}: ${f.proves}`, () => {
      const got = extract(f.mail, f.options);
      expect(got.class).toBe(f.expect.class);
      if (f.expect.code) expect(got.code).toEqual(f.expect.code);
      if (f.expect.link) expect(got.link).toEqual(f.expect.link);
      if (f.expect.refusedHosts) expect(got.refusedHosts).toEqual(f.expect.refusedHosts);
      for (const s of f.sender ?? []) {
        expect({ filter: s.filter, verdict: senderMatches(f.mail, filterOf(s.filter)) }).toEqual(s);
      }
    });
  }
});

describe('the answer', () => {
  test('a candidate carries its score and why; the code keeps how the mail shows it', () => {
    const got = extract(mail({ subject: 'Your code', text: 'Your verification code is 123 456' }));
    const [code] = got.codes;
    expect(code?.value).toBe('123456');
    expect(code?.shown).toBe('123 456');
    expect(code?.why).toContain('six characters');
    expect(code?.why.some((w) => w.startsWith('known format'))).toBe(true);
    expect(code?.score).toBeGreaterThanOrEqual(10);
  });

  test('a link carries its host and whether it is a tracker', () => {
    const got = extract(
      mail({
        subject: 'Sign in',
        html: '<a href="https://u1.ct.sendgrid.net/ls/click?upn=a">Sign in to Example</a>',
      }),
    );
    expect(got.links).toEqual([
      expect.objectContaining({ host: 'u1.ct.sendgrid.net', tracker: true, score: 3 }),
    ]);
  });

  test('a refused reset mail returns no candidate at all', () => {
    const got = extract(mail({ subject: 'Reset your password', text: 'Your code is 482913' }));
    expect(got).toEqual({
      class: 'password-reset',
      codes: [],
      links: [],
      code: { kind: 'refused', reason: 'password-reset' },
      link: { kind: 'refused', reason: 'password-reset' },
      refusedHosts: [],
    });
  });

  test('an empty mail is other, with nothing', () => {
    const got = extract(mail({}));
    expect(got.class).toBe('other');
    expect(got.code).toEqual(NONE);
    expect(got.link).toEqual(NONE);
  });
});

describe('the sender filter', () => {
  test('reads an address, a domain, a site address and a site name', () => {
    expect(parseSenderFilter('NoReply@Example.com')).toEqual({
      kind: 'address',
      address: 'noreply@example.com',
    });
    expect(parseSenderFilter('example.com')).toEqual({ kind: 'domain', domain: 'example.com' });
    expect(parseSenderFilter('www.example.com')).toEqual({ kind: 'domain', domain: 'example.com' });
    expect(parseSenderFilter('@example.com')).toEqual({ kind: 'domain', domain: 'example.com' });
    expect(parseSenderFilter('https://app.example.com/login')).toEqual({
      kind: 'domain',
      domain: 'app.example.com',
    });
    expect(parseSenderFilter('Example')).toEqual({ kind: 'site', name: 'example' });
  });

  test('refuses a bare suffix and what is no sender', () => {
    for (const bad of [
      '',
      '  ',
      'co.uk',
      'com.au',
      'two words',
      'a@b@c.com',
      'ftp://example.com',
    ]) {
      expect(parseSenderFilter(bad)).toBeNull();
    }
  });

  test('a From that is not one address matches nothing', () => {
    const filter = filterOf('example.com');
    for (const address of ['', 'example.com', 'a@b@example.com', 'Example <noreply@example.com']) {
      expect(senderMatches({ from: { address }, dkim: 'pass' }, filter)).toBe('other-sender');
    }
    expect(
      senderMatches({ from: { address: '<noreply@example.com>' }, dkim: 'pass' }, filter),
    ).toBe('match');
  });
});

describe('the registrable domain', () => {
  test('is the last two labels, or three under a multi-part suffix', () => {
    expect(registrableDomain('example.com')).toBe('example.com');
    expect(registrableDomain('a.b.example.com')).toBe('example.com');
    expect(registrableDomain('login.shop.example.co.uk')).toBe('example.co.uk');
    expect(registrableDomain('EXAMPLE.COM.')).toBe('example.com');
    expect(registrableDomain('team.github.io')).toBe('team.github.io');
  });

  test('is none for a bare suffix, an address or a non-host', () => {
    for (const host of ['co.uk', 'github.io', '192.168.1.1', 'localhost', '', 'a b.com']) {
      expect(registrableDomain(host)).toBeNull();
    }
  });
});

describe('HTML as text', () => {
  test('drops style, script, comments and hidden elements; marks bold and large text', () => {
    const got = htmlToText(
      '<style>.x{display:none}</style><script>var c = "111111";</script><!-- 222222 --><p class="x">333333</p><p style="visibility:hidden">444444</p><p>Code <b>555555</b></p><div style="font-size:24px">666666</div>',
    );
    expect(got.text).toBe('Code 555555\n666666\n');
    expect(got.hidden).toContain('333333');
    expect(got.hidden).toContain('444444');
    expect(got.hidden).not.toContain('111111');
    expect(got.hidden).not.toContain('222222');
    expect(got.marks).toEqual([
      [5, 11],
      [12, 18],
    ]);
  });

  test('records anchors with their text, and whether hidden or an image', () => {
    const got = htmlToText(
      '<a href="https://example.com/a">Sign <b>in</b></a><span style="display:none"><a href="https://example.com/b">x</a></span><a href="https://example.com/c"><img src="i.png"></a>',
    );
    expect(
      got.anchors.map(({ href, text, hidden, image }) => ({ href, text, hidden, image })),
    ).toEqual([
      { href: 'https://example.com/a', text: 'Sign in', hidden: false, image: false },
      { href: 'https://example.com/b', text: '', hidden: true, image: false },
      { href: 'https://example.com/c', text: '', hidden: false, image: true },
    ]);
  });

  test('a universal hiding rule hides everything', () => {
    const got = htmlToText('<style>*{display:none}</style><p>Your verification code is 482913</p>');
    expect(got.text).toBe('');
  });
});

describe('enormous and hostile mails', () => {
  const FIVE_MB = 5 * 1024 * 1024;

  test('a 5 MB text body: the code at its start is found, one past 200 kB is not', () => {
    const filler = 'lorem ipsum '.repeat(Math.ceil(FIVE_MB / 12));
    const early = extract(
      mail({ subject: 'Your code', text: `Your verification code is 482913.\n${filler}` }),
    );
    expect(early.code).toEqual(one('482913'));
    const late = extract(
      mail({ subject: 'Your code', text: `${filler}\nYour verification code is 482913.` }),
    );
    expect(filler.length).toBeGreaterThan(MAX_TEXT);
    expect(late.code).toEqual(NONE);
  });

  test('a 5 MB HTML body of nested tags is read to its cap; past the depth limit all is hidden', () => {
    const html = `<p>Your verification code is 482913</p>${'<b>'.repeat(Math.ceil(FIVE_MB / 3))}Your verification code is 999999`;
    expect(extract(mail({ subject: 'Your code', html })).code).toEqual(one('482913'));
    const deep = `<p>Your verification code is 482913</p>${'<span>'.repeat(600)}Your verification code is 999999`;
    expect(extract(mail({ subject: 'Your code', html: deep })).code).toEqual(one('482913'));
  });

  test('bodies built to make a scan go back and forth (1 MB each, five times the cap)', () => {
    const MB = 1024 * 1024;
    const hostile = [
      '1-'.repeat(MB / 2),
      '&'.repeat(MB),
      '&#'.repeat(MB / 2),
      'https://'.repeat(MB / 8),
      'code '.repeat(MB / 4),
      '<a href="'.repeat(MB / 8),
      '<style>'.repeat(MB / 8),
      '<!--'.repeat(MB / 4),
      `${'.'.repeat(MB)}482913`,
      '9 '.repeat(MB / 2),
      'A1'.repeat(MB / 2),
      '<p style="display:none">'.repeat(MB / 16),
      '#:'.repeat(MB / 2),
    ];
    for (const body of hostile) {
      for (const got of [
        extract(mail({ subject: 'Your code', text: body })),
        extract(mail({ subject: 'Your code', html: body })),
      ]) {
        expect(got.code.kind === 'none' || got.code.kind === 'one').toBe(true);
      }
    }
  });

  test('a mail with many links weighs a bounded number of them', () => {
    const html = '<p><a href="https://example.com/magic?token=t">Sign in</a></p>'.repeat(20_000);
    const got = extract(mail({ subject: 'Sign in', html }));
    expect(got.link).toEqual(one('https://example.com/magic?token=t'));
  });
});
