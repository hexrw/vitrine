import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { todoQuery } from '@/api/queries';
import { remindersQuery } from '@/api/reminders';
import { routineCalendarQuery } from '@/api/routines';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { AgendaView } from '@/features/reminders/agenda-page';
import { openRemind } from '@/features/reminders/remind-store';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useIsMobile } from '@/hooks/use-mobile';
import { useNow } from '@/hooks/use-now';
import { useStored } from '@/hooks/use-stored';
import { nextHour } from '@/lib/agenda';
import {
  CALENDAR_VIEWS,
  type CalendarDay,
  type CalendarItem,
  type CalendarView,
  calendarItems,
  dayOf,
  LAYERS,
  type LayerId,
  monthGrid,
  periodTitle,
  SLOT_MINUTES,
  shiftAnchor,
  slotTime,
  viewDays,
} from '@/lib/calendar';
import { isoDay } from '@/lib/days';
import { language, timePrefsNow } from '@/lib/format';
import { weekStart as weekStartNow } from '@/lib/format-when';
import { CALENDAR, CALENDAR_PAGE, REMINDERS } from '@/lib/glossary-reminders';
import { MonthView } from './month-view';
import { TimeGrid } from './time-grid';

const VIEW_KEY = 'vitrine.calendar.view';
const LAYERS_KEY = 'vitrine.calendar.layers';

const parseView = (raw: string | null): CalendarView =>
  CALENDAR_VIEWS.find((v) => v === raw) ?? 'agenda';

const DEFAULT_LAYERS = new Set(LAYERS.filter((l) => l.on).map((l) => l.id));
function parseLayers(raw: string | null): Set<LayerId> {
  if (!raw) return DEFAULT_LAYERS;
  try {
    const list: unknown = JSON.parse(raw);
    if (Array.isArray(list))
      return new Set(LAYERS.filter((l) => list.includes(l.id)).map((l) => l.id));
  } catch {
    // a broken value: the defaults
  }
  return DEFAULT_LAYERS;
}
const serializeLayers = (on: Set<LayerId>) => JSON.stringify([...on]);

/** Midnight of a YYYY-MM-DD day, local. */
function fromKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getTime();
}

const slotOf = (ms: number) => {
  const t = new Date(ms);
  return Math.floor((t.getHours() * 60 + t.getMinutes()) / SLOT_MINUTES);
};

/**
 * The Calendar (docs/scheduling.md, "The calendar"): the agenda, the month, the week and the day,
 * with Today, previous and next, the view switch, the layers and Remind me in the header; the view
 * and the day are in the address, the view and the layers are remembered in this browser.
 */
export function CalendarPage() {
  useDocumentTitle(CALENDAR_PAGE);
  const now = useNow();
  const search = useSearch({ from: '/calendar' });
  const navigate = useNavigate({ from: '/calendar' });
  const [storedView, storeView] = useStored(VIEW_KEY, parseView);
  const [layers, setLayers] = useStored(LAYERS_KEY, parseLayers, serializeLayers);
  const narrow = useIsMobile();
  const [slot, setSlot] = useState(() => slotOf(Date.now()));
  const view = search.view ?? storedView;
  const anchor = search.date ? fromKey(search.date) : dayOf(now).start;
  const weekStart = weekStartNow();
  const prefs = timePrefsNow();
  const locale = language();
  const grid = view !== 'agenda';

  const reminders = useQuery(remindersQuery);
  const sessions = useQuery({ ...hostedSessionsQuery, enabled: grid && layers.has('wakeUps') });
  const todo = useQuery({ ...todoQuery('open'), enabled: grid && layers.has('expiry') });

  const go = (next: { view?: CalendarView; date?: number }) => {
    if (next.view) storeView(next.view);
    void navigate({
      search: (prev) => ({
        ...prev,
        ...(next.view ? { view: next.view } : {}),
        ...(next.date !== undefined ? { date: isoDay(next.date) } : {}),
      }),
      replace: true,
    });
  };

  const days: CalendarDay[] =
    view === 'month'
      ? monthGrid(new Date(anchor).getFullYear(), new Date(anchor).getMonth(), weekStart).flat()
      : view === 'week' || view === 'day'
        ? viewDays(view, anchor, weekStart, narrow)
        : [];
  const from = days[0]?.start ?? anchor;
  const to = days[days.length - 1]?.end ?? anchor;
  const routineRuns = useQuery({
    ...routineCalendarQuery(from, to),
    enabled: grid && layers.has('routineRuns') && to > from,
  });
  const items = grid
    ? calendarItems(
        layers,
        {
          reminders: reminders.data?.items ?? [],
          sessions: sessions.data?.sessions ?? [],
          todo: todo.data?.items ?? [],
          routineRuns: routineRuns.data?.items ?? [],
        },
        from,
        to,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      )
    : [];
  const title = periodTitle(view, anchor, prefs, weekStart, narrow, locale);

  const openItem = (item: CalendarItem) => {
    if (item.ref.kind === 'reminder') openRemind({ edit: item.ref.entry });
    else if (item.ref.kind === 'session') {
      void navigate({ to: '/sessions/{-$id}', params: { id: item.ref.hostedId } });
    } else if (item.ref.kind === 'routine') {
      void navigate({ to: '/routines', search: { runs: item.ref.routineId } });
    } else void navigate({ to: '/todo' });
  };
  /** A new entry on a day: the next hour today, 09:00 another day. */
  const newOnDay = (day: CalendarDay) =>
    openRemind({
      at: day.key === dayOf(now).key ? nextHour(now) : slotTime(day, 18),
    });
  const newAt = (at: number) => openRemind({ at });
  const newHere = () =>
    view === 'week' || view === 'day'
      ? newAt(slotTime(dayOf(anchor), slot))
      : newOnDay(dayOf(anchor));
  const step = (dir: number) => go({ date: shiftAnchor(view, anchor, dir, narrow) });
  const today = () => {
    setSlot(slotOf(Date.now()));
    go({ date: dayOf(Date.now()).start });
  };

  useShortcuts('calendar', {
    'calendar.today': today,
    'calendar.prev': () => grid && step(-1),
    'calendar.next': () => grid && step(1),
    'calendar.agenda': () => go({ view: 'agenda' }),
    'calendar.month': () => go({ view: 'month' }),
    'calendar.week': () => go({ view: 'week' }),
    'calendar.day': () => go({ view: 'day' }),
    'calendar.new': newHere,
  });

  const toggleLayer = (id: LayerId, on: boolean) => {
    const next = new Set(layers);
    if (on) next.add(id);
    else next.delete(id);
    setLayers(next);
  };

  return (
    <PageFrame
      crumb={CALENDAR_PAGE}
      underBoard={false}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="max-sm:hidden"
            onClick={() => openRemind({ kind: 'event' })}
          >
            {REMINDERS.newEvent}
          </Button>
          <Button size="sm" variant="outline" onClick={() => openRemind()}>
            {REMINDERS.remindMe}
          </Button>
        </div>
      }
    >
      <PageTitle>{CALENDAR_PAGE}</PageTitle>
      <p className="mt-1 max-w-[70ch] text-muted-foreground">{CALENDAR.description}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2" data-calendar-header="">
        <Button size="sm" variant="outline" onClick={today}>
          {CALENDAR.today}
        </Button>
        {grid && (
          <div className="flex items-center">
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={CALENDAR.previous}
              onClick={() => step(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={CALENDAR.next}
              onClick={() => step(1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        )}
        {grid && (
          <h2
            className="min-w-0 font-semibold text-base sm:text-lg"
            aria-live="polite"
            data-calendar-title=""
          >
            {title}
          </h2>
        )}
        <div className="ml-auto flex items-center gap-2">
          <ToggleGroup
            type="single"
            variant="default"
            size="sm"
            spacing={0.5}
            // On a phone each as wide as its word, so the views stand beside Today and Layers.
            className="segmented grid auto-cols-fr grid-flow-col max-sm:auto-cols-auto"
            aria-label={CALENDAR.view}
            value={view}
            onValueChange={(v) => {
              const next = CALENDAR_VIEWS.find((c) => c === v);
              if (next) go({ view: next });
            }}
          >
            {CALENDAR_VIEWS.map((v) => (
              <ToggleGroupItem key={v} value={v} className="h-7.5 px-2.5 max-sm:px-2">
                {v === 'week' && narrow ? CALENDAR.threeDays : CALENDAR.views[v]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" aria-label={CALENDAR.layers}>
                <Layers aria-hidden="true" />
                <span className="max-sm:sr-only">{CALENDAR.layers}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{CALENDAR.layers}</DropdownMenuLabel>
              {LAYERS.map((l) => (
                <DropdownMenuCheckboxItem
                  key={l.id}
                  checked={layers.has(l.id)}
                  onCheckedChange={(on) => toggleLayer(l.id, on === true)}
                  onSelect={(event) => event.preventDefault()}
                  data-layer-toggle={l.id}
                >
                  {CALENDAR.layer[l.id]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="mt-4">
        {view === 'agenda' ? (
          <AgendaView now={now} />
        ) : view === 'month' ? (
          <MonthView
            anchor={anchor}
            now={now}
            items={items}
            weekStart={weekStart}
            narrow={narrow}
            prefs={prefs}
            locale={locale}
            title={title}
            onFocusDay={(day) => go({ date: day })}
            onNew={newOnDay}
            onOpen={openItem}
            onOpenDay={(day) => go({ view: 'day', date: day.start })}
          />
        ) : (
          <TimeGrid
            view={view}
            days={days}
            anchor={anchor}
            slot={slot}
            now={now}
            items={items}
            weekStart={weekStart}
            title={title}
            onFocus={(day, s) => {
              setSlot(s);
              if (day !== dayOf(anchor).start) go({ date: day });
            }}
            onNew={newAt}
            onNewAllDay={(day) => openRemind({ at: day.start, allDay: true, kind: 'event' })}
            onOpen={openItem}
            onOpenDay={(day) => go({ view: 'day', date: day.start })}
          />
        )}
      </div>
    </PageFrame>
  );
}
