// What the mail extractor (extract.ts, html.ts, sender.ts) knows about mail, kept apart from its
// logic: the known code formats, the verification, reset and link words in a few languages, the
// labels that make a number never a code, the currencies, the footer markers, the links dropped,
// the click-tracker hosts and the multi-part suffixes. Every entry is assumed and checked against
// invented fixture mails (tests/mail-fixtures.ts), never against real mail. docs/mail.md has the
// rules these feed.

/**
 * Entries are lowercased. One ending in `*` matches any ending ("verif*": verify, verification);
 * any other must end there. Neither matches inside a longer word or number: "code" is found in
 * "Code:" but not in "barcode", "postcode" or "code12".
 */
export type WordList = readonly string[];

/** Words that make a mail a verification mail; +3 for a code within 80 characters of one. */
export const VERIFICATION_WORDS: WordList = [
  // English
  'code',
  'codes',
  'verif*',
  'one-time',
  'one time',
  'otp',
  'passcode',
  'sign in',
  'sign-in',
  'signin',
  'log in',
  'log-in',
  'login',
  'confirm*',
  '2fa',
  'two-factor',
  'authenticat*',
  // German
  'bestätigung*',
  'bestätigen',
  'verifizier*',
  'anmeld*',
  'einmalcode',
  'sicherheitscode',
  // French
  'vérif*',
  'connexion',
  'connecter',
  // Spanish
  'código',
  'códigos',
  'iniciar sesión',
  'inicio de sesión',
  // Czech
  'kód*',
  'ověř*',
  'přihlaš*',
  'přihláš*',
  'potvr*',
  'jednorázov*',
  // Italian and Portuguese
  'codice',
  'accedi',
  'accesso',
  'acesso',
];

/**
 * Words of a password-reset mail: in the subject, in a link's text, or within 80 characters
 * before the code. Such a mail is refused by default (docs/mail.md, "Password-reset mails").
 */
export const RESET_WORDS: WordList = [
  'reset*',
  'forgot*',
  'recover*',
  'new password',
  'zurücksetz*',
  'passwort vergessen',
  'neues passwort',
  'réinitialis*',
  'mot de passe oublié',
  'nouveau mot de passe',
  'restablec*',
  'olvidaste',
  'nueva contraseña',
  'obnovení hesla',
  'obnova hesla',
  'zapomenuté heslo',
  'nové heslo',
  'reimposta*',
  'redefini*',
];

/** Parts of a link's path (lowercased) that make it a password-reset link. */
export const RESET_PATH_WORDS: readonly string[] = [
  'reset',
  'forgot',
  'recover',
  'new-password',
  'new_password',
  'newpassword',
];

/**
 * The known formats, tried before any other rule; a code they name scores +10. Text around the
 * code is lowercased with spaces (and line breaks) collapsed to one.
 */
export interface KnownFormat {
  /** Shown in the candidate's why. */
  name: string;
  /**
   * The text right before the code, a trailing colon, dash or quote dropped, ends with one of
   * these, and the word before the phrase is not a never-label ("booking confirmation code").
   */
  before?: WordList;
  /**
   * The text right after the code starts with one of `starts`; one of `followedBy` follows within 40
   * characters, no never-label among the words between ("is your discount code" is not one).
   */
  after?: { starts: WordList; followedBy: WordList };
}

export const KNOWN_FORMATS: readonly KnownFormat[] = [
  {
    name: '… is your code',
    after: {
      starts: ['is your', 'ist dein', 'ist ihr', 'est votre', 'es tu', 'es su', 'je váš'],
      followedBy: ['code', 'kód', 'código', 'codice', 'otp', 'passcode'],
    },
  },
  {
    name: 'code is …',
    before: [
      'verification code is',
      'verification code',
      'security code is',
      'security code',
      'your code is',
      'one-time code is',
      'one-time code',
      'one-time passcode',
      'login code is',
      'login code',
      'sign-in code is',
      'sign-in code',
      'confirmation code is',
      'confirmation code',
      'authentication code is',
      'authentication code',
      'access code is',
      'otp is',
      'passcode is',
      'code below',
      // German
      'bestätigungscode lautet',
      'bestätigungscode',
      'ihr code lautet',
      'dein code lautet',
      'sicherheitscode',
      'verifizierungscode',
      // French
      'code de vérification est',
      'code de vérification',
      'votre code est',
      'code de confirmation',
      // Spanish
      'código de verificación es',
      'código de verificación',
      'tu código es',
      'su código es',
      // Czech
      'ověřovací kód je',
      'ověřovací kód',
      'váš kód je',
      'přihlašovací kód',
      // Italian
      'codice di verifica è',
      'codice di verifica',
    ],
  },
];

/**
 * A number right after one of these words, in the same sentence, is never a code. The words
 * between are skipped first when they are in LABEL_TAILS: "order number: 123456", "account no.
 * 12345678", "call us at 5550134", "booking confirmation code ABC123". Entries may end in `*`.
 */
export const NEVER_LABELS: WordList = [
  'order',
  'orders',
  'invoice',
  'receipt',
  'transaction',
  'payment',
  'reference',
  'ref',
  'booking',
  'reservation',
  'tracking',
  'shipment',
  'parcel',
  'package',
  'account',
  'customer',
  'member',
  'membership',
  'ticket',
  'case',
  'promo',
  'promotional',
  'discount',
  'coupon',
  'voucher',
  'gift',
  'card',
  'iban',
  'serial',
  'phone',
  'tel',
  'telephone',
  'mobile',
  'call',
  'fax',
  'whatsapp',
  'zip',
  'postcode',
  'postal',
  'flight',
  'room',
  'seat',
  'bestellung',
  'bestellnummer',
  'rechnung',
  'kundennummer',
  'commande',
  'facture',
  'pedido',
  'factura',
  'objednávk*',
  'faktur*',
  'ordine',
  'fattura',
];

/** Words skipped between a never-label and its number. */
export const LABEL_TAILS: ReadonlySet<string> = new Set([
  'code',
  'number',
  'numbers',
  'num',
  'no',
  'nr',
  'id',
  'n',
  'nummer',
  'numéro',
  'número',
  'numero',
  'číslo',
  'č',
  'confirmation',
  'ending',
  'is',
  'in',
  'of',
  'at',
  'on',
  'us',
]);

/** Words after which a full stop does not end the sentence ("Order no. 12345"). */
export const ABBREVIATIONS: ReadonlySet<string> = new Set(['no', 'nr', 'ref', 'tel', 'č', 'n']);

/** A number next to one of these (one space allowed) is a price. Words need a word boundary. */
export const CURRENCIES: readonly string[] = [
  '$',
  '€',
  '£',
  '¥',
  '₹',
  '₽',
  '₩',
  '₺',
  '₪',
  '฿',
  '₫',
  '¢',
  'usd',
  'eur',
  'gbp',
  'czk',
  'chf',
  'jpy',
  'aud',
  'cad',
  'nzd',
  'pln',
  'sek',
  'nok',
  'dkk',
  'huf',
  'inr',
  'cny',
  'rub',
  'brl',
  'mxn',
  'kč',
  'zł',
  'kr',
  'ft',
  'lei',
];

/**
 * The first line holding one of these (lowercased) starts the footer: nothing from there on is a
 * code or a link. Unsubscribe lines and the postal footer.
 */
export const FOOTER_MARKERS: readonly string[] = [
  'unsubscribe',
  'opt out',
  'opt-out',
  'abbestellen',
  'désabonner',
  'désinscri',
  'darse de baja',
  'cancelar suscripción',
  'odhlásit',
  'odhlášení',
  'disiscriviti',
  '©',
  '(c) 20',
  'all rights reserved',
  'alle rechte vorbehalten',
  'tous droits réservés',
  'todos los derechos reservados',
  'všechna práva vyhrazena',
  'p.o. box',
  'po box',
  'this email was sent to',
  'this e-mail was sent to',
  'this message was sent to',
  'you are receiving this',
  "you're receiving this",
  'you received this',
];

/** Words that score a link, in its text: +3. */
export const LINK_WORDS: WordList = [
  'verif*',
  'confirm*',
  'magic',
  'sign in',
  'sign-in',
  'signin',
  'log in',
  'log-in',
  'login',
  'activat*',
  'anmeld*',
  'bestätig*',
  'verifizier*',
  'aktivier*',
  'connexion',
  'se connecter',
  'vérif*',
  'iniciar sesión',
  'activar',
  'přihlás*',
  'přihlaš*',
  'potvr*',
  'ověř*',
  'aktivov*',
  'accedi',
  'entrar',
];

/** Parts of a link's path (lowercased) that score it: +2. */
export const LINK_PATH_WORDS: readonly string[] = [
  'verif',
  'confirm',
  'magic',
  'login',
  'log-in',
  'signin',
  'sign-in',
  'sign_in',
  'activat',
];

/** Query keys that score a link: +1. */
export const LINK_QUERY_KEYS: readonly string[] = ['token', 'code'];

/** A link whose text holds one of these words is dropped. */
export const DROP_LINK_WORDS: WordList = [
  'unsubscribe',
  'opt out',
  'opt-out',
  'preferences',
  'preference',
  'privacy',
  'help',
  'support',
  'faq',
  'terms',
  'legal',
  'view in browser',
  'view online',
  'web version',
  'abbestellen',
  'datenschutz',
  'hilfe',
  'désabonner',
  'confidentialité',
  'aide',
  'privacidad',
  'ayuda',
  'odhlásit',
  'nápověda',
];

/** A link whose path (lowercased) holds one of these is dropped. */
export const DROP_PATH_WORDS: readonly string[] = [
  'unsubscribe',
  'optout',
  'opt-out',
  'opt_out',
  'preferences',
  'privacy',
  'help',
  'support',
  'faq',
  'terms',
  'legal',
  'webversion',
  'view-in-browser',
];

/** Social sites: a link to one, or a subdomain of one, is dropped. */
export const SOCIAL_HOSTS: readonly string[] = [
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'pinterest.com',
  'threads.net',
  'reddit.com',
  'discord.gg',
  't.me',
  'wa.me',
  'bsky.app',
  'mastodon.social',
];

/** A link whose path ends in one of these is an image link, dropped. */
export const IMAGE_EXTENSIONS: readonly string[] = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.bmp',
  '.ico',
];

/**
 * Click trackers of mail services, which wrap a sender's links in their own host: a link on one
 * of these (or a subdomain) passes the host rule though it is not the sender's. Assumed, a short
 * list; a tracker link is offered only when no direct link to the sender's site scored.
 */
export const TRACKER_HOSTS: readonly string[] = [
  'sendgrid.net',
  'mandrillapp.com',
  'list-manage.com',
  'mailgun.org',
  'sparkpostmail.com',
  'mjt.lu',
  'rs6.net',
  'awstrack.me',
  'pstmrk.it',
  'createsend1.com',
  'cmail19.com',
  'cmail20.com',
  'exacttarget.com',
  'hubspotlinks.com',
  'safelinks.protection.outlook.com',
  'urldefense.com',
];

/**
 * Two-label public suffixes. The registrable domain is the last two labels of a host, or the
 * last three when its last two are one of these ("shop.example.co.uk" is "example.co.uk"). A
 * small built-in list, so no network and no large table; a full public-suffix list is a later
 * choice. A host that is itself one of these has no registrable domain.
 */
export const MULTI_PART_SUFFIXES: ReadonlySet<string> = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'net.uk',
  'sch.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.nz',
  'org.nz',
  'net.nz',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'go.jp',
  'co.kr',
  'or.kr',
  'com.br',
  'net.br',
  'org.br',
  'com.cn',
  'net.cn',
  'org.cn',
  'com.hk',
  'com.sg',
  'com.tw',
  'com.mx',
  'com.ar',
  'com.tr',
  'co.in',
  'net.in',
  'org.in',
  'co.za',
  'co.il',
  'com.my',
  'com.ph',
  'com.vn',
  'com.ua',
  'co.id',
  'com.pl',
  // Hosting platforms where each customer has a subdomain
  'github.io',
  'herokuapp.com',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'azurewebsites.net',
  'cloudfront.net',
  'appspot.com',
  'blogspot.com',
]);
