import type { Item } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { PREVIEW_BYTES, textHeadQuery } from '@/api/page-queries';
import { fileUrl } from '@/lib/files';
import { bytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Placard } from '../placard';
import { ExhibitFigure, Glass } from './frame';

/** The file's first 64 KB on its card; `full` lets it take the height it is given. */
export function TextCard({ item, full = false }: { item: Item; full?: boolean }) {
  const key = item.objectKey;
  const head = useQuery({ ...textHeadQuery(key ?? ''), enabled: key !== null });
  const cut = (item.size ?? 0) > PREVIEW_BYTES;
  const url = key ? fileUrl(key) : null;

  let body: string;
  if (!key || head.isError) body = 'This file could not be loaded.';
  else if (head.isPending) body = 'Loading';
  else body = head.data === '' ? '(empty file)' : head.data;

  return (
    <Glass className={full ? 'flex max-h-full flex-col bg-card text-foreground' : 'bg-card'}>
      <pre
        // A scrolling block of text takes focus, so the keyboard can scroll it.
        tabIndex={full ? 0 : undefined}
        className={cn(
          'overflow-auto whitespace-pre px-4 py-3.5 font-mono text-xs leading-5 outline-none [tab-size:2] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
          full ? 'min-h-0 flex-1' : 'max-h-80',
        )}
      >
        {body}
      </pre>
      {cut && url && (
        <p className="border-t px-4 py-2 text-muted-foreground text-xs">
          Showing the first 64 KB.{' '}
          <a href={url} target="_blank" rel="noopener">
            Open the file
          </a>{' '}
          for the rest.
        </p>
      )}
    </Glass>
  );
}

/** A text or log file: its first 64 KB inline, the rest one click away. */
export function TextExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const url = item.objectKey ? fileUrl(item.objectKey) : null;
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <TextCard item={item} />
      <Placard
        item={item}
        fine={
          <>
            <span>{item.size !== null ? `Text, ${bytes(item.size)}` : 'Text'}</span>
            {url && (
              <a href={url} target="_blank" rel="noopener">
                Open file
              </a>
            )}
          </>
        }
      />
    </ExhibitFigure>
  );
}
