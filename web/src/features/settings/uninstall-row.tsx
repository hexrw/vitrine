// Settings: the last row of the page's last group, how to take Vitrine off this machine: one
// sentence and `vitrine uninstall` to copy (src/cli/uninstall.ts; README, Uninstall).
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { copyText } from '@/features/terminal/clipboard';
import { HOOKS } from '@/lib/glossary-chat';
import { ROW_MENU } from '@/lib/glossary-menus';
import { SETTINGS } from '@/lib/glossary-settings';
import { matchesText } from '@/lib/settings-page';
import { Row } from './settings-group';

export const UNINSTALL_COMMAND = 'vitrine uninstall';

/** Every word the row shows, for the Settings page's search. */
export const UNINSTALL_WORDS = `${SETTINGS.uninstall} ${SETTINGS.uninstallAbout} ${UNINSTALL_COMMAND}`;

export function UninstallRow({ query = '' }: { query?: string }) {
  const copy = () => copyText(UNINSTALL_COMMAND, ROW_MENU.what.command);
  return (
    <Row
      title={SETTINGS.uninstall}
      description={
        <>
          {SETTINGS.uninstallAbout} <code className="font-mono text-xs">{UNINSTALL_COMMAND}</code>
        </>
      }
      match={query !== '' && matchesText(UNINSTALL_WORDS, query)}
      query={query}
    >
      <span data-uninstall="" className="shrink-0">
        <Button
          variant="outline"
          size="sm"
          onClick={copy}
          className="border-destructive text-destructive hover:text-destructive"
        >
          <Copy aria-hidden="true" />
          {HOOKS.copy}
        </Button>
      </span>
    </Row>
  );
}
