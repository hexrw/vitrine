import type { Item } from '@shared/types';
import { Download, ExternalLink } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { KindIcon } from '@/components/kind-icon';
import { Button } from '@/components/ui/button';
import { linkHere } from '@/features/remote/caller';
import { fileUrl, hostOf } from '@/lib/files';
import { bytes, clock } from '@/lib/format';
import { REMOTE } from '@/lib/glossary-remote';
import { groupOf, KIND_LABEL } from '@/lib/kinds';
import { DiagramView } from './exhibits/diagram-exhibit';
import { TextCard } from './exhibits/text-exhibit';
import { knownRatio, maxWidth } from './exhibits/video-exhibit';
import { VideoPlayer } from './player/video-player';
import { ViewerShell } from './viewer-shell';

/** A video at the stage's size, playing as it opens, its chapters under it. */
function VideoView({ item }: { item: Item }) {
  const known = knownRatio(item);
  const [measured, setMeasured] = useState<number | null>(null);
  return (
    <div className="stage absolute inset-0 grid place-items-center overflow-auto px-2 pb-2 sm:px-3">
      <div className="@container w-full">
        <div className="mx-auto w-fit max-w-full">
          <VideoPlayer
            item={item}
            ratio={known ?? measured ?? 16 / 10}
            maxWidth={maxWidth(item)}
            preload="metadata"
            autoPlay
            onMeasured={(next) => {
              if (!known) setMeasured(next);
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** A link or a file has nothing to show here but where it goes. */
function Elsewhere({ item }: { item: Item }) {
  const link = item.kind === 'link';
  const seen = link ? linkHere(item.url) : null;
  const href = link
    ? (seen?.href ?? null)
    : item.objectKey
      ? fileUrl(item.objectKey, { download: true })
      : null;
  return (
    <div className="absolute inset-0 grid place-items-center p-4">
      <div className="grid max-w-md justify-items-center gap-3 rounded-2xl bg-card px-6 py-5 text-center text-foreground">
        <KindIcon group={groupOf(item.kind)} className="size-6 text-muted-foreground" />
        <p className="break-all text-muted-foreground text-sm">
          {link ? (item.url ?? '') : item.size !== null ? bytes(item.size) : KIND_LABEL[item.kind]}
        </p>
        {seen && !seen.href && <p className="text-sm">{REMOTE.linkOnMac}</p>}
        {href && (
          <Button asChild size="sm">
            <a
              href={href}
              {...(link ? { target: '_blank', rel: 'noopener noreferrer' } : { download: true })}
              className="no-underline"
            >
              {link ? <ExternalLink aria-hidden="true" /> : <Download aria-hidden="true" />}
              {link ? `Open ${hostOf(item.url ?? '')}` : 'Download'}
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}

/** What the stage shows for each kind. */
function ViewerBody({ item }: { item: Item }) {
  const url = item.objectKey ? fileUrl(item.objectKey) : null;
  const sheet = 'absolute inset-0 overflow-auto px-2 pb-2 sm:px-3';
  switch (item.kind) {
    case 'video':
      return <VideoView item={item} />;
    case 'diagram':
      return (
        <div className={sheet}>
          <div className="mx-auto w-fit max-w-full">
            <DiagramView item={item} />
          </div>
        </div>
      );
    case 'text':
      return (
        <div className="absolute inset-0 flex flex-col px-2 pb-2 sm:px-3">
          <TextCard item={item} full />
        </div>
      );
    case 'html':
    case 'pdf':
      return url ? (
        <div className="absolute inset-0 px-2 pb-2 sm:px-3">
          <iframe
            src={url}
            title={item.title ?? KIND_LABEL[item.kind]}
            {...(item.kind === 'html' ? { sandbox: 'allow-scripts' } : {})}
            className="block size-full rounded-xl border-0 bg-white"
          />
        </div>
      ) : (
        <Elsewhere item={item} />
      );
    case 'note':
      return (
        <div className={sheet}>
          <div className="mx-auto max-w-[76ch] whitespace-pre-wrap break-words rounded-xl bg-card px-5 py-4 text-[0.9375rem] text-foreground leading-6">
            {item.body ?? ''}
          </div>
        </div>
      );
    default:
      return <Elsewhere item={item} />;
  }
}

/** The kind and its size or length, under the title. */
function kindLine(item: Item): string {
  const label = KIND_LABEL[item.kind];
  if (item.kind === 'video' && item.meta.duration) return `${label}, ${clock(item.meta.duration)}`;
  if (item.size !== null && item.kind !== 'note' && item.kind !== 'link') {
    return `${label}, ${bytes(item.size)}`;
  }
  return label;
}

/**
 * Any exhibit but a screenshot opened at full size, in the same viewer as the screenshots: a
 * video playing, a diagram drawn, a page, a PDF, a text file or a note in full.
 */
export function ItemViewer({
  item,
  onClose,
  more,
}: {
  item: Item | null;
  onClose: () => void;
  /** Controls before Open the file: the home pane's way to the session. */
  more?: ReactNode;
}) {
  // Kept while it closes, so the shell can hand focus back to its tile.
  const [last, setLast] = useState<Item | null>(item);
  if (item && item !== last) setLast(item);
  const shown = item ?? last;
  return (
    <ViewerShell
      item={shown ?? undefined}
      open={item !== null}
      onClose={onClose}
      title={shown ? shown.title || KIND_LABEL[shown.kind] : ''}
      meta={shown ? kindLine(shown) : null}
      file={shown?.objectKey && shown.kind !== 'file' ? fileUrl(shown.objectKey) : null}
      tools={more}
    >
      {/* Keyed by the item, so another one starts afresh and a live refresh keeps this one. */}
      {item && <ViewerBody key={item.id} item={item} />}
    </ViewerShell>
  );
}
