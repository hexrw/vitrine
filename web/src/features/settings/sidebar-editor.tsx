// The sidebar's pages as the Settings page edits them: two lists (the main pages and the system
// pages at the sidebar's foot), each page with a handle that drags it to a new place in its own
// list (Space on the handle, then the arrow keys, from the keyboard) and a switch that shows or
// hides it. Settings is neither: it always shows, at the sidebar's foot.
import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { SidebarItem } from '@shared/types';
import {
  BookOpen,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  CircleDot,
  Database,
  FolderKanban,
  GripVertical,
  HardDrive,
  Inbox,
  LayoutGrid,
  Library,
  Lightbulb,
  ListChecks,
  type LucideIcon,
  Repeat,
  Settings,
  SquareTerminal,
  Trash2,
  Vault,
} from 'lucide-react';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SETTINGS } from '@/lib/glossary-settings';
import { moveOnto, sidebarSections } from '@/lib/sidebar';
import { cn } from '@/lib/utils';

/** The sidebar's own icon for each page. */
const ICON: Record<SidebarItem, LucideIcon> = {
  board: LayoutGrid,
  unread: CircleDot,
  inbox: Inbox,
  todo: ListChecks,
  calendar: CalendarRange,
  routines: Repeat,
  improvements: Lightbulb,
  vault: Vault,
  sessions: SquareTerminal,
  skills: Library,
  days: CalendarDays,
  projects: FolderKanban,
  usage: ChartColumn,
  data: Database,
  storage: HardDrive,
  trash: Trash2,
  guide: BookOpen,
  settings: Settings,
};

/** A dragged page stays in its own list: past the list's end, it goes to that end. */
const withinList: Modifier = ({ transform, draggingNodeRect, containerNodeRect }) => {
  if (!draggingNodeRect || !containerNodeRect) return { ...transform, x: 0 };
  const top = containerNodeRect.top - draggingNodeRect.top;
  const bottom = containerNodeRect.bottom - draggingNodeRect.bottom;
  return { ...transform, x: 0, y: Math.min(Math.max(transform.y, top), bottom) };
};

export function SidebarEditor({
  order,
  hidden,
  labelOf,
  onOrder,
  onHidden,
}: {
  /** Every page, in the order the sidebar lists them. */
  order: readonly SidebarItem[];
  hidden: readonly string[];
  labelOf: (item: SidebarItem) => string;
  /** A new order: the page that moved, its place and how many share its list. */
  onOrder: (next: SidebarItem[], moved: SidebarItem, place: number, of: number) => void;
  onHidden: (item: SidebarItem, shown: boolean) => void;
}) {
  const { main, system } = sidebarSections(order);
  return (
    <div className="grid gap-4">
      <PageList
        title={SETTINGS.sidebarMain}
        items={main}
        order={order}
        hidden={hidden}
        labelOf={labelOf}
        onOrder={onOrder}
        onHidden={onHidden}
      />
      <PageList
        title={SETTINGS.sidebarSystem}
        items={system}
        order={order}
        hidden={hidden}
        labelOf={labelOf}
        onOrder={onOrder}
        onHidden={onHidden}
      />
    </div>
  );
}

function PageList({
  title,
  items,
  order,
  hidden,
  labelOf,
  onOrder,
  onHidden,
}: {
  title: string;
  items: SidebarItem[];
  order: readonly SidebarItem[];
  hidden: readonly string[];
  labelOf: (item: SidebarItem) => string;
  onOrder: (next: SidebarItem[], moved: SidebarItem, place: number, of: number) => void;
  onHidden: (item: SidebarItem, shown: boolean) => void;
}) {
  const id = useId();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const name = (value: string | number) => labelOf(value as SidebarItem);
  const placeOf = (value: string | number) => items.indexOf(value as SidebarItem) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${name(active.id)}: picked up, place ${placeOf(active.id)}`,
    onDragOver: ({ active, over }) =>
      over ? `${name(active.id)}: over place ${placeOf(over.id)}` : `${name(active.id)}`,
    onDragEnd: ({ active, over }) =>
      `${name(active.id)}: put down at place ${placeOf(over?.id ?? active.id)}`,
    onDragCancel: ({ active }) => `${name(active.id)}: put back`,
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const moved = active.id as SidebarItem;
    const next = moveOnto(order, moved, over.id as SidebarItem);
    const list = sidebarSections(next);
    const own = list.system.includes(moved) ? list.system : list.main;
    onOrder(next, moved, own.indexOf(moved) + 1, own.length);
  };
  return (
    <div className="grid gap-1.5">
      <p id={id} className="font-medium text-muted-foreground text-xs">
        {title}
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[withinList]}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: SETTINGS.sidebarAbout },
        }}
      >
        <SortableContext items={items} strategy={verticalListSortingStrategy}>
          <ul aria-labelledby={id} className="card grid divide-y">
            {items.map((item) => (
              <PageRow
                key={item}
                item={item}
                label={labelOf(item)}
                shown={!hidden.includes(item)}
                onHidden={onHidden}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function PageRow({
  item,
  label,
  shown,
  onHidden,
}: {
  item: SidebarItem;
  label: string;
  shown: boolean;
  onHidden: (item: SidebarItem, shown: boolean) => void;
}) {
  const switchId = useId();
  const sortable = useSortable({ id: item });
  const Icon = ICON[item];
  return (
    <li
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      data-dragging={sortable.isDragging || undefined}
      className="relative flex min-h-11 items-center gap-2.5 bg-card py-1.5 pr-3 pl-1.5 first:rounded-t-[calc(var(--card-radius)-1px)] last:rounded-b-[calc(var(--card-radius)-1px)] data-[dragging]:z-10 data-[dragging]:rounded-xl data-[dragging]:shadow-lift"
    >
      <button
        type="button"
        ref={sortable.setActivatorNodeRef}
        {...sortable.attributes}
        {...sortable.listeners}
        aria-label={SETTINGS.sidebarMove(label)}
        title={SETTINGS.sidebarMove(label)}
        className="grid size-8 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing"
      >
        <GripVertical aria-hidden="true" className="size-4" />
      </button>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <Label
        htmlFor={switchId}
        className={cn('min-w-0 flex-1 truncate font-normal', !shown && 'text-muted-foreground')}
      >
        {label}
      </Label>
      <Switch
        id={switchId}
        checked={shown}
        aria-label={SETTINGS.sidebarShow(label)}
        onCheckedChange={(next) => onHidden(item, next)}
      />
    </li>
  );
}
