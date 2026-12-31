// The help lists the commands in the order of ORDER (src/cli/commands.ts). A command without a
// place there sorts before all others, so it would open the help.
import { expect, test } from 'bun:test';
import { COMMANDS, ORDER } from '../src/cli/commands.ts';

test('every command has one place in the help’s order, and every place a command', () => {
  const names = COMMANDS.map((command) => command.name);
  expect(names.filter((name) => !ORDER.includes(name))).toEqual([]);
  expect(ORDER.filter((name) => !names.includes(name))).toEqual([]);
  expect(ORDER.filter((name, i) => ORDER.indexOf(name) !== i)).toEqual([]);
  expect(names).toEqual(ORDER);
});
