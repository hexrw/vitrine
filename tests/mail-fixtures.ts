// Invented mails for the mail extractor (tests/mail-extract.test.ts, src/core/mail/extract.ts).
// Every sender, address, code and link is made up, at example domains; none is copied from real
// mail. Each fixture says what it proves; many are built so that without the rule they prove,
// the answer would be ambiguous or wrong.
import type {
  AuthResult,
  ExtractOptions,
  MailClass,
  MailIn,
  Pick,
} from '../src/core/mail/extract.ts';
import type { SenderVerdict } from '../src/core/mail/sender.ts';

export interface Fixture {
  name: string;
  proves: string;
  mail: MailIn;
  options?: ExtractOptions;
  expect: {
    class: MailClass;
    code?: Pick;
    link?: Pick;
    refusedHosts?: string[];
  };
  /** `--from` filters checked against this mail's sender. */
  sender?: Array<{ filter: string; verdict: SenderVerdict }>;
}

export const NONE: Pick = { kind: 'none' };
export const REFUSED: Pick = { kind: 'refused', reason: 'password-reset' };
export const one = (value: string): Pick => ({ kind: 'one', value });
export const ambiguous = (...values: string[]): Pick => ({ kind: 'ambiguous', values });

export function mail(p: {
  from?: string;
  name?: string;
  subject?: string;
  text?: string;
  html?: string;
  headers?: MailIn['headers'];
  dkim?: AuthResult;
}): MailIn {
  return {
    from: { address: p.from ?? 'noreply@example.com', name: p.name },
    subject: p.subject ?? '',
    date: new Date('2026-12-18T10:00:00Z'),
    headers: p.headers ?? {},
    dkim: p.dkim ?? 'pass',
    text: p.text,
    html: p.html,
  };
}

export const FIXTURES: Fixture[] = [
  // Codes
  {
    name: 'plain text, known format',
    proves: 'a code after "Your verification code is" in the text part is picked',
    mail: mail({
      subject: 'Your Example sign-in code',
      text: 'Hi,\n\nYour verification code is 482913.\n\nIt expires in 10 minutes.',
    }),
    expect: { class: 'verification', code: one('482913'), link: NONE },
  },
  {
    name: 'HTML only',
    proves: 'a mail with no text part is read from its HTML, the code alone in a large bold cell',
    mail: mail({
      subject: 'Sign in to Example',
      html: '<html><body><table><tr><td>Use this code to sign in:</td></tr><tr><td style="font-size:32px"><strong>740129</strong></td></tr></table></body></html>',
    }),
    expect: { class: 'verification', code: one('740129') },
  },
  {
    name: 'code in the subject',
    proves: 'the subject is read: "482913 is your Example code" with a body that holds no code',
    mail: mail({ subject: '482913 is your Example code', text: 'Thanks for joining Example.' }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'digits with one space',
    proves: '"123 456" is one code, returned without the space',
    mail: mail({ subject: 'Your code', text: 'Your verification code is 123 456' }),
    expect: { class: 'verification', code: one('123456') },
  },
  {
    name: 'digits with one dash',
    proves: '"123-456" is one code, returned without the dash',
    mail: mail({ subject: 'Your code', text: 'Enter 123-456 to sign in to Example.' }),
    expect: { class: 'verification', code: one('123456') },
  },
  {
    name: 'capitals and digits, known format',
    proves: 'a code of 6 capitals and digits after "login code:" is picked',
    mail: mail({ subject: 'Example login', text: 'Your login code: K7P2QX' }),
    expect: { class: 'verification', code: one('K7P2QX') },
  },
  {
    name: 'capitals and digits near a verification word',
    proves: 'a 7-character code of capitals and digits counts by its distance to "verify" alone',
    mail: mail({
      subject: 'Verify your e-mail',
      text: 'Enter X9K4TB2 on the page to verify your address.',
    }),
    expect: { class: 'verification', code: one('X9K4TB2') },
  },
  {
    name: 'a price in crowns',
    proves: 'a number before "Kč" is a price, never a code (else 2499 ties: ambiguous)',
    mail: mail({
      subject: 'Confirm your e-mail',
      text: 'Enter 482913 to confirm your e-mail. Your plan costs 2499 Kč a month.',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a price in dollars',
    proves: 'a number after "$" is a price, never a code',
    mail: mail({ subject: 'Welcome', text: 'Sign in with 739104. Total due: $1250.' }),
    expect: { class: 'verification', code: one('739104') },
  },
  {
    name: 'a date and a time',
    proves: '"18.12.2026" and "10:42" are never codes',
    mail: mail({
      subject: 'Your sign-in code',
      text: 'Use 640218 to sign in.\nRequested on 18.12.2026 at 10:42 from a new device.',
    }),
    expect: { class: 'verification', code: one('640218') },
  },
  {
    name: 'a year',
    proves: 'a four-digit year near "log in" is never a code (else ambiguous)',
    mail: mail({
      subject: 'Welcome back',
      text: 'Since 2016 we have kept your account safe. Log in with 582039.',
    }),
    expect: { class: 'verification', code: one('582039') },
  },
  {
    name: 'an order number',
    proves: 'a number after "order" is never a code (else 55821934 ties: ambiguous)',
    mail: mail({
      subject: 'Confirm your e-mail',
      text: 'Thanks for order 55821934. To confirm your e-mail, enter 640218.',
    }),
    expect: { class: 'verification', code: one('640218') },
  },
  {
    name: 'a phone number after "call"',
    proves: 'a ten-digit number after "Call" is a phone number, never a code',
    mail: mail({
      subject: 'Verify your account',
      text: 'To verify, enter 902114. Questions? Call 4155550134.',
    }),
    expect: { class: 'verification', code: one('902114') },
  },
  {
    name: 'a phone number after "+"',
    proves: 'digit groups after "+" are a phone number, never a code',
    mail: mail({
      subject: 'Verify your account',
      text: 'To verify, enter 902114. Support line +44 7700900123.',
    }),
    expect: { class: 'verification', code: one('902114') },
  },
  {
    name: 'an invoice number after "#"',
    proves: 'a number after "#" is never a code (else 20931 ties: ambiguous)',
    mail: mail({
      subject: 'Your Example invoice',
      text: 'Invoice #20931 is attached. Sign in with 318406.',
    }),
    expect: { class: 'verification', code: one('318406') },
  },
  {
    name: 'a colour',
    proves: '"#A1B2C3" is a colour, never a code (else ambiguous)',
    mail: mail({ subject: 'Welcome', text: 'Enter 551203 to verify. Brand colour #A1B2C3.' }),
    expect: { class: 'verification', code: one('551203') },
  },
  {
    name: 'a code only inside a web address',
    proves: 'digits inside a URL are never a code; the URL is the sign-in link',
    mail: mail({
      subject: 'Verify your e-mail address',
      text: 'Click https://example.com/verify?code=551234 to verify your address.',
    }),
    expect: {
      class: 'sign-in-link',
      code: NONE,
      link: one('https://example.com/verify?code=551234'),
    },
  },
  {
    name: 'after the unsubscribe line',
    proves: 'nothing from the unsubscribe line on is read (else 1200 ties: ambiguous)',
    mail: mail({
      subject: 'Your login code',
      text: 'Sign in with 482913.\nUnsubscribe: reply STOP. Example Ltd, 1200 Market St',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'the postal footer',
    proves: 'nothing from the "©" line on is read (else 5521 ties: ambiguous)',
    mail: mail({
      subject: 'Welcome to Example',
      text: 'Use 482913 to confirm your sign-up.\n© Example Ltd, PO Box 5521, Springfield',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'two codes without a lead',
    proves: 'two codes of equal score give "ambiguous" with both, in order',
    mail: mail({
      subject: 'Your codes',
      text: 'Use 482913 to sign in, or 739104 to confirm your phone.',
    }),
    expect: { class: 'verification', code: ambiguous('482913', '739104') },
  },
  {
    name: 'four codes without a lead',
    proves: '"ambiguous" names at most three',
    mail: mail({
      subject: 'Your codes',
      text: 'Codes: 482913, 739104, 551203 and 640218. Use any to sign in.',
    }),
    expect: { class: 'verification', code: ambiguous('482913', '739104', '551203') },
  },
  {
    name: 'bold leads by two',
    proves: '+2 for a code the HTML sets in bold makes it lead by 2 (else ambiguous)',
    mail: mail({
      subject: 'Your code',
      html: '<p>Use <b>482913</b> to sign in. The code 739104 we sent before no longer works.</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a known format wins',
    proves: 'a code in a known format is picked over one only near a verification word',
    mail: mail({
      subject: 'Sign in',
      text: 'Enter 739104 on the sign-in page.\nYour verification code is 482913.',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a known format holding a year-like code',
    proves: 'the year rule does not apply to a code a known format names',
    mail: mail({ subject: 'Your code', text: 'Your verification code is 2024.' }),
    expect: { class: 'verification', code: one('2024') },
  },
  {
    name: 'no verification word',
    proves: 'a mail with numbers but no verification word yields no code',
    mail: mail({ subject: 'Dinner on Friday', text: 'Your table for 4 is booked for 1930.' }),
    expect: { class: 'other', code: NONE, link: NONE },
  },
  {
    name: 'entities',
    proves: 'HTML entities are decoded before reading ("&#52;82913" is 482913)',
    mail: mail({ subject: 'Your code', html: '<p>Your verification code is &#52;82913</p>' }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'invisible characters inside a code',
    proves: 'zero-width characters a reader does not see are dropped ("48&zwnj;29&#8203;13")',
    mail: mail({
      subject: 'Your code',
      html: '<p>Your verification code is 48&zwnj;29&#8203;13</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },

  // Languages
  {
    name: 'German',
    proves: '"Ihr Bestätigungscode lautet:" is a known format',
    mail: mail({ subject: 'Ihr Bestätigungscode', text: 'Ihr Bestätigungscode lautet: 482913' }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'French',
    proves: '"Votre code de vérification est" is a known format',
    mail: mail({ subject: 'Votre code', text: 'Votre code de vérification est 553201.' }),
    expect: { class: 'verification', code: one('553201') },
  },
  {
    name: 'Czech',
    proves: '"Váš ověřovací kód je" is a known format',
    mail: mail({ subject: 'Ověření', text: 'Váš ověřovací kód je 774120.' }),
    expect: { class: 'verification', code: one('774120') },
  },
  {
    name: 'Spanish',
    proves: 'a code near "iniciar sesión" counts with no known format',
    mail: mail({ subject: 'Tu código', text: 'Introduce 660913 para iniciar sesión.' }),
    expect: { class: 'verification', code: one('660913') },
  },

  // Hidden text
  {
    name: 'a hidden preheader in HTML',
    proves: 'a second code in a display:none preheader is ignored (else ambiguous)',
    mail: mail({
      subject: 'Your Example verification code',
      html: '<div style="display:none;max-height:0;overflow:hidden">Your verification code is 999999</div><p>Your verification code is 482913</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a hidden preheader copied into the text part',
    proves: 'a code the text part shows but the HTML only hides is dropped',
    mail: mail({
      subject: 'Your Example verification code',
      text: 'Your verification code is 999999\n\nYour verification code is 482913.',
      html: '<div style="display:none;max-height:0;overflow:hidden">Your verification code is 999999</div><p>Your verification code is 482913</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a class a style block hides',
    proves: 'an element whose class a <style> rule hides is hidden',
    mail: mail({
      subject: 'Your code',
      html: '<style>.pre { display: none !important; }</style><span class="pre">Sign-in code: 111111</span><p>Your sign-in code is 482913</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a class hidden inside a media query',
    proves: 'a hiding rule inside @media counts everywhere',
    mail: mail({
      subject: 'Your code',
      html: '<style>@media screen and (min-width:1px){ .m { display:none } }</style><p class="m">Your verification code is 111111</p><p>Your verification code is 482913</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a font size of 0',
    proves: 'text in font-size:0 is hidden (else 777777 ties: ambiguous)',
    mail: mail({
      subject: 'Your code',
      html: '<p>Enter <span style="font-size:0">777777 or </span>482913 to sign in.</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'the hidden attribute',
    proves: 'an element with `hidden` is hidden',
    mail: mail({
      subject: 'Your code',
      html: '<p><span hidden>Your verification code is 111111</span>Your verification code is 482913</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'a self-closed hidden span',
    proves: '`<span style="display:none"/>` hides what follows, as a browser does',
    mail: mail({
      subject: 'Your code',
      html: '<p>Your verification code is 482913</p><span style="display:none"/><p>Your verification code is 999999</p>',
    }),
    expect: { class: 'verification', code: one('482913') },
  },

  // Bulk
  {
    name: 'a marketing mail with a discount code',
    proves: 'List-Unsubscribe with no verification word in the subject: bulk, nothing returned',
    mail: mail({
      from: 'news@example.com',
      subject: 'Winter sale ends tonight',
      headers: { listUnsubscribe: '<https://example.com/unsub>' },
      text: 'Use code WINTER25 at checkout for 25% off everything.',
    }),
    expect: { class: 'bulk', code: NONE, link: NONE },
  },
  {
    name: 'a List-Id mail',
    proves: 'a mail with List-Id is bulk even when it holds a code',
    mail: mail({
      subject: 'Your verification code',
      headers: { listId: '<alerts.example.com>' },
      text: 'Your verification code is 482913',
    }),
    expect: { class: 'bulk', code: NONE },
  },
  {
    name: 'Precedence: bulk',
    proves: 'a mail with Precedence: bulk is bulk',
    mail: mail({
      subject: 'Your verification code',
      headers: { precedence: 'bulk' },
      text: 'Your verification code is 482913',
    }),
    expect: { class: 'bulk', code: NONE },
  },
  {
    name: 'List-Unsubscribe with a verification subject',
    proves: 'a transactional mail with List-Unsubscribe still counts when its subject says so',
    mail: mail({
      subject: 'Your Example verification code',
      headers: { listUnsubscribe: '<mailto:unsub@example.com>' },
      text: 'Enter 482913 to sign in.',
    }),
    expect: { class: 'verification', code: one('482913') },
  },
  {
    name: 'List-Unsubscribe with a known format',
    proves:
      'a List-Unsubscribe mail with a neutral subject counts when a known format names a code',
    mail: mail({
      subject: 'Welcome to Example',
      headers: { listUnsubscribe: '<mailto:unsub@example.com>' },
      text: 'Your verification code is 482913.',
    }),
    expect: { class: 'verification', code: one('482913') },
  },

  // Links
  {
    name: 'a magic link behind a click tracker',
    proves: 'a link on a known tracker host passes the host rule; its text scores it',
    mail: mail({
      subject: 'Sign in to Example',
      html: '<p>Click the button to sign in.</p><a href="https://u1234.ct.sendgrid.net/ls/click?upn=abc123">Sign in to Example</a>',
    }),
    expect: {
      class: 'sign-in-link',
      code: NONE,
      link: one('https://u1234.ct.sendgrid.net/ls/click?upn=abc123'),
    },
  },
  {
    name: 'a link to a host that is not the sender',
    proves: "a sign-in link outside the sender's registrable domain is refused and its host noted",
    mail: mail({
      subject: 'Log in to Example',
      html: '<a href="https://example-login.net/magic?token=abc">Log in to Example</a>',
    }),
    expect: { class: 'other', link: NONE, refusedHosts: ['example-login.net'] },
  },
  {
    name: 'a hidden link',
    proves: 'a link inside a hidden element is ignored (else two links tie: ambiguous)',
    mail: mail({
      subject: 'Sign in to Example',
      html: '<div style="display:none"><a href="https://example.com/magic?token=hidden1">Sign in</a></div><p><a href="https://example.com/magic?token=shown2">Sign in to Example</a></p>',
    }),
    expect: { class: 'sign-in-link', link: one('https://example.com/magic?token=shown2') },
  },
  {
    name: 'an http link',
    proves: 'only HTTPS links count',
    mail: mail({
      subject: 'Sign in to Example',
      html: '<p><a href="http://example.com/magic?token=abc">Sign in</a></p>',
    }),
    expect: { class: 'other', link: NONE, refusedHosts: [] },
  },
  {
    name: 'privacy, social and image links',
    proves: 'privacy, social and image-only links are dropped, not offered nor refused',
    mail: mail({
      subject: 'Log in to Example',
      html: '<p><a href="https://example.com/login/magic?token=t1">Log in</a></p><p><a href="https://example.com/privacy/confirm?token=t2">Confirm privacy settings</a></p><p><a href="https://twitter.com/example/login">Log in with Twitter</a></p><p><a href="https://example.com/login/magic?token=t3"><img src="https://example.com/button.png" alt="Log in"></a></p>',
    }),
    expect: {
      class: 'sign-in-link',
      link: one('https://example.com/login/magic?token=t1'),
      refusedHosts: [],
    },
  },
  {
    name: 'a link with a user name before the host',
    proves: '"https://example.com@other.example/" is dropped: its host is not what it shows',
    mail: mail({
      subject: 'Log in to Example',
      html: '<p><a href="https://example.com@evil.example/login">Log in</a></p>',
    }),
    expect: { class: 'other', link: NONE, refusedHosts: [] },
  },
  {
    name: 'a tracker link and a direct link',
    proves: 'the direct link to the sender is offered over a tracker link (else ambiguous)',
    mail: mail({
      subject: 'Sign in to Example',
      html: '<p><a href="https://click.sendgrid.net/ls/click?upn=x1">Sign in</a></p><p>Or paste this link: https://example.com/magic?token=abc</p>',
    }),
    expect: { class: 'sign-in-link', link: one('https://example.com/magic?token=abc') },
  },
  {
    name: 'a link on a sibling subdomain',
    proves: 'a link on app.example.com counts for a mail from mail.example.com',
    mail: mail({
      from: 'noreply@mail.example.com',
      subject: 'Verify your e-mail',
      html: '<p><a href="https://app.example.com/verify?token=t">Verify your e-mail</a></p>',
    }),
    expect: { class: 'sign-in-link', link: one('https://app.example.com/verify?token=t') },
  },
  {
    name: 'a multi-part suffix',
    proves: 'under co.uk the registrable domain has three labels: other.co.uk is another site',
    mail: mail({
      from: 'noreply@shop.example.co.uk',
      subject: 'Verify your e-mail',
      html: '<p><a href="https://login.example.co.uk/verify?token=a">Verify</a></p><p><a href="https://other.co.uk/verify?token=b">Verify here</a></p>',
    }),
    expect: {
      class: 'sign-in-link',
      link: one('https://login.example.co.uk/verify?token=a'),
      refusedHosts: ['other.co.uk'],
    },
  },
  {
    name: 'a magic link in plain text',
    proves: 'a link in the text part is scored by the line above it and its path',
    mail: mail({
      subject: 'Your sign-in link',
      text: 'Sign in to Example:\nhttps://example.com/auth/magic?token=abc123\nThe link expires in 15 minutes.',
    }),
    expect: {
      class: 'sign-in-link',
      code: NONE,
      link: one('https://example.com/auth/magic?token=abc123'),
    },
  },

  // Password reset
  {
    name: 'a reset mail by its subject',
    proves: 'a reset mail is classed as such and nothing is handed out',
    mail: mail({
      subject: 'Reset your Example password',
      html: '<p><a href="https://example.com/password/reset?token=xyz">Choose a new password</a></p>',
    }),
    expect: { class: 'password-reset', code: REFUSED, link: REFUSED },
  },
  {
    name: 'a reset mail by its link path',
    proves: 'a sign-in-looking link whose path says reset makes the mail a reset mail',
    mail: mail({
      subject: 'Action needed on your Example account',
      html: '<p>Someone asked to change your password.</p><p><a href="https://example.com/reset-password/confirm?token=t1">Confirm it was you</a></p>',
    }),
    expect: { class: 'password-reset', code: REFUSED, link: REFUSED },
  },
  {
    name: 'a reset mail where reset links are allowed',
    proves: 'with allowReset the reset link is returned, the class still says reset',
    mail: mail({
      subject: 'Reset your Example password',
      html: '<p><a href="https://example.com/password/reset?token=xyz">Choose a new password</a></p>',
    }),
    options: { allowReset: true },
    expect: {
      class: 'password-reset',
      code: NONE,
      link: one('https://example.com/password/reset?token=xyz'),
    },
  },
  {
    name: 'a reset code',
    proves: 'a reset word just before the code makes it a reset mail',
    mail: mail({
      subject: 'Your Example code',
      text: 'Here is the code to reset your password: 482913',
    }),
    expect: { class: 'password-reset', code: REFUSED },
  },
  {
    name: 'a sign-in code with a reset link below',
    proves: 'a reset link that is no sign-in link does not make a code mail a reset mail',
    mail: mail({
      subject: 'Your sign-in code',
      text: "Your sign-in code is 482913.\nDidn't ask for it? Reset your password at https://example.com/password/reset",
    }),
    expect: { class: 'verification', code: one('482913'), link: NONE },
  },

  // The sender
  {
    name: 'a display name that pretends',
    proves: 'the filter reads the From address; the display name "Example Security" never counts',
    mail: mail({
      from: 'security@examp1e-alerts.test',
      name: 'Example Security <security@example.com>',
      subject: 'Your Example sign-in code',
      text: 'Your sign-in code is 482913.',
    }),
    expect: { class: 'verification', code: one('482913') },
    sender: [
      { filter: 'example', verdict: 'other-sender' },
      { filter: 'example.com', verdict: 'other-sender' },
      { filter: 'security@example.com', verdict: 'other-sender' },
      { filter: 'examp1e-alerts.test', verdict: 'match' },
    ],
  },
  {
    name: 'a subdomain sender',
    proves: "a domain or site filter matches the sender's subdomains; a sibling does not",
    mail: mail({
      from: 'NoReply@Mail.Example.com',
      subject: 'Your code',
      text: 'Your verification code is 482913.',
    }),
    expect: { class: 'verification', code: one('482913') },
    sender: [
      { filter: 'example.com', verdict: 'match' },
      { filter: 'example', verdict: 'match' },
      { filter: 'mail.example.com', verdict: 'match' },
      { filter: '@example.com', verdict: 'match' },
      { filter: 'https://www.example.com/login', verdict: 'match' },
      { filter: 'noreply@mail.example.com', verdict: 'match' },
      { filter: 'app.example.com', verdict: 'other-sender' },
      { filter: 'noreply@example.com', verdict: 'other-sender' },
    ],
  },
  {
    name: 'a look-alike domain',
    proves: '"notexample.com" and "example.com.evil.test" are not example.com',
    mail: mail({
      from: 'noreply@example.com.evil.test',
      subject: 'Your code',
      text: 'Your verification code is 482913.',
    }),
    expect: { class: 'verification', code: one('482913') },
    sender: [
      { filter: 'example.com', verdict: 'other-sender' },
      { filter: 'example', verdict: 'other-sender' },
      { filter: 'evil.test', verdict: 'match' },
    ],
  },
  {
    name: 'a sender whose domain only ends like the filter',
    proves: 'a domain filter matches at a label boundary only',
    mail: mail({
      from: 'noreply@notexample.com',
      subject: 'Your code',
      text: 'Your verification code is 482913.',
    }),
    expect: { class: 'verification', code: one('482913') },
    sender: [
      { filter: 'example.com', verdict: 'other-sender' },
      { filter: 'example', verdict: 'other-sender' },
    ],
  },
  {
    name: 'a forged sender',
    proves: 'a matching From whose DKIM and DMARC failed is unverified',
    mail: mail({
      from: 'security@example.com',
      subject: 'Your code',
      text: 'Your verification code is 482913.',
      dkim: 'fail',
    }),
    expect: { class: 'verification', code: one('482913') },
    sender: [{ filter: 'example.com', verdict: 'unverified' }],
  },
  {
    name: 'a sender with no authentication header',
    proves: 'with no Authentication-Results the domain match stands',
    mail: mail({
      from: 'security@example.co.uk',
      subject: 'Your code',
      text: 'Your verification code is 482913.',
      dkim: 'absent',
    }),
    expect: { class: 'verification', code: one('482913') },
    sender: [
      { filter: 'example.co.uk', verdict: 'match' },
      { filter: 'example', verdict: 'match' },
    ],
  },
];
