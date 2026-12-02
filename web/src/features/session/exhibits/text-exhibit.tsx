import type { Item } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { PREVIEW_BYTES, textHeadQuery } from '@/api/queries';
import { fileUrl } from '@/lib/files';
import { bytes } from '@/lib/format';
import { Placard } from '../placard';
import { ExhibitFigure, Glass } from './frame';

/** A text or log file: its first 64 KB inline, the rest one click away. */
export function TextExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const key = item.objectKey;
  const head = useQuery({ ...textHeadQuery(key ?? ''), enabled: key !== null });
  const cut = (item.size ?? 0) > PREVIEW_BYTES;
  const url = key ? fileUrl(key) : null;

  let body: string;
  if (!key || head.isError) body = 'This file could not be loaded.';
  else if (head.isPending) body = 'Loading';
  else body = head.data === '' ? '(empty file)' : head.data;

  return (
    <ExhibitFigure item={item} wide hidden={hidden}>
      <Glass className="bg-card">
        <pre className="max-h-80 overflow-auto whitespace-pre px-4 py-3.5 font-mono text-[12.5px] leading-normal [tab-size:2]">
          {body}
        </pre>
        {cut && url && (
          <p className="border-t px-4 py-2 text-muted-foreground text-sm">
            Showing the first 64 KB.{' '}
            <a href={url} target="_blank" rel="noopener">
              Open the file
            </a>{' '}
            for the rest.
          </p>
        )}
      </Glass>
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
