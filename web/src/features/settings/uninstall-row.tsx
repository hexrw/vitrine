// Settings: the last row of the page's last group, how to take Vitrine off this machine: one
// sentence and `vitrine uninstall` to copy (src/cli/uninstall.ts; README, Uninstall).
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { HOOKS } from '@/lib/glossary-chat';
import { SETTINGS } from '@/lib/glossary-settings';
import { matchesText } from '@/lib/settings-page';
import { Row } from './settings-group';

export const UNINSTALL_COMMAND = 'vitrine uninstall';

/** Every word the row shows, for the Settings page's search. */
export const UNINSTALL_WORDS = `${SETTINGS.uninstall} ${SETTINGS.uninstallAbout} ${UNINSTALL_COMMAND}`;

export function UninstallRow({ query = '' }: { query?: string }) {
  if (query !== '' && !matchesText(UNINSTALL_WORDS, query)) return null;
  const copy = () =>
    navigator.clipboard.writeText(UNINSTALL_COMMAND).then(
      () => toast.success(HOOKS.copied),
      () => undefined,
    );
  return (
    <Row
      title={SETTINGS.uninstall}
      description={
        <>
          {SETTINGS.uninstallAbout} <code className="font-mono text-xs">{UNINSTALL_COMMAND}</code>
        </>
      }
      match={query !== ''}
      query={query}
    >
      <span data-uninstall="" className="shrink-0">
        <Button variant="outline" size="sm" onClick={copy}>
          <Copy aria-hidden="true" />
          {HOOKS.copy}
        </Button>
      </span>
    </Row>
  );
}
