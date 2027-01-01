// What lies in front of the map for the chosen session: its message box, on its card and scaled with
// it, and the card of what it asks, beside it at its own size. Both follow the camera without a pass of
// React. A card of a request comes up where the pointer may be busy with something else, so it takes
// no press before it has stood still for half a second, and allows nothing before it was read to its
// end (docs/map.md, "Sending and answering"). Loaded with the first near card (web/src/lazy.ts).
import type { HostedSession } from '@shared/types';
import { X } from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { interruptSession, sendPrompt, useChatRequests } from '@/api/chat';
import { sendWithImages } from '@/api/sdk';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { RequestCard } from '@/features/chat/request-card';
import { CardHead } from '@/features/conversation/card-frame';
import { PromptBox } from '@/features/conversation/prompt-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { withImages } from '@/lib/attachments';
import { SETTLE_MS } from '@/lib/card-sheet';
import { boxState } from '@/lib/conversation';
import { CARD } from '@/lib/glossary-chat';
import { MAP } from '@/lib/glossary-map';
import type { MapNode } from '@/lib/map/scene';
import { beside, roomBeside } from '@/lib/map/view';
import { sessionBox } from '@/lib/prompt-box';
import { newSendId } from '@/lib/send-once';
import { kindOffer } from '@/lib/session-kind';
import { type MapCamera, still } from './map-camera';

export interface FrontProps {
  camera: MapCamera;
  node: MapNode;
  session: HostedSession;
  daemon: boolean;
  /** The size its card's inside is laid out at. */
  step: number;
  /** It takes a message from here. */
  takes: boolean;
  /** The card of what it asks is up. */
  answering: boolean;
  box: RefObject<HTMLTextAreaElement | null>;
  /** The box was asked for: it takes the focus as it comes, and says so. */
  wanted: boolean;
  onTaken: () => void;
  onLeave: () => void;
  onOpen: () => void;
  onAnswered: () => void;
}

export default function MapFront(props: FrontProps): ReactNode {
  const { session, takes, answering } = props;
  return (
    <>
      {takes && <Box key={session.id} {...props} />}
      {answering && <Answer key={`answer:${session.id}`} {...props} />}
    </>
  );
}

function Box({
  camera,
  node,
  session,
  daemon,
  step,
  box,
  wanted,
  onTaken,
  onLeave,
}: FrontProps): ReactNode {
  useEffect(() => {
    if (!wanted) return;
    box.current?.focus({ preventScroll: true });
    onTaken();
  }, [wanted, box, onTaken]);
  const layer = useRef<HTMLDivElement>(null);
  const { rect } = node;
  useLayoutEffect(() => {
    const put = () => {
      const { x, y, zoom } = camera.now;
      const el = layer.current;
      if (el) {
        el.style.transform = `translate(${x + rect.x * zoom}px, ${y + rect.y * zoom}px) scale(${zoom / step})`;
      }
    };
    put();
    return camera.follow(put);
  }, [camera, rect.x, rect.y, step]);

  // Its card leaves it as much room as it takes, so it hides nothing of what the session says.
  const own = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = own.current;
    const stage = el?.closest<HTMLElement>('[data-map-stage]');
    if (!el || !stage) return;
    const tell = () => stage.style.setProperty('--map-box', `${el.offsetHeight}px`);
    tell();
    const grown = new ResizeObserver(tell);
    grown.observe(el);
    return () => {
      grown.disconnect();
      stage.style.removeProperty('--map-box');
    };
  }, []);

  const kind = kindOffer(session);
  const send = (text: string, now = false): Promise<boolean> => {
    const said = kind.images ? withImages(text, session.id) : { text, images: [] };
    const going =
      said.images.length > 0
        ? sendWithImages(session.id, said.text, said.images, newSendId(), now)
        : sendPrompt(session.id, text, newSendId(), now);
    return going.then(
      () => true,
      (error: Error) => {
        toastFailure(MAP.notSent, error);
        return false;
      },
    );
  };
  return (
    <div
      ref={layer}
      className="pointer-events-none absolute top-0 left-0 flex origin-top-left flex-col justify-end p-3"
      style={{ width: rect.w * step, height: rect.h * step }}
    >
      <section
        ref={own}
        data-map-over=""
        data-map-front=""
        aria-label={MAP.messageTo(node.title)}
        className="pointer-events-auto touch-auto select-text"
      >
        <PromptBox
          box={sessionBox(session.id, kind)}
          state={boxState(session, daemon)}
          hostedId={session.id}
          cwd={session.cwd}
          project={session.project ?? null}
          onSend={send}
          onSendNow={kind.sendNow ? (text) => send(text, true) : null}
          onInterrupt={() => {
            interruptSession(session.id).catch((error: Error) => toastFailure(MAP.notSent, error));
          }}
          inputRef={box}
          onLeave={onLeave}
        />
      </section>
    </div>
  );
}

/** What it asks, as the chat has it; where no hook told of it, the way to the session. */
function Answer({ camera, node, session, onOpen, onAnswered }: FrontProps): ReactNode {
  const requests = useChatRequests().data?.requests;
  const request = requests?.find((r) => r.sessionId === session.claudeSessionId) ?? null;
  const card = useRef<HTMLDivElement>(null);
  /** The request's own title stands beside the session's, in one head. */
  const [head, setHead] = useState<HTMLElement | null>(null);
  const { rect } = node;

  // It stood still for half a second: neither the map moved under it nor did its request change.
  const standing = request?.id ?? null;
  const [settled, setSettled] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another request starts it again
  useLayoutEffect(() => {
    let timer = 0;
    const settle = () => {
      setSettled(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSettled(true), SETTLE_MS);
    };
    let at = '';
    const put = () => {
      const el = card.current;
      if (!el) return;
      const { x, y } = beside(rect, camera.now, camera.size, {
        width: el.offsetWidth,
        height: el.offsetHeight,
      });
      const to = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      if (to === at) return;
      at = to;
      el.style.transform = to;
      settle();
    };
    settle();
    put();
    // The map makes room for both once, as it comes up; where it goes after that is the person's.
    let roomed = false;
    const grown = new ResizeObserver(([entry]) => {
      const el = card.current;
      if (el && entry && !roomed && standing !== null) {
        roomed = true;
        const size = { width: el.offsetWidth, height: el.offsetHeight };
        const to = roomBeside(rect, camera.now, camera.size, size);
        if (to !== camera.now) camera.fly(to, still());
      }
      put();
    });
    if (card.current) grown.observe(card.current);
    const unfollow = camera.follow(put);
    return () => {
      window.clearTimeout(timer);
      grown.disconnect();
      unfollow();
    };
  }, [camera, rect.x, rect.y, standing]);

  // Answered here or elsewhere: nothing waits any more.
  const waits = node.waits;
  useEffect(() => {
    if (!waits) onAnswered();
  }, [waits, onAnswered]);

  return (
    <section
      ref={card}
      data-map-over=""
      data-map-front=""
      data-map-answer={settled ? 'ready' : 'settling'}
      aria-label={MAP.asks(node.title)}
      // One frame: the request's own, a waiting card inside a waiting one, draws none (app.css).
      data-card-tone="waiting"
      className="absolute top-0 left-0 z-20 flex max-h-[70%] w-[min(35rem,calc(100%-1.5rem))] touch-auto select-text flex-col overflow-auto rounded-xl border border-(--waiting-edge) bg-popover p-3 text-popover-foreground shadow-(--lift-shadow)"
    >
      <div className="mb-2 flex items-start gap-2">
        <span className="grid h-5 place-items-center">
          <StateShape shape="waiting" />
        </span>
        <div className="grid min-w-0 flex-1 text-sm leading-5">
          <div ref={setHead} />
          <h2 className="truncate text-muted-foreground">{node.title}</h2>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={MAP.closeAsk}
          className="-mt-1 -mr-1"
          onClick={onAnswered}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <div inert={!settled}>
        {request ? (
          <CardHead value={head}>
            <RequestCard key={request.id} request={request} cwd={session.cwd} careful={onOpen} />
          </CardHead>
        ) : (
          requests && (
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
              {MAP.asksThere}
              <Button size="sm" variant="outline" onClick={onOpen}>
                {CARD.openSession}
              </Button>
            </p>
          )
        )}
      </div>
    </section>
  );
}
