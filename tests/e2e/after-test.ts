// Taking away what a test made on the server, after the test and not in its `finally`: once the
// time limit is up every request there fails at once, and its error stands in the report in place
// of the step that hung. After the test the clean-up has time of its own, so the report names the
// step, and what the test made goes in that case too.
import { test } from '@playwright/test';

type Undo = () => unknown;

/**
 * `const afterTest = undoneAfterEachTest();` at the top of a spec, above its other hooks: one that
 * checks what a test left runs after this one. In a test, right after something is made:
 * `afterTest(() => page.request.delete(...))`. What was made last goes first, each of them also
 * when one before it failed.
 *
 * It gives back a function that does it at once, for a test that goes on without what it made:
 * `await cleanUp()`, then that the open page logged nothing when its session went.
 */
export function undoneAfterEachTest(
  hooks: { afterEach: (run: () => Promise<void>) => void } = test,
): (undo: Undo) => () => Promise<void> {
  const undos = new Set<Undo>();
  hooks.afterEach(async () => {
    const left = [...undos].reverse();
    undos.clear();
    const failed: unknown[] = [];
    for (const undo of left) {
      try {
        await undo();
      } catch (error) {
        failed.push(error);
      }
    }
    if (failed.length > 0) throw failed[0];
  });
  return (undo) => {
    undos.add(undo);
    return async () => {
      await undo();
      undos.delete(undo);
    };
  };
}
