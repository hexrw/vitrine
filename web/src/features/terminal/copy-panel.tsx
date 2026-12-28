// The Copy panel: a reply of Claude's split into what is worth copying on its own (each quote
// without its quote marks, each code block without its fence, each table, each list) and the whole
// reply, each shown rendered with its own Copy. Numbers copy a piece at once, the up and down
// arrows choose one, the left and right arrows step to older and newer replies. A sheet at the
// side on a wide screen, from the bottom on a phone. The replies come from the page, which keeps
// them fresh as Claude writes (api/hosted.ts, repliesQuery).
import type { HostedReply } from '@shared/types';
import { Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { type KeyboardEvent, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { ago } from '@/lib/format';
import { COPY } from '@/lib/glossary-terminal';
import { type CopyFormat, type Piece, pieceText, replyPieces } from '@/lib/reply-pieces';
import { cn } from '@/lib/utils';
import { putOnClipboard } from './clipboard';

const Markdown = lazy(loadMarkdown);

export interface CopyPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The session's latest replies, newest first; undefined while they load. */
  replies: readonly HostedReply[] | undefined;
  error: string | null;
  format: CopyFormat;
  onFormat: (format: CopyFormat) => void;
  /** From the bottom of the screen (a phone), else at the side. */
  bottom: boolean;
  /** Where the focus goes once it closes; null: back to what opened it. */
  returnFocus?: () => HTMLElement | null;
}

export function CopyPanel({
  open,
  onOpenChange,
  replies,
  error,
  format,
  onFormat,
  bottom,
  returnFocus,
}: CopyPanelProps) {
  // The reply shown, by id; null: the latest, whichever that is as replies come.
  const [chosen, setChosen] = useState<string | null>(null);
  // The piece copied last (by reply and place), and whether the clipboard took it.
  const [copied, setCopied] = useState<{ reply: string; i: number; ok: boolean } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const now = useNow();

  useEffect(() => {
    if (open) setChosen(null);
  }, [open]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), copied.ok ? 1600 : 6000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const all = replies ?? [];
  const index = Math.max(
    0,
    all.findIndex((r) => r.id === chosen),
  );
  const reply = all[index];
  const pieces = useMemo(() => (reply ? replyPieces(reply.text) : []), [reply]);

  const copy = (piece: Piece, i: number) => {
    const id = reply?.id ?? '';
    void putOnClipboard(pieceText(piece, format)).then((ok) => setCopied({ reply: id, i, ok }));
  };
  const step = (by: 1 | -1) => {
    const next = all[index + by];
    if (next) setChosen(next.id);
  };
  const buttons = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-piece]') ?? [])];
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const inToggle = (event.target as HTMLElement).closest('[data-slot="toggle-group"]');
    if (/^[1-9]$/.test(event.key)) {
      const i = Number(event.key) - 1;
      const piece = pieces[i];
      if (!piece) return;
      event.preventDefault();
      buttons()[i]?.focus();
      copy(piece, i);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !inToggle) {
      const all = buttons();
      if (all.length === 0) return;
      event.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const by = event.key === 'ArrowDown' ? 1 : -1;
      all[(at < 0 ? 0 : at + by + all.length) % all.length]?.focus();
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !inToggle) {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? 1 : -1);
    }
  };

  const copiedHere = copied?.reply === reply?.id ? copied : null;
  const copiedKind = copiedHere ? pieces[copiedHere.i]?.kind : undefined;
  const copiedLive = copiedKind && copiedHere?.ok ? COPY.copiedPiece(COPY.what[copiedKind]) : '';

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={bottom ? 'bottom' : 'right'}
        data-copy-panel=""
        onKeyDown={onKeyDown}
        onCloseAutoFocus={(event) => {
          const to = returnFocus?.();
          if (!to) return;
          event.preventDefault();
          to.focus();
        }}
        onOpenAutoFocus={(event) => {
          // The first piece takes the focus, so Enter copies it at once.
          event.preventDefault();
          requestAnimationFrame(() => buttons()[0]?.focus());
        }}
        className={cn('gap-0 p-0', bottom ? 'max-h-[88dvh] rounded-t-2xl' : 'w-full sm:max-w-lg')}
      >
        <SheetHeader className="gap-1 px-4 pt-4 pb-3 pr-12">
          <SheetTitle>{COPY.title}</SheetTitle>
          <SheetDescription className="max-sm:sr-only">{COPY.description}</SheetDescription>
        </SheetHeader>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3">
          <div className="flex min-w-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label={COPY.older}
              disabled={!all[index + 1]}
              onClick={() => step(1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <p className="min-w-0 text-sm tabular-nums" aria-live="polite">
              <span className="font-semibold">{index === 0 ? COPY.latest : COPY.back(index)}</span>
              {reply?.at ? (
                <span className="text-muted-foreground"> · {ago(reply.at, now)}</span>
              ) : null}
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label={COPY.newer}
              disabled={index === 0}
              onClick={() => step(-1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            className="sm:ml-auto"
            aria-label={COPY.format}
            value={format}
            onValueChange={(value) => {
              if (value === 'markdown' || value === 'plain') onFormat(value);
            }}
          >
            <ToggleGroupItem value="markdown" className="pointer-coarse:h-11">
              {COPY.markdown}
            </ToggleGroupItem>
            <ToggleGroupItem value="plain" className="pointer-coarse:h-11">
              {COPY.plain}
            </ToggleGroupItem>
          </ToggleGroup>
          {reply?.prompt && (
            <p className="basis-full truncate text-muted-foreground text-xs">
              {COPY.answers} “{reply.prompt}”
            </p>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t px-3 py-3">
          {error ? (
            <div role="alert" className="grid gap-1 px-1 py-2 text-sm">
              <p className="font-semibold">{COPY.failed}</p>
              <p className="text-muted-foreground">{error}</p>
            </div>
          ) : replies === undefined ? (
            <div role="status" aria-label="Loading" className="grid gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-24 rounded-lg" />
              ))}
            </div>
          ) : !reply ? (
            <div className="grid gap-1 px-1 py-2 text-sm">
              <p className="font-semibold">{COPY.none}</p>
              <p className="text-muted-foreground">{COPY.noneBody}</p>
            </div>
          ) : (
            <ol ref={list} className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={COPY.title}>
              {pieces.map((piece, i) => {
                const key = `${reply.id}:${i}`;
                const done = copiedHere?.i === i && copiedHere.ok;
                const label = COPY.kind[piece.kind];
                const detail = COPY.detail(piece.kind, piece.count, piece.lang);
                return (
                  <li
                    key={key}
                    data-copied={done || undefined}
                    className="group/piece rounded-lg bg-card transition-colors data-copied:bg-accent"
                  >
                    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
                      {i < 9 && (
                        <Kbd aria-hidden="true" className="max-md:hidden">
                          {i + 1}
                        </Kbd>
                      )}
                      <p className="min-w-0 flex-1 truncate text-sm">
                        <span className="font-semibold">{label}</span>
                        {detail && <span className="text-muted-foreground"> · {detail}</span>}
                      </p>
                      <Button
                        data-piece=""
                        variant={done ? 'secondary' : 'ghost'}
                        size="sm"
                        className="pointer-coarse:h-11"
                        aria-label={`${done ? COPY.copied : COPY.copy}: ${label}`}
                        aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                        onClick={() => copy(piece, i)}
                      >
                        {done ? (
                          <Check aria-hidden="true" className="text-primary" />
                        ) : (
                          <Copy aria-hidden="true" />
                        )}
                        {done ? COPY.copied : COPY.copy}
                      </Button>
                    </div>
                    {/* A click on the piece copies it too (its links are not for following
                        here: the preview is inert, so the click lands on its frame). */}
                    {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the Copy button above is the keyboard's way */}
                    <div onClick={() => copy(piece, i)} className="cursor-copy px-3 pb-3">
                      <div
                        inert
                        className="max-h-48 overflow-hidden text-sm [&_pre]:whitespace-pre-wrap [&_pre]:break-words"
                      >
                        <Preview piece={piece} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <p className="sr-only" role="status">
          {copiedLive}
        </p>
        {copied && !copied.ok && (
          <p role="alert" className="border-t px-4 py-2.5 text-destructive text-sm">
            {COPY.refused}. {COPY.refusedBody}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5 text-muted-foreground text-xs max-md:hidden">
          <span className="inline-flex items-center gap-1">
            <Kbd>1</Kbd>–<Kbd>9</Kbd> {COPY.keysPick}
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> {COPY.keysMove}
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>←</Kbd>
            <Kbd>→</Kbd> {COPY.keysReplies}
          </span>
        </p>
      </SheetContent>
    </Sheet>
  );
}

/** A piece as it reads: its Markdown rendered (plain text until the renderer has loaded). */
function Preview({ piece }: { piece: Piece }) {
  const fallback = <pre className="whitespace-pre-wrap font-sans">{piece.text}</pre>;
  return (
    <Suspense fallback={fallback}>
      <Markdown text={piece.markdown} />
    </Suspense>
  );
}
