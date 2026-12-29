import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The role's nightly backup (ansible/roles/vitrine/tasks/backup.yml), read as it is written. */

interface Task {
  name: string;
  block?: Task[];
  [module: string]: unknown;
}

const tasks = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, '../ansible/roles/vitrine/tasks/backup.yml'), 'utf8'),
) as Task[];
const off = tasks.find((task) => task.name.startsWith('Nightly backup, off'))?.block ?? [];

const at = (wanted: (task: Task) => boolean) => off.findIndex(wanted);

describe('the nightly backup turned off again', () => {
  test('the timer is stopped, then disabled, then its units go', () => {
    const stops = at((task) => {
      const unit = task['ansible.builtin.systemd_service'] as Record<string, unknown> | undefined;
      return unit?.state === 'stopped' && !('enabled' in unit);
    });
    const disables = at((task) => {
      const run = task['ansible.builtin.command'] as { argv?: string[] } | undefined;
      return run?.argv?.includes('disable') ?? false;
    });
    const goes = at((task) => {
      const file = task['ansible.builtin.file'] as Record<string, unknown> | undefined;
      return file?.state === 'absent';
    });
    expect(stops).toBeGreaterThanOrEqual(0);
    expect(disables).toBeGreaterThan(stops);
    expect(goes).toBeGreaterThan(disables);
  });

  test('both units are disabled: a link to either would stay behind', () => {
    const argv = off
      .map((task) => (task['ansible.builtin.command'] as { argv?: string[] } | undefined)?.argv)
      .find((words) => words?.includes('disable'));
    expect(argv).toEqual([
      'systemctl',
      '--user',
      'disable',
      'vitrine-backup.timer',
      'vitrine-backup.service',
    ]);
  });
});
