// A scripted IMAP server for the reader's tests (src/core/mail/imap.ts): TLS with a self-signed
// certificate made here by openssl, a few invented folders and mails, and a record of every
// command. Any command outside the read-only list, any word that could change a mailbox, and any
// fetch that would mark a mail read is a violation the test fails on. Never a real provider,
// never real mail. A plain-text mode and a mode that never answers test the refusals.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, type Socket, createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tlsServer } from 'node:tls';

import { child } from './run-cli.ts';

export interface StubMail {
  uid: number;
  /** The whole mail, CRLF line ends. */
  raw: string;
  /** When the server received it, epoch ms. */
  internalDate: number;
  flags?: string[];
}

export interface StubFolder {
  /** As on the wire (modified UTF-7). */
  name: string;
  flags: string[];
  mails: StubMail[];
}

export interface StubOptions {
  user: string;
  password: string;
  folders: StubFolder[];
  /** Accept the connection and never answer. */
  hang?: boolean;
  /** No TLS: a plain-text server that greets at once. */
  plain?: boolean;
  /** LOGINDISABLED with AUTH=PLAIN and no SASL-IR: the client must use AUTHENTICATE. */
  loginDisabled?: boolean;
}

export interface ImapStub {
  port: number;
  /** The certificate to trust (PEM). */
  ca: string;
  /** Every command as received, literals shown in place. */
  commands: string[];
  /** What broke the read-only rule; a test expects none. */
  violations: string[];
  /** Every byte received (after TLS), as latin1. */
  received(): string;
  close(): Promise<void>;
}

const ALLOWED = new Set([
  'CAPABILITY',
  'LOGIN',
  'AUTHENTICATE',
  'LIST',
  'EXAMINE',
  'UID',
  'LOGOUT',
]);
/** Words that would change a mailbox: never in anything the client writes. */
export const FORBIDDEN = /\b(?:STORE|COPY|MOVE|APPEND|EXPUNGE|DELETE|SELECT)\b/i;

let made: { key: string; cert: string } | null = null;

/** A self-signed certificate for 127.0.0.1 and localhost, made once per test file. */
export async function testCertificate(): Promise<{ key: string; cert: string }> {
  if (made) return made;
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-imap-cert-'));
  try {
    const config = join(dir, 'openssl.cnf');
    writeFileSync(
      config,
      [
        '[req]',
        'distinguished_name = dn',
        'x509_extensions = v3',
        'prompt = no',
        '[dn]',
        'CN = localhost',
        '[v3]',
        'subjectAltName = DNS:localhost,IP:127.0.0.1',
        'basicConstraints = critical,CA:TRUE',
        '',
      ].join('\n'),
    );
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    const ran = await child([
      'openssl',
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '2',
      '-config',
      config,
    ]);
    if (ran.code !== 0) throw new Error(`openssl could not make the test certificate: ${ran.err}`);
    made = { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
    return made;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

function internalDate(at: number): string {
  const d = new Date(at);
  return `${two(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} +0000`;
}

function dayStart(day: string): number {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(day);
  if (!m) return Number.NaN;
  return Date.UTC(Number(m[3]), MONTHS.indexOf(m[2] ?? ''), Number(m[1]));
}

const LITERAL = (i: number) => `<<literal ${i}>>`;

/** Arguments: quoted strings and literals as their content, atoms as they are. */
function words(text: string, literals: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === ' ') {
      i++;
      continue;
    }
    if (text[i] === '"') {
      let s = '';
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
        s += text[i] ?? '';
        i++;
      }
      i++;
      out.push(s);
      continue;
    }
    const lit = /^<<literal (\d+)>>/.exec(text.slice(i));
    if (lit) {
      out.push(literals[Number(lit[1])] ?? '');
      i += lit[0].length;
      continue;
    }
    let j = i;
    let depth = 0;
    while (j < text.length) {
      const c = text[j];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ' ' && depth <= 0) break;
      j++;
    }
    out.push(text.slice(i, j));
    i = j;
  }
  return out;
}

const headerBlock = (raw: string) => {
  const end = raw.indexOf('\r\n\r\n');
  return end === -1 ? raw : raw.slice(0, end);
};

function headerFields(raw: string, names: string[]): string {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const lines = headerBlock(raw).split('\r\n');
  const out: string[] = [];
  let keep = false;
  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (keep) out.push(line);
      continue;
    }
    keep = wanted.has(line.slice(0, line.indexOf(':')).trim().toLowerCase());
    if (keep) out.push(line);
  }
  return `${out.join('\r\n')}\r\n\r\n`;
}

/** Fetch items that would set \Seen: BODY[ or BINARY[ without .PEEK, RFC822 other than .SIZE or .HEADER. */
function marksSeen(items: string): boolean {
  for (const m of items.matchAll(/\b(BODY|BINARY)(\.PEEK)?\[/gi)) if (!m[2]) return true;
  for (const m of items.matchAll(/\bRFC822(\.\w+)?/gi)) {
    const tail = (m[1] ?? '').toUpperCase();
    if (tail !== '.SIZE' && tail !== '.HEADER') return true;
  }
  return false;
}

/** Starts a stub on 127.0.0.1 at a free port. */
export async function startImapStub(options: StubOptions): Promise<ImapStub> {
  const { key, cert } = await testCertificate();
  const commands: string[] = [];
  const violations: string[] = [];
  const raw: string[] = [];
  const sockets = new Set<Socket>();

  const session = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.on('data', (chunk: Buffer) => raw.push(chunk.toString('latin1')));
    if (options.hang) return;
    socket.write(`* OK [CAPABILITY IMAP4rev1] stub ready\r\n`);
    if (options.plain) return;
    let buf = Buffer.alloc(0);
    let text = '';
    const literals: string[] = [];
    let need = -1;
    let sasl: string | null = null;
    let signedIn = false;
    let folder: StubFolder | null = null;
    const send = (s: string | Buffer) => socket.write(s);

    const signIn = (tag: string, user: string, password: string) => {
      if (user === options.user && password === options.password) {
        signedIn = true;
        send(`${tag} OK signed in\r\n`);
      } else send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
    };

    const fetch = (tag: string, set: string, items: string) => {
      if (!folder) return send(`${tag} BAD no folder\r\n`);
      const uids = new Set(set.split(',').map(Number));
      const fields = /BODY\.PEEK\[HEADER\.FIELDS \(([^)]*)\)\]/i.exec(items);
      const partial = /BODY\.PEEK\[\]<(\d+)\.(\d+)>/i.exec(items);
      folder.mails.forEach((m, i) => {
        if (!uids.has(m.uid)) return;
        const bytes = Buffer.from(m.raw, 'utf8');
        const head = `* ${i + 1} FETCH (UID ${m.uid} FLAGS (${(m.flags ?? []).join(' ')}) INTERNALDATE "${internalDate(m.internalDate)}" RFC822.SIZE ${bytes.length}`;
        let literal: Buffer | null = null;
        let name = '';
        if (fields) {
          literal = Buffer.from(headerFields(m.raw, (fields[1] ?? '').split(' ')), 'utf8');
          name = `BODY[HEADER.FIELDS (${fields[1]})]`;
        } else if (partial) {
          const from = Number(partial[1]);
          literal = bytes.subarray(from, from + Number(partial[2]));
          name = `BODY[]<${from}>`;
        }
        if (literal) {
          send(`${head} ${name} {${literal.length}}\r\n`);
          send(literal);
          send(')\r\n');
        } else send(`${head})\r\n`);
      });
      send(`${tag} OK fetched\r\n`);
    };

    const search = (tag: string, args: string[]) => {
      if (!folder) return send(`${tag} BAD no folder\r\n`);
      let mails = folder.mails;
      for (let i = 0; i < args.length; i++) {
        const key = (args[i] ?? '').toUpperCase();
        const value = args[i + 1] ?? '';
        if (key === 'CHARSET') i++;
        else if (key === 'SINCE') {
          const at = dayStart(value);
          mails = mails.filter((m) => m.internalDate >= at);
          i++;
        } else if (key === 'FROM') {
          mails = mails.filter((m) =>
            headerFields(m.raw, ['from']).toLowerCase().includes(value.toLowerCase()),
          );
          i++;
        } else if (key === 'TEXT') {
          mails = mails.filter((m) => m.raw.toLowerCase().includes(value.toLowerCase()));
          i++;
        } else if (key !== 'ALL') {
          return send(`${tag} BAD unknown search key\r\n`);
        }
      }
      send(`* SEARCH${mails.map((m) => ` ${m.uid}`).join('')}\r\n${tag} OK searched\r\n`);
    };

    const handle = (command: string, lits: string[]) => {
      const space = command.indexOf(' ');
      const tag = command.slice(0, space);
      const rest = command.slice(space + 1);
      commands.push(rest);
      const args = words(rest, lits);
      const verb = (args[0] ?? '').toUpperCase();
      if (!ALLOWED.has(verb) || FORBIDDEN.test(rest)) {
        violations.push(rest);
        return send(`${tag} BAD not read-only\r\n`);
      }
      if (verb === 'CAPABILITY') {
        const auth = options.loginDisabled ? 'LOGINDISABLED AUTH=PLAIN' : 'AUTH=PLAIN';
        return send(`* CAPABILITY IMAP4rev1 SPECIAL-USE ${auth}\r\n${tag} OK\r\n`);
      }
      if (verb === 'LOGOUT') {
        send(`* BYE logging out\r\n${tag} OK\r\n`);
        socket.end();
        return;
      }
      if (verb === 'LOGIN') {
        if (options.loginDisabled) return send(`${tag} NO LOGIN is disabled\r\n`);
        return signIn(tag, args[1] ?? '', args[2] ?? '');
      }
      if (verb === 'AUTHENTICATE') {
        if (args[2]) {
          const [, user, password] = Buffer.from(args[2], 'base64').toString('utf8').split('\0');
          return signIn(tag, user ?? '', password ?? '');
        }
        sasl = tag;
        return send('+ \r\n');
      }
      if (!signedIn) return send(`${tag} BAD sign in first\r\n`);
      if (verb === 'LIST') {
        for (const f of options.folders) send(`* LIST (${f.flags.join(' ')}) "/" "${f.name}"\r\n`);
        return send(`${tag} OK listed\r\n`);
      }
      if (verb === 'EXAMINE') {
        const name = args[1] ?? '';
        folder =
          options.folders.find(
            (f) => f.name === name || (name.toUpperCase() === 'INBOX' && f.name === 'INBOX'),
          ) ?? null;
        if (!folder) return send(`${tag} NO no such folder\r\n`);
        return send(
          `* ${folder.mails.length} EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\n${tag} OK [READ-ONLY] examined\r\n`,
        );
      }
      // UID SEARCH or UID FETCH.
      const sub = (args[1] ?? '').toUpperCase();
      if (sub === 'SEARCH') return search(tag, args.slice(2));
      if (sub === 'FETCH') {
        const items = args.slice(3).join(' ');
        if (marksSeen(items)) {
          violations.push(rest);
          return send(`${tag} BAD would mark it read\r\n`);
        }
        return fetch(tag, args[2] ?? '', items);
      }
      violations.push(rest);
      send(`${tag} BAD not read-only\r\n`);
    };

    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (need >= 0) {
          if (buf.length < need) return;
          literals.push(buf.subarray(0, need).toString('utf8'));
          text += LITERAL(literals.length - 1);
          buf = buf.subarray(need);
          need = -1;
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl === -1) return;
        const line = buf.subarray(0, nl).toString('latin1');
        buf = buf.subarray(nl + 2);
        if (sasl !== null) {
          const tag = sasl;
          sasl = null;
          const [, user, password] = Buffer.from(line, 'base64').toString('utf8').split('\0');
          signIn(tag, user ?? '', password ?? '');
          continue;
        }
        const m = /\{(\d+)(\+?)\}$/.exec(line);
        if (m) {
          text += line.slice(0, m.index);
          need = Number(m[1]);
          if (!m[2]) send('+ go on\r\n');
          continue;
        }
        text += line;
        const command = text;
        text = '';
        handle(command, literals.splice(0));
      }
    });
  };

  const server: Server = options.plain ? tcpServer(session) : tlsServer({ key, cert }, session);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    ca: cert,
    commands,
    violations,
    received: () => raw.join(''),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
