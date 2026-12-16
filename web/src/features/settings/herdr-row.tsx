// The herdr import's row in Settings (Sessions), where a person looks for it once the Sessions
// page no longer shows it: only where herdr is on the machine (its command found, nothing run).
// The dialog reads herdr's panes and imports those chosen; the palette opens it through the
// page's address (?open=herdr).
import { useQuery } from '@tanstack/react-query';
import { ArrowDownToLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { herdrStatusQuery } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { HerdrDialog } from '@/features/terminal/herdr-dialog';
import { TERMINAL } from '@/lib/glossary-terminal';
import { Row } from './settings-group';

/** Words the search finds this row by. */
export const HERDR_WORDS = `herdr ${TERMINAL.importHerdr} ${TERMINAL.herdrRow} ${TERMINAL.herdrRowHint}`;

/** Whether herdr is on this machine: false while not known. */
export const useHerdrInstalled = (): boolean => useQuery(herdrStatusQuery).data?.installed === true;

export function HerdrImportRow({
  match,
  query,
  open = false,
  onOpened,
}: {
  match?: boolean;
  query?: string;
  /** Opens the dialog at once (the address asked for it); `onOpened` then forgets it. */
  open?: boolean;
  onOpened?: () => void;
}) {
  const [dialog, setDialog] = useState(open);
  useEffect(() => {
    if (!open) return;
    setDialog(true);
    onOpened?.();
  }, [open, onOpened]);
  return (
    <Row title={TERMINAL.herdrRow} description={TERMINAL.herdrRowHint} match={match} query={query}>
      <Button
        variant="outline"
        size="sm"
        className="pointer-coarse:h-11"
        onClick={() => setDialog(true)}
      >
        <ArrowDownToLine aria-hidden="true" /> {TERMINAL.importHerdr}
      </Button>
      <HerdrDialog open={dialog} onOpenChange={setDialog} />
    </Row>
  );
}
