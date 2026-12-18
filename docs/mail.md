# Mail codes

Sessions will get the verification code or sign-in link a site e-mails, and never the rest of the mail. **Not reachable yet:** no command, route, setting or mailbox uses any of this. Built so far: the extractor, which reads one mail already fetched and decoded and answers its class and its code and link candidates. The IMAP reader, `vitrine mail`, the Mailboxes dialog and the rest come in later stages.

Files: the extractor `src/core/mail/extract.ts`, HTML as text `src/core/mail/html.ts`, the sender and its registrable domain `src/core/mail/sender.ts`, the words, formats and host lists `src/core/mail/formats.ts`. Tests: `tests/mail-extract.test.ts` over the invented mails in `tests/mail-fixtures.ts`.

## The answer

`extract(mail, { allowReset })` takes the From address (a display name is carried but never read), the subject, the date, `List-Id`, `Precedence`, `List-Unsubscribe`, the DKIM result the caller filled from `Authentication-Results` (`pass`, `fail`, `absent`), and the text and HTML parts. It answers:

| Field | What |
|---|---|
| `class` | `verification`, `sign-in-link`, `password-reset`, `bulk` or `other` |
| `codes`, `links` | Candidates, best first, each with its score and why; a code also as the mail shows it ("123 456"), a link with its host and whether it is a tracker's |
| `code`, `link` | The pick: `one`, `ambiguous` (up to three), `none`, or `refused` for a reset mail |
| `refusedHosts` | Hosts of links that scored but failed the host rule, for the record |

No model, no `eval`, no network. At most 200 kB of each part is read and the rest ignored, every scan is one pass or a bounded slice, and no regular expression can backtrack over the mail, so a 5 MB or hostile mail costs a fixed amount of work.

## Which mails count

- `List-Id`, or `Precedence: bulk`, `list` or `junk`: class `bulk`, nothing returned.
- `List-Unsubscribe` with no verification word in the subject and no code in a known format: `bulk`, nothing returned. Transactional senders add the header too, so a verification subject or a known format keeps the mail.
- A password-reset mail is refused unless `allowReset` (see below).

## The text read

The text part, else the HTML as text. The HTML is read without a dependency: style, script, title, template and comments are dropped, entities decoded, invisible characters (zero-width spaces and joiners, soft hyphens) removed, a line per block or table cell. **Hidden elements are dropped with everything in them**, since a hostile mail could hide a second code or link there: `display:none`, `visibility:hidden`, a font size, width or height of 1px or less, opacity under 0.1, `mso-hide:all`, a transparent colour, text pushed far off-screen, `hidden`, `aria-hidden="true"`, a closed `<details>`, and whatever class, id, tag or attribute a `<style>` rule hides, inside a media query too. Where the parse is unsure it hides: an element left open hides what follows, a trailing `/` does not close an element (as in a browser), more than 512 open elements hide the rest, a universal or negating hiding selector hides everything. When both parts exist, a code or link the text part shows but the HTML only hides is dropped.

Nothing from the footer on is read: the line of the first unsubscribe word ("unsubscribe", "opt out", a few languages), "©", "all rights reserved", "PO box" or "you received this".

## Codes

1. **Known formats first** (`KNOWN_FORMATS`): the text before the code ends with a phrase such as "your verification code is", "security code", "login code", "Ihr Bestätigungscode lautet", "votre code de vérification est", "váš ověřovací kód je" (a colon, dash or quote between allowed), unless the word before the phrase is a never-label ("booking confirmation code"); or the text after starts "is your" and "code" follows within 40 characters, with no never-label between ("is your discount code" is not one). When any code stands in a known format, only those count.
2. **Otherwise candidates:** 4 to 10 digits; two groups of the same length, 3 to 5 digits, joined by one space or one dash ("123 456", "1234-5678"), returned without it; or 6 to 8 capitals and digits with at least one of each.

**Never a candidate:**

| What | How it is told |
|---|---|
| A year | Four digits from 1900 to 2099 (a known format may still name one) |
| A time, date, decimal or thousands figure | Digit groups joined by `:`, `,`, `.`, `/` or `-` other than the one dash above |
| An identifier | Letters and digits glued by `-`, `.`, `/` or `_` ("REF-123456") |
| A price | A currency symbol or code next to it, one space allowed (`$`, `€`, `Kč`, `USD`, ...) |
| A phone, card or account number | Three or more digit groups one space apart, groups after `+`, or a label |
| Digits in a URL or a colour | Inside a web address, or after `#`, `=`, `@`, `&`, `?` |
| A labelled number | After "order", "invoice", "receipt", "account", "booking", "tracking", "promo", "discount", "coupon", "phone", "call", "fax" and the rest of `NEVER_LABELS`, in the same sentence, words such as "number", "no.", "code", "is", "at" skipped between; or after `#` |
| Anything in the footer or hidden | Above |

**Scoring:** +10 in a known format; +3 in the subject; +3 within 80 characters of a verification word ("code", "verify", "one-time", "OTP", "passcode", "sign in", "log in", "confirm", "2FA", and the same in German, French, Spanish, Czech, Italian and Portuguese: `VERIFICATION_WORDS`); +2 when set apart: alone in its line or table cell, or in bold, a heading or a font of 20px or more in the HTML (when the text part is read, the same value set apart in the HTML counts); +1 for exactly six characters. A code needs 3 points, and the mail a verification word somewhere in its subject or body. A value seen several times is one candidate with the best of each.

## Links

HTTPS only, from the HTML's visible `href`s (scored by their text, or by the text before them when the text is the address) and from the addresses in the text read (scored by the text before them in their sentence, or the line above when the address starts its line). Dropped: `http`, a user name before the host, more than 2,048 characters, social sites, image files, links whose text or path says unsubscribe, preferences, privacy, help, support, terms, legal or "view in browser", and image-only links.

**Scoring:** +3 for a link word in its text ("verify", "confirm", "magic", "sign in", "log in", "activate", a few languages: `LINK_WORDS`); +2 for one in its path (`verif`, `confirm`, `magic`, `login`, `sign-in`, `activat`); +1 for a `token` or `code` query key. A link needs 2 points.

**Host rule:** the host shares the sender's registrable domain (`app.example.com` for a mail from `mail.example.com`) or is a known click tracker (`TRACKER_HOSTS`, a short list), whose path and query are not scored. Otherwise the link is refused and its host goes to `refusedHosts`. When a direct link to the sender's site scored, tracker links are not offered. Vitrine never opens a link: a one-time link would be spent.

**Registrable domain:** the last two labels of the host, or the last three when the last two are a multi-part suffix in `MULTI_PART_SUFFIXES` (`co.uk`, `com.au`, `co.jp`, hosting platforms such as `github.io`); an IP address or a bare suffix has none. A small built-in list, no network; a full public-suffix list is a later choice.

## The pick

The best wins when it leads the next by 2 points. Otherwise `ambiguous` names up to three, those within 2 points of the best, in score order and then the order they appear. Codes and links are picked apart: `vitrine mail code` will take the one, `vitrine mail link` the other.

## Password-reset mails

A reset word in the subject ("reset", "forgot", "recover", "new password", a few languages: `RESET_WORDS`), a link that scored with a reset word in its path or text, or a reset word within 80 characters before the best code. The class is `password-reset` and, unless `allowReset`, the answer holds no candidate and `refused` for both picks. With `allowReset` a reset path also scores +2, so the reset link can be found. A reset link that did not score (a "forgot your password?" line under a sign-in code) does not make the mail a reset mail.

## The sender

`parseSenderFilter` reads `--from`: with `@` an exact address (a leading `@` makes it a domain), with `://` a site's address read as its host, with a dot a domain (`www.` dropped; a bare suffix such as `co.uk` refused), otherwise a site name. `senderMatches` compares the From address only, never a display name: the same address; the domain or one of its subdomains (`example.com` matches `mail.example.com`, never `notexample.com` or `example.com.evil.test`); or a registrable domain whose first label is the site name (`example` matches `example.com` and `example.co.uk`). A match whose `dkim` is `fail` is `unverified`; with no such header (`absent`) it stands.
