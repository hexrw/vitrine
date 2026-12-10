// Arranging a row's items by dragging: dnd-kit, loaded on its own the first time a row is arranged.
import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { Item } from '@shared/types';
import { GripVertical } from 'lucide-react';
import type { ReactNode } from 'react';
import { KindIcon } from '@/components/kind-icon';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/files';
import { groupOf, KIND_GROUPS, KIND_LABEL } from '@/lib/kinds';
import { moveId } from '@/lib/reorder';
import type { EvidenceRow } from '@/lib/rows';
import { KIND_ORDER } from '@/lib/sections';
import { cn } from '@/lib/utils';

const nameOf = (item: Item) => item.title || KIND_LABEL[item.kind];

function picture(item: Item): string | null {
  if (item.kind === 'image') return item.thumbKey ?? item.objectKey;
  if (item.kind === 'video') return item.posterKey;
  return null;
}

function Card({ item }: { item: Item }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });
  const key = picture(item);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'relative grid gap-1.5 rounded-xl bg-card p-1.5 ring-1 ring-black/[0.06] dark:ring-white/[0.08]',
        isDragging && 'z-10 shadow-lift ring-2 ring-ring',
      )}
    >
      <div className="grid aspect-[16/10] place-items-center overflow-hidden rounded-lg bg-muted">
        {key ? (
          <img
            src={fileUrl(key)}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="size-full object-cover object-top"
          />
        ) : (
          <KindIcon group={groupOf(item.kind)} className="size-5 text-muted-foreground" />
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <span
          className="min-w-0 flex-1 truncate px-1 font-medium text-[0.8125rem]"
          title={item.title ?? undefined}
        >
          {nameOf(item)}
        </span>
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${nameOf(item)}`}
          className="grid size-8 shrink-0 cursor-grab touch-none place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing"
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </button>
      </div>
    </li>
  );
}

/** One run of items that stay together (a section's screenshots, its videos…), sortable among themselves. */
function Run({ label, items }: { label: string; items: Item[] }) {
  return (
    <div className="grid gap-2">
      <h5 className="text-muted-foreground text-xs">{label}</h5>
      <SortableContext items={items.map((i) => i.id)} strategy={rectSortingStrategy}>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {items.map((item) => (
            <Card key={item.id} item={item} />
          ))}
        </ul>
      </SortableContext>
    </div>
  );
}

/**
 * A row's items to put in order: each run of one kind in one section can be
 * reordered by dragging its handle, or from the keyboard (Space to lift, the
 * arrows to move, Space to drop, Escape to put it back). Pictures stay before
 * documents and links, as the page always shows them.
 */
export default function Arrange({
  row,
  allIds,
  onReorder,
  onDone,
}: {
  row: EvidenceRow;
  allIds: readonly number[];
  onReorder: (itemIds: number[]) => void;
  onDone: () => void;
}): ReactNode {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byId = new Map(row.shown.map((i) => [i.id, i]));
  const named = (id: string | number | undefined) => {
    const item = id === undefined ? undefined : byId.get(Number(id));
    return item ? nameOf(item) : 'the item';
  };
  // Runs: per part (a Before beside its After), per kind, in the page's order.
  const runs = row.parts.flatMap((part) =>
    KIND_ORDER.flatMap((kind) => {
      const items = part.items.filter((i) => i.kind === kind);
      if (items.length === 0) return [];
      const kindLabel =
        KIND_GROUPS.find((g) => g.kinds.length === 1 && g.kinds[0] === kind)?.label ??
        `${KIND_LABEL[kind]}s`;
      const label = row.parts.length > 1 ? `${part.label}: ${kindLabel}` : kindLabel;
      return [{ key: `${part.label}:${kind}`, label, items }];
    }),
  );
  const sameRun = (a: number, b: number) =>
    runs.some((r) => r.items.some((i) => i.id === a) && r.items.some((i) => i.id === b));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = Number(active.id);
    const to = Number(over.id);
    // Items move among their own run; a drop on another run puts nothing anywhere.
    if (!sameRun(from, to)) return;
    onReorder(moveId([...allIds], from, to));
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${named(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${named(active.id)} is over the place of ${named(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${named(active.id)} moved to the place of ${named(over.id)}.`
        : `${named(active.id)} was dropped.`,
    onDragCancel: ({ active }) =>
      `Moving ${named(active.id)} was cancelled; it is back in its place.`,
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          Drag a handle to reorder, or focus it and press Space, then the arrows.
        </p>
        <Button variant="secondary" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'To move an item, press Space. While moving it, use the arrow keys, then Space to drop it, or Escape to put it back.',
          },
        }}
      >
        <div className="grid gap-5">
          {runs.map((run) => (
            <Run key={run.key} label={run.label} items={run.items} />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
