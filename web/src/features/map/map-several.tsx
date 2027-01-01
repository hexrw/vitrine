// One text to the sessions chosen on the map (docs/map.md, "Several at once"): each with a tick, and
// what will happen to it there or why it cannot go. Every one is a send of its own, as from its
// chat, and says what became of it; when all got it the dialog closes, else it stays with those that
// did not. Loaded the first time it is asked for.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { sendPrompt } from '@/api/chat';
import { hostedSessionsQuery } from '@/api/hosted';
import { IconMark } from '@/components/icon-mark';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useColdRule } from '@/features/chat/cold-confirm';
import { StateMark } from '@/features/terminal/state-mark';
import { useNow } from '@/hooks/use-now';
import { modEnter } from '@/lib/composing';
import { COLD } from '@/lib/glossary-context';
import { MAP_SEVERAL } from '@/lib/glossary-map';
import { hostedTitle, rowTitle } from '@/lib/hosted';
import {
  inTurn,
  SENT_TOGETHER,
  type SendRow,
  type Sent,
  sendRows,
  TEXT_MAX,
} from '@/lib/map/several';
import { newSendId } from '@/lib/send-once';
import { sessionMark } from '@/lib/session-tint';
import { stateOf } from '@/lib/terminal-list';

/** What was typed and not sent, while the page stays open. */
let unsent = '';

export function MapSeveral({
  ids,
  onSent,
  onClose,
  onFocusBack,
}: {
  /** The hosted sessions chosen when it was opened. */
  ids: readonly string[];
  /** One got it: it is no longer among those chosen. */
  onSent: (id: string) => void;
  onClose: () => void;
  onFocusBack: () => void;
}): ReactNode {
  const list = useQuery(hostedSessionsQuery).data;
  const sessions = ids.flatMap((id) => list?.sessions.find((s) => s.id === id) ?? []);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-map-several=""
        className="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onFocusBack();
        }}
      >
        <SeveralForm
          sessions={sessions}
          daemon={list?.daemon ?? true}
          onSent={onSent}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function SeveralForm({
  sessions,
  daemon,
  onSent,
  onClose,
}: {
  sessions: readonly HostedSession[];
  daemon: boolean;
  onSent: (id: string) => void;
  onClose: () => void;
}): ReactNode {
  const id = useId();
  const now = useNow();
  const rule = useColdRule();
  const [text, setText] = useState(unsent);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [became, setBecame] = useState<ReadonlyMap<string, Sent>>(new Map());
  /** The same text to the same session is one message, however often it is pressed. */
  const presses = useRef({ text: '', ids: new Map<string, string>() });
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const rows = sendRows(sessions, { text, rule, now, daemon });
  const stateFor = (row: SendRow) => became.get(row.id)?.state;
  const ticked = rows.filter((r) => r.can && !off.has(r.id));
  const goes = ticked.filter((r) => stateFor(r) !== 'sent');
  const sending = [...became.values()].some((b) => b.state === 'sending');
  const failed = goes.some((r) => stateFor(r) === 'failed');
  const costs = goes.some((r) => r.cost !== null);
  const ready = text.trim() !== '' && goes.length > 0 && !sending;

  const type = (next: string) => {
    setText(next);
    unsent = next;
  };
  const submit = async () => {
    if (!ready) return;
    if (presses.current.text !== text) presses.current = { text, ids: new Map() };
    const ids = presses.current.ids;
    for (const r of goes) if (!ids.has(r.id)) ids.set(r.id, newSendId());
    const mark = (one: string, sent: Sent) => setBecame((was) => new Map(was).set(one, sent));
    for (const r of goes) mark(r.id, { state: 'sending' });
    let missed = 0;
    await inTurn(goes, SENT_TOGETHER, async (r) => {
      try {
        await sendPrompt(r.id, text, ids.get(r.id));
        mark(r.id, { state: 'sent' });
        onSent(r.id);
      } catch (error) {
        missed += 1;
        mark(r.id, { state: 'failed', why: error instanceof Error ? error.message : `${error}` });
      }
    });
    if (missed === 0) {
      unsent = '';
      toast.success(MAP_SEVERAL.done(goes.length));
      if (shown.current) onClose();
    } else if (!shown.current) toast.error(MAP_SEVERAL.notSent(missed));
  };

  return (
    <form
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (!modEnter(event.nativeEvent)) return;
        event.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle className="pr-6">{MAP_SEVERAL.title(ticked.length)}</DialogTitle>
        <DialogDescription>{MAP_SEVERAL.about}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-text`}>{MAP_SEVERAL.text}</Label>
        <Textarea
          id={`${id}-text`}
          // The person asked to write: what they type next goes into it.
          autoFocus
          rows={4}
          value={text}
          maxLength={TEXT_MAX}
          // One text for all of them: changed halfway, some would have had another.
          readOnly={sending}
          onChange={(event) => type(event.target.value)}
          className="max-h-[32dvh]"
        />
      </div>
      <section aria-label={MAP_SEVERAL.who} className="grid gap-1.5">
        <h3 className="font-medium text-sm">{MAP_SEVERAL.who}</h3>
        <ul className="grid max-h-[36dvh] gap-0.5 overflow-y-auto text-sm">
          {rows.map((row) => (
            <Recipient
              key={row.id}
              row={row}
              ticked={row.can && !off.has(row.id)}
              became={became.get(row.id)}
              locked={sending}
              onTick={(on) =>
                setOff((was) => {
                  const next = new Set(was);
                  if (on) next.delete(row.id);
                  else next.add(row.id);
                  return next;
                })
              }
            />
          ))}
        </ul>
      </section>
      <DialogFooter>
        <Button type="button" variant="outline" className="pointer-coarse:h-11" onClick={onClose}>
          {became.size > 0 ? MAP_SEVERAL.close : MAP_SEVERAL.cancel}
        </Button>
        <Button type="submit" className="pointer-coarse:h-11" disabled={!ready}>
          {sending
            ? MAP_SEVERAL.sending
            : failed
              ? MAP_SEVERAL.again(goes.length)
              : costs
                ? COLD.sendAnyway
                : MAP_SEVERAL.send(goes.length)}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Recipient({
  row,
  ticked,
  became,
  locked,
  onTick,
}: {
  row: SendRow;
  ticked: boolean;
  became: Sent | undefined;
  locked: boolean;
  onTick: (on: boolean) => void;
}): ReactNode {
  const box = useId();
  const { session } = row;
  const title = hostedTitle(session);
  const { ticket, name } = rowTitle(session);
  const sent = became?.state === 'sent';
  return (
    <li
      data-map-several-to={row.id}
      data-became={became?.state}
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-md py-1 pointer-coarse:min-h-11"
    >
      <span className="grid h-5 w-4 place-items-center">
        {became?.state === 'sending' ? (
          <Spinner className="size-4" />
        ) : sent ? (
          <Check aria-hidden="true" className="size-4 text-muted-foreground" />
        ) : (
          <Checkbox
            id={box}
            checked={ticked}
            disabled={!row.can || locked}
            aria-label={MAP_SEVERAL.tick(title)}
            aria-describedby={`${box}-says`}
            onCheckedChange={(on) => onTick(on === true)}
          />
        )}
      </span>
      <Label
        htmlFor={box}
        className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-1.5 gap-y-0 font-normal leading-5"
      >
        <span className="grid h-5 place-items-center">
          <IconMark
            {...sessionMark(session, title)}
            size="line"
            className="size-(--session-icon)"
          />
        </span>
        <span className="truncate">
          {ticket && <span className="text-muted-foreground">{ticket} </span>}
          {name}
        </span>
        <span className="max-w-40 truncate text-muted-foreground text-xs leading-5">
          {session.project?.name}
        </span>
        <span
          id={`${box}-says`}
          aria-live="polite"
          className="col-span-2 col-start-2 text-muted-foreground text-xs"
        >
          {became?.state === 'failed' ? (
            <span className="text-destructive">{MAP_SEVERAL.failed(became.why)}</span>
          ) : sent ? (
            MAP_SEVERAL.sent
          ) : became ? (
            MAP_SEVERAL.sending
          ) : (
            <>
              {row.cost && <span className="text-foreground">{row.cost} </span>}
              {/* What it costs one that sleeps says already that it is woken. */}
              {!(row.cost && stateOf(session) === 'sleeping') && (
                <>
                  <StateMark state={stateOf(session)} className="mr-1 align-[-0.125rem]" />
                  {row.words}
                </>
              )}
            </>
          )}
        </span>
      </Label>
    </li>
  );
}
