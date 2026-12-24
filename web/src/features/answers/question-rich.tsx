// A question card's rich parts (lib/question-card.ts): the longer description as Markdown, open
// when short and folded behind Show more when long, and the attachments in place: a picture at the
// card's width (at most 320 px tall) that enlarges in a dialog, a video that plays, a Mermaid
// diagram, a table, a link to any other file, and one quiet line for what is no longer there.
// Loaded with the first card that has any (lazy.ts), so Markdown, Mermaid, the dialog and the
// table stay out of the first load.
import type { QuestionAttachment } from '@shared/types';
import { FileText } from 'lucide-react';
import { useId, useState } from 'react';
import { CannotPlay } from '@/components/cannot-play';
import { OutLink } from '@/components/out-link';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { DiagramDrawing } from '@/features/session/exhibits/diagram-exhibit';
import Markdown from '@/features/session/insights/markdown';
import { isHttpUrl } from '@/lib/files';
import { QUESTION_CARD } from '@/lib/glossary-todo';
import { type Drawable, drawable, folds } from '@/lib/question-card';
import { cn } from '@/lib/utils';

function Detail({ text, fold }: { text: string; fold: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const folded = fold && folds(text);
  return (
    <div className="grid min-w-0 justify-items-start gap-0.5">
      <div
        id={id}
        data-question-detail=""
        className={cn(
          'min-w-0 max-w-full [overflow-wrap:anywhere]',
          folded &&
            !open &&
            'max-h-28 overflow-hidden [mask-image:linear-gradient(#000_60%,transparent)]',
        )}
      >
        <Markdown text={text} className="chat-prose chat-prose-small" />
      </div>
      {folded && (
        <Button
          size="xs"
          variant="link"
          className="h-5 px-0"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? QUESTION_CARD.showLess : QUESTION_CARD.showMore}
        </Button>
      )}
    </div>
  );
}

function Caption({ title }: { title: string | null }) {
  return title ? <figcaption className="text-muted-foreground text-xs">{title}</figcaption> : null;
}

function Picture({ d }: { d: Extract<Drawable, { kind: 'image' }> }) {
  const name = d.title ?? QUESTION_CARD.picture;
  return (
    <figure className="m-0 grid min-w-0 justify-items-start gap-1">
      <Dialog>
        <DialogTrigger asChild>
          <button
            type="button"
            aria-label={QUESTION_CARD.enlarge(name)}
            className="block max-w-full cursor-zoom-in rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <img
              src={d.src}
              alt={name}
              width={d.width ?? undefined}
              height={d.height ?? undefined}
              loading="lazy"
              className="block h-auto max-h-80 w-auto max-w-full rounded-lg border object-contain"
            />
          </button>
        </DialogTrigger>
        <DialogContent className="max-h-[95dvh] w-auto max-w-[min(95vw,80rem)] sm:max-w-[min(95vw,80rem)]">
          <DialogTitle className="pr-8">{name}</DialogTitle>
          <DialogDescription className="sr-only">{QUESTION_CARD.picture}</DialogDescription>
          <img
            src={d.src}
            alt={name}
            className="mx-auto block h-auto max-h-[80dvh] w-auto max-w-full object-contain"
          />
        </DialogContent>
      </Dialog>
      <Caption title={d.title} />
    </figure>
  );
}

function Video({ d }: { d: Extract<Drawable, { kind: 'video' }> }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <CannotPlay file={d.file} className="rounded-lg border px-3 py-2" />;
  return (
    // biome-ignore lint/a11y/useMediaCaption: a session's recording has no captions
    <video
      src={d.src}
      poster={d.poster ?? undefined}
      controls
      preload="metadata"
      aria-label={d.title ?? QUESTION_CARD.video}
      onError={() => setFailed(true)}
      className="block max-h-80 w-auto max-w-full rounded-lg border"
    />
  );
}

function Attachment({ a }: { a: QuestionAttachment }) {
  const d = drawable(a);
  switch (d.kind) {
    case 'image':
      return <Picture d={d} />;
    case 'video':
      return (
        <figure className="m-0 grid min-w-0 justify-items-start gap-1">
          <Video d={d} />
          <Caption title={d.title} />
        </figure>
      );
    case 'mermaid':
      return (
        <figure className="m-0 grid min-w-0 gap-1 [&_.diagram-svg]:max-h-96 [&_.diagram-svg]:p-3">
          <DiagramDrawing source={d.source} title={d.title ?? QUESTION_CARD.diagram} />
          <Caption title={d.title} />
        </figure>
      );
    case 'table':
      return (
        <div className="min-w-0 rounded-lg border">
          <Table>
            {d.title && <TableCaption className="mt-0 mb-2 text-xs">{d.title}</TableCaption>}
            <TableHeader>
              <TableRow>
                {d.columns.map((c, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns may repeat a name
                  <TableHead key={i}>{c}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.rows.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity
                <TableRow key={r}>
                  {row.map((cell, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: cells have no identity
                    <TableCell key={i} className="whitespace-normal">
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      );
    case 'link':
      // A session's page or a file of this Vitrine is not a link a session wrote.
      if (isHttpUrl(d.href)) {
        return (
          <OutLink
            url={d.href}
            className="inline-flex w-fit min-w-0 max-w-full items-center gap-1.5 text-sm"
          >
            <FileText aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{d.title}</span>
          </OutLink>
        );
      }
      return (
        <a
          href={d.href}
          {...(d.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          className="inline-flex w-fit min-w-0 max-w-full items-center gap-1.5 text-sm"
        >
          <FileText aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{d.title}</span>
        </a>
      );
    case 'gone':
      return <p className="text-muted-foreground text-xs">{QUESTION_CARD.gone(d.title)}</p>;
  }
}

/** A description and attachments: a question's own, or an option's explanation. */
export default function QuestionRich({
  detail,
  attachments,
  fold = false,
}: {
  detail?: string | null;
  attachments?: readonly QuestionAttachment[];
  /** Fold a long description behind Show more (the question's own; an option's is opened). */
  fold?: boolean;
}) {
  const list = attachments ?? [];
  return (
    <>
      {detail && <Detail text={detail} fold={fold} />}
      {list.length > 0 && (
        <ul aria-label={QUESTION_CARD.attachments} className="grid min-w-0 gap-3">
          {list.map((a, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the session's order is their identity
            <li key={i} className="min-w-0">
              <Attachment a={a} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
