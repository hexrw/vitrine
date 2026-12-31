// Follows a file dragged over the window (docs/chat.md, "A file carried to another session"): what
// it rests on opens (lib/spring-open.ts), and one let go on a session's card is attached to that
// session. An element says what it opens by the attributes `springs` gives it, so nothing else about
// it changes. The desktop app's page gets the same events: its shell only looks on at a drop
// (docs/desktop.md, "Dropped files"). Its own chunk, after the first paint.
import type { HostedSession } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { setSwitcherOpen } from '@/features/switcher/switcher-store';
import { droppedFiles } from '@/lib/desktop-app';
import {
  AT_REST,
  SPRING_MS,
  type SpringEvent,
  type SpringTarget,
  springOf,
  springStep,
  takesDrop,
} from '@/lib/spring-open';
import { attachToCard } from './attach-to-card';
import { setFileDrag, setSprung } from './spring-store';

/** A drag over the window says so all the time; silent for this long, it is gone. */
const SILENT_MS = 1500;
/** On the element whose wait runs: its fill grows (app.css). */
const WAITS = 'data-spring-wait';

const elementOf = (event: DragEvent): Element | null =>
  event.target instanceof Element
    ? event.target
    : event.target instanceof Node
      ? event.target.parentElement
      : null;

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true;

export default function SpringHost() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;

  useEffect(() => {
    let now = AT_REST;
    let waits: HTMLElement | null = null;
    let timer = 0;
    let silence = 0;
    /** The element the drag came into last: leaving that one is leaving the window. */
    let entered: EventTarget | null = null;
    /** The folded list was opened by this drag, and closes with it. */
    let list = false;

    const sessionOf = (on: SpringTarget): HostedSession | undefined =>
      client
        .getQueryData(hostedSessionsQuery.queryKey)
        ?.sessions.find(
          (s) => s.id === on.id || (on.kind === 'row' && s.claudeSessionId === on.id),
        );

    const under = (event: DragEvent): { el: HTMLElement | null; on: SpringTarget | null } => {
      const el = elementOf(event)?.closest<HTMLElement>('[data-spring]') ?? null;
      const on = springOf(
        el?.dataset.spring,
        el?.dataset.springId,
        // The card of the session on screen, and the button of a list that is open. A line's
        // `data-active` is only that its detail shows.
        (el?.dataset.spring === 'session' && el.dataset.active === 'true') ||
          el?.getAttribute('aria-expanded') === 'true',
      );
      // A line whose session Vitrine does not run leads to no box.
      const nowhere = on?.kind === 'row' && !sessionOf(on);
      return { el, on: on && nowhere ? { ...on, open: true } : on };
    };

    const open = (on: SpringTarget, el: HTMLElement | null) => {
      if (on.kind === 'list') {
        list = true;
        setSwitcherOpen(true);
      } else if (on.kind === 'chat') {
        el?.click();
      } else {
        const session = sessionOf(on);
        if (!session) return;
        setSprung(session.id);
        list = false;
        // A card's own click, so what opens and where the list stands are the same as by a click.
        const card = on.kind === 'session' && el?.isConnected ? el : null;
        if (card) (card.querySelector<HTMLElement>('[data-session-link]') ?? card).click();
        else void go.current({ to: '/sessions/{-$id}', params: { id: session.id } });
      }
    };

    const step = (event: SpringEvent, el: HTMLElement | null) => {
      const was = now;
      const next = springStep(was, event);
      now = next.now;
      setFileDrag(now.files);
      if (now.due !== was.due || (now.due !== null && el !== waits)) {
        window.clearTimeout(timer);
        waits?.removeAttribute(WAITS);
        const { due } = now;
        if (due === null) waits = null;
        else {
          waits = el;
          el?.style.setProperty('--spring-ms', `${SPRING_MS}ms`);
          el?.setAttribute(WAITS, '');
          timer = window.setTimeout(() => step({ type: 'time', at: due }, el), due - Date.now());
        }
      }
      if (next.opens) open(next.opens, el);
    };

    const end = () => {
      window.clearTimeout(silence);
      entered = null;
      step({ type: 'end' }, null);
      if (list) setSwitcherOpen(false);
      list = false;
    };

    const over = (event: DragEvent) => {
      const files = carriesFiles(event);
      if (!files && !now.files) return;
      const { el, on } = under(event);
      const point = { x: event.clientX, y: event.clientY };
      step({ type: 'over', files, on, at: Date.now(), point }, el);
      if (!files) return;
      window.clearTimeout(silence);
      silence = window.setTimeout(end, SILENT_MS);
      // The box, a terminal or a file field takes it.
      if (event.defaultPrevented || elementOf(event)?.closest('input[type="file"]')) return;
      // Let go beside them, a browser would show the file in place of this page.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = takesDrop(on) ? 'copy' : 'none';
    };

    const drop = (event: DragEvent) => {
      const { on } = under(event);
      const taken = event.defaultPrevented || !carriesFiles(event);
      end();
      if (taken || !takesDrop(on)) return;
      const session = sessionOf(on);
      // Before anything is waited for: the event forgets them once it is over.
      const given = [...(event.dataTransfer?.files ?? [])];
      if (!session || given.length === 0) return;
      event.preventDefault();
      void droppedFiles(window, given).then((known) =>
        attachToCard(session, { given, known }, () => {
          void go.current({
            to: '/sessions/{-$id}',
            params: { id: session.id },
            search: { pane: 'chat' },
          });
        }),
      );
    };

    const enter = (event: DragEvent) => {
      entered = event.target;
    };
    // What is entered says so before what is left does. Not by `relatedTarget`: a web view may
    // leave it empty inside the window too.
    const leave = (event: DragEvent) => {
      if (event.target === entered && now.files) end();
    };

    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      end();
    };
  }, [client]);
  return null;
}
