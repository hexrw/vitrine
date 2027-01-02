// One session of the map on a phone, in a sheet from below: a card that shows a chat would take the
// whole window there, and a live chat in something one also drags fights the finger. What it is, its
// chat or its terminal live, the message box, what it asks, and the way into it. The sheet is the
// chat's own (features/chat/card-sheet.tsx) in its looks: above the keyboard, a request without a
// frame of its own and its buttons under it. Loaded with the first tap (web/src/lazy.ts).
import { ArrowUpRight, ChevronLeft, Ellipsis, X } from 'lucide-react';
import { type CSSProperties, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { useChatRequests } from '@/api/chat';
import { IconMark } from '@/components/icon-mark';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { RequestCard } from '@/features/chat/request-card';
import { CardFooter } from '@/features/conversation/card-frame';
import { useFieldInView } from '@/hooks/use-field-in-view';
import { useSheetSwipe } from '@/hooks/use-sheet-swipe';
import { useKeyboardInset, useVisibleHeight } from '@/hooks/use-visible-page';
import { loadMapPreview } from '@/lazy';
import { SETTLE_MS, SHEET_TIGHT, sheetMax } from '@/lib/card-sheet';
import { MAP } from '@/lib/glossary-map';
import { ROW_MENU } from '@/lib/glossary-menus';
import { withoutState } from '@/lib/map/phone';
import type { MapNode } from '@/lib/map/scene';
import { shortAgo } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { MessageBox } from './map-box';
import { useOnceAnswered } from './use-once-answered';
import { type Previews, usePreview } from './use-previews';
import type { Said } from './use-said';

const MapPreview = lazy(loadMapPreview);
// With the sheet, not once the server has answered: what it shows comes in one wait, not in two.
void loadMapPreview();

/** A button under the finger, as the chat's sheet has them. */
const WIDE = 'h-11 flex-1 text-[0.9375rem]';

export default function MapSheet({
  open,
  node,
  said,
  whose,
  now,
  daemon,
  takes,
  previews,
  onMenu,
  onOpen,
  onClose,
  onLeft,
}: {
  /** False while it slides away. */
  open: boolean;
  node: MapNode;
  said: Said | null;
  /** Its team, project or computer. */
  whose: readonly (string | null | undefined)[];
  now: number;
  daemon: boolean;
  /** It takes a message from here. */
  takes: boolean;
  previews: Previews;
  onMenu: () => void;
  onOpen: () => void;
  onClose: () => void;
  /** It is gone: the focus goes back to where it came from. */
  onLeft: () => void;
}): ReactNode {
  const { session, waits } = node;
  const preview = usePreview(previews, session?.id ?? null);
  const covered = useKeyboardInset();
  const visible = useVisibleHeight();
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  useFieldInView(sheet, open, `${visible} ${covered}`);
  useSheetSwipe(sheet, open, onClose, true);

  const requests = useChatRequests().data?.requests;
  const request = session && requests?.find((r) => r.sessionId === session.claudeSessionId);
  const [answering, setAnswering] = useState(false);
  const asks = answering && waits && session !== null;
  // Another request must not come up under a finger that was about to answer the one before.
  const standing = asks ? (request?.id ?? null) : null;
  useOnceAnswered(standing, () => setAnswering(false));
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (standing === null) return setSettled(null);
    const timer = window.setTimeout(() => setSettled(standing), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [standing]);
  useEffect(() => {
    if (!waits) setAnswering(false);
  }, [waits]);

  // Once it asks something nothing can be sent, yet the box stays under the hands that write in it.
  const [writing, setWriting] = useState(false);
  const text = said && withoutState(said.text, node.word);
  const words = said && text && (
    <p
      className={cn(
        'text-sm [overflow-wrap:anywhere]',
        said.tone === 'waiting' && 'text-waiting-ink',
        said.tone === 'failed' && 'text-destructive',
      )}
    >
      {text}
    </p>
  );
  const prompt = session?.firstPrompt?.trim();
  const first = prompt ? (
    <p className="line-clamp-6 border-border border-l-2 pl-2 text-muted-foreground text-sm">
      {prompt}
    </p>
  ) : (
    // Only when it takes a while: most are there at once.
    <p className="fade-in animate-in fill-mode-backwards text-muted-foreground text-sm delay-200">
      {MAP.reading}
    </p>
  );

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        ref={setSheet}
        side="bottom"
        showCloseButton={false}
        data-card-sheet="open"
        data-map-sheet={node.key}
        data-tight={visible < SHEET_TIGHT ? '' : undefined}
        data-settling={standing !== null && settled !== standing ? '' : undefined}
        aria-describedby={undefined}
        style={
          {
            '--card-sheet-max': `${sheetMax(visible)}px`,
            '--card-sheet-bottom': `${covered}px`,
          } as CSSProperties
        }
        className="gap-3 rounded-t-2xl outline-none"
        // On no field and no button: a keyboard would come up over what one wants to read.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          sheet?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onLeft();
        }}
      >
        <div className="flex shrink-0 touch-none select-none flex-wrap items-start gap-x-2 pt-2 pr-2 pl-4">
          <div aria-hidden="true" className="mb-2.5 grid w-full place-items-center">
            <div className="h-1 w-9 rounded-full bg-foreground/25" />
          </div>
          {asks ? (
            <Button
              variant="ghost"
              size="icon"
              className="-mt-2.5 -mr-3 -ml-3 size-11 text-muted-foreground"
              aria-label={MAP.backFromAsk}
              onClick={() => setAnswering(false)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
          ) : (
            <span data-session-icon="" className="grid h-6 shrink-0 place-items-center">
              <IconMark {...node.mark} size="sm" />
            </span>
          )}
          <div className="grid min-w-0 flex-1 gap-0.5 pb-1">
            <SheetTitle className="line-clamp-2 text-base leading-6 [overflow-wrap:anywhere]">
              {node.title}
            </SheetTitle>
            <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs tabular-nums">
              <StateShape shape={node.shape} />
              <span className="truncate">
                {[node.word, shortAgo(node.at, now), ...whose].filter(Boolean).join(' · ')}
              </span>
            </p>
          </div>
          {session && (
            <Button
              variant="ghost"
              size="icon"
              className="-mt-2.5 size-11 text-muted-foreground"
              aria-label={ROW_MENU.moreFor(node.title)}
              onClick={onMenu}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="-mt-2.5 -ml-2 size-11 text-muted-foreground"
            aria-label={MAP.closeSheet}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </div>

        {asks ? (
          <>
            <div
              data-card-scroll=""
              className="min-h-0 flex-initial overflow-y-auto overflow-x-hidden overscroll-contain px-4"
            >
              {request && footer ? (
                <CardFooter value={footer}>
                  <RequestCard
                    key={request.id}
                    request={request}
                    cwd={session.cwd}
                    careful={onOpen}
                  />
                </CardFooter>
              ) : (
                requests && !request && <p className="text-sm">{MAP.asksThere}</p>
              )}
            </div>
            <div
              ref={setFooter}
              data-card-scroll=""
              data-card-footer=""
              className="grid shrink-0 gap-2 overflow-y-auto overscroll-contain px-4 empty:hidden"
            />
            {requests && !request && (
              <div className="flex shrink-0 gap-2 px-4">
                <Button className={WIDE} onClick={onOpen}>
                  {MAP.openSession}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            {session ? (
              <div
                data-map-room=""
                // As high as chatSheet has it (lib/map/phone.ts): the map makes room by that.
                className="min-h-0 shrink basis-[min(22rem,40dvh)] overflow-hidden border-border border-y bg-card px-4 py-2"
              >
                {preview ? (
                  <Suspense fallback={first}>
                    <MapPreview
                      preview={preview}
                      sessionId={session.claudeSessionId ?? ''}
                      cwd={session.cwd}
                      now={now}
                      alone
                    />
                  </Suspense>
                ) : (
                  first
                )}
              </div>
            ) : null}
            {words && (!preview || waits || said?.tone === 'failed') && (
              <div className="shrink-0 px-4">{words}</div>
            )}
            {session && (takes || writing) && (
              <section
                aria-label={MAP.messageTo(node.title)}
                className="shrink-0 px-4"
                onFocus={() => setWriting(true)}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setWriting(false);
                }}
              >
                <MessageBox key={session.id} session={session} daemon={daemon} />
              </section>
            )}
            {/* The keyboard leaves room for what one reads and what one writes. */}
            {covered === 0 && (
              <div className="flex shrink-0 gap-2 px-4">
                {(session || node.linked?.href) && (
                  <Button
                    variant={waits && session ? 'outline' : 'secondary'}
                    className={WIDE}
                    onClick={onOpen}
                  >
                    {MAP.openSession}
                    {node.linked && <ArrowUpRight aria-hidden="true" />}
                  </Button>
                )}
                {waits && session && (
                  <Button className={WIDE} onClick={() => setAnswering(true)}>
                    {MAP.answer}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
