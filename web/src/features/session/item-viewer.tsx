import type { Item } from '@shared/types';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { KIND_LABEL } from '@/lib/kinds';
import { Exhibit } from './exhibit';

/**
 * One exhibit opened from a strip: a video in its player, a diagram drawn, a
 * page or a text file in full, with its placard and menu. Screenshots open in
 * the lightbox instead.
 */
export function ItemViewer({ item, onClose }: { item: Item | null; onClose: () => void }) {
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto sm:max-w-[min(72rem,calc(100%-4rem))]">
        {item && (
          <>
            <DialogHeader className="pr-8">
              <DialogTitle className="truncate">{item.title || KIND_LABEL[item.kind]}</DialogTitle>
              <DialogDescription className="sr-only">
                The {KIND_LABEL[item.kind].toLowerCase()} at full size, with its placard.
              </DialogDescription>
            </DialogHeader>
            {/* Keyed by the item, so another one starts afresh and a live refresh keeps this one. */}
            <div key={item.id} className="wall-host min-w-0">
              <Exhibit item={item} hidden={false} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
