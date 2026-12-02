import type { Item } from '@shared/types';
import { fileUrl } from '@/lib/files';
import { Placard } from '../placard';
import { ExhibitFigure, Glass } from './frame';

/** A stored page, sandboxed: its scripts run, but never as this site. */
export function HtmlExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const url = item.objectKey ? fileUrl(item.objectKey) : null;
  return (
    <ExhibitFigure item={item} wide hidden={hidden}>
      <Glass>
        {url ? (
          <iframe
            src={url}
            sandbox="allow-scripts"
            loading="lazy"
            title={item.title ?? 'Stored page'}
            className="block h-[520px] w-full border-0 bg-white"
          />
        ) : (
          <p className="p-4 text-stage-soft">The page is missing.</p>
        )}
      </Glass>
      <Placard
        item={item}
        fine={
          <>
            <span>Page</span>
            {url && (
              <a href={url} target="_blank" rel="noopener">
                Open in a tab
              </a>
            )}
          </>
        }
      />
    </ExhibitFigure>
  );
}
