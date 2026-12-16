import { describe, expect, test } from 'bun:test';
import { MASTER_DRAFT, masterBox, sessionBox } from './prompt-box';

describe('one prompt box, configured per page', () => {
  test("a session's chat: files after @, commands after /, attachments, history, its own draft, the terminal's input and the costly-send confirm on its send", () => {
    expect(sessionBox('h1')).toEqual({
      at: 'files',
      slash: true,
      attach: true,
      draft: 'h1',
      history: true,
      terminal: true,
      cold: 'send',
    });
  });

  test('a chat with no hosted session keeps no draft', () => {
    expect(sessionBox(null).draft).toBeNull();
  });

  test('the Master page: sessions after @, no / menu, no attachments, no history; its draft kept; the confirm guards Send as mine', () => {
    expect(masterBox()).toEqual({
      at: 'sessions',
      slash: false,
      attach: false,
      draft: MASTER_DRAFT,
      history: false,
      terminal: false,
      cold: 'extra',
    });
  });

  test("the master's draft never takes a session's place", () => {
    expect(MASTER_DRAFT).not.toMatch(/^[0-9a-f-]{8,}$/);
    expect(sessionBox(MASTER_DRAFT).draft).toBe(MASTER_DRAFT);
  });
});
