import type { Item } from '@shared/types';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { fileUrl, hostOf, isHttpUrl } from '@/lib/files';
import { bytes } from '@/lib/format';
import { Placard } from '../placard';
import { ExhibitFigure, ExhibitRow, Glass } from './frame';

const sized = (label: string, size: number | null) =>
  size !== null ? `${label}, ${bytes(size)}` : label;

/** A PDF as a row; "Read it here" opens it below. */
export function PdfExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const [reading, setReading] = useState(false);
  const url = item.objectKey ? fileUrl(item.objectKey) : null;
  const name = item.title || 'PDF';
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <ExhibitRow
        item={item}
        title={
          url ? (
            <a href={url} target="_blank" rel="noopener">
              {name}
            </a>
          ) : (
            name
          )
        }
        fine={<span>{sized('PDF', item.size)}</span>}
        extra={
          url && (
            <Button
              variant="outline"
              size="xs"
              aria-expanded={reading}
              onClick={() => setReading((open) => !open)}
            >
              {reading ? 'Close the PDF' : 'Read it here'}
            </Button>
          )
        }
      />
      {reading && url && (
        <Glass className="mt-2">
          <iframe src={url} title={name} className="block h-[74vh] w-full border-0 bg-white" />
        </Glass>
      )}
    </ExhibitFigure>
  );
}

/** Any other file, to download. */
export function FileExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const name = item.title || 'File';
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <ExhibitRow
        item={item}
        title={
          item.objectKey ? (
            <a href={fileUrl(item.objectKey, { download: true })} download>
              {name}
            </a>
          ) : (
            name
          )
        }
        fine={<span>{sized('Download', item.size)}</span>}
      />
    </ExhibitFigure>
  );
}

/** A link out. Only http and https ever become clickable. */
export function LinkExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const url = item.url ?? '';
  const name = item.title || url || 'Link';
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <ExhibitRow
        item={item}
        title={
          isHttpUrl(url) ? (
            <a href={url} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          ) : (
            name
          )
        }
        fine={url ? <span>{hostOf(url)}</span> : null}
      />
    </ExhibitFigure>
  );
}

/** A note: words on the case, the placard under them. */
export function NoteExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <div className="max-w-[76ch] whitespace-pre-wrap break-words rounded-xl bg-card px-4 py-3 text-[0.9375rem] leading-6 shadow-card ring-1 ring-black/[0.06] dark:ring-white/[0.08]">
        {item.body ?? ''}
      </div>
      <Placard item={item} fine={<span>Note</span>} />
    </ExhibitFigure>
  );
}
