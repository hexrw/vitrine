import type { Item } from '@shared/types';
import { fileUrl, thumbSize } from '@/lib/files';
import { dimensions } from '@/lib/format';
import { useExhibitContext } from '../exhibit-context';
import { Placard } from '../placard';
import { ExhibitFigure } from './frame';

/** Tall pages are cropped to their top; wide or small shots are shown whole. */
const fitOf = (item: Item) =>
  item.width && item.height && item.height <= item.width * 0.8 ? 'whole' : 'tall';

export function ImageExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const { openShot } = useExhibitContext();
  const key = item.thumbKey ?? item.objectKey;
  const size = item.thumbKey ? thumbSize(item.width, item.height) : null;
  const name = item.title || 'Screenshot';
  const dims = dimensions(item.width, item.height);
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <button
        type="button"
        data-shot={item.id}
        aria-label={`Enlarge: ${name}`}
        onClick={() => openShot(item.id)}
        className="block w-full cursor-zoom-in overflow-hidden rounded-sm border bg-stage p-0"
      >
        {key ? (
          <img
            src={fileUrl(key)}
            alt={name}
            loading="lazy"
            decoding="async"
            width={size?.width ?? item.width ?? undefined}
            height={size?.height ?? item.height ?? undefined}
            data-fit={fitOf(item)}
            className="fit-shot block aspect-[16/10] h-auto w-full"
          />
        ) : (
          <span className="grid aspect-[16/10] place-items-center text-stage-soft text-sm">
            The file is missing
          </span>
        )}
      </button>
      <Placard
        item={item}
        fine={
          <>
            <span>Screenshot</span>
            {dims && <span>{dims}</span>}
          </>
        }
      />
    </ExhibitFigure>
  );
}
