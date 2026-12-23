import type { Item } from '@shared/types';
import {
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  StepBack,
  StepForward,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { CannotPlay } from '@/components/cannot-play';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { fileUrl } from '@/lib/files';
import { clock } from '@/lib/format';
import { keyName } from '@/lib/keys';
import {
  chapterAt,
  frameStep,
  nextSpeed,
  numberKeyTime,
  playerClock,
  seekBy,
  speedLabel,
} from '@/lib/playback';
import { shortcutFor } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { Scrubber, setPlayed } from './scrubber';
import { SpeedMenu } from './speed-menu';
import { useVideoState } from './use-video-state';
import {
  frameRate,
  measureFrameRate,
  releaseVideo,
  storedSpeed,
  storeSpeed,
  videoFor,
} from './video-store';

const quietly = () => {
  // Playback, full screen and picture in picture can be refused; the controls show what happened.
};

/** A control on the player's bar: the stock stage button, its name and key in a tooltip. */
function BarButton({
  label,
  keys,
  hint,
  pressed,
  onClick,
  children,
}: {
  label: string;
  keys?: string;
  /** The key as printed, for the tooltip. */
  hint?: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-keyshortcuts={keys}
          aria-pressed={pressed}
          onClick={onClick}
          className="aria-pressed:bg-accent"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{hint ? `${label} (${hint})` : label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A screen recording with the app's own controls: play, a scrubber with the
 * chapters, time, speed, frame steps, picture in picture and full screen, and
 * keys while it has focus (see the ? overlay). The <video> element itself is
 * kept outside React (video-store), so a live refresh never interrupts it.
 */
export function VideoPlayer({
  item,
  ratio,
  maxWidth,
  preload,
  onMeasured,
  autoPlay = false,
}: {
  item: Item;
  /** Starts playing as it opens, with the keys (the viewer opened from a Play button). */
  autoPlay?: boolean;
  ratio: number;
  /** The widest the video is shown, in CSS px; it also keeps within the column and 72% of the window's height. */
  maxWidth: number | undefined;
  preload: 'none' | 'metadata';
  onMeasured: (ratio: number) => void;
}) {
  const chapters = item.meta.chapters ?? [];
  const src = item.objectKey ? fileUrl(item.objectKey) : undefined;
  const poster = item.posterKey ? fileUrl(item.posterKey) : undefined;
  const title = item.title ?? 'Video';

  const [video] = useState(() => videoFor(item.id));
  const state = useVideoState(video);
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [precise, setPrecise] = useState(false);
  const [flash, setFlash] = useState<{ n: number; text: string } | null>(null);
  const length = state.duration ?? item.meta.duration ?? null;

  // Take the element (back) in the same commit that mounts this player.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host && video.parentElement !== host) host.appendChild(video);
    return () => releaseVideo(item.id, video);
  }, [video, item.id]);

  // Only real changes touch the element: setting src again, even to the same file, reloads it.
  useLayoutEffect(() => {
    // preload first: the load that setting src starts reads it.
    if (video.readyState === 0 && video.preload !== preload) video.preload = preload;
    if (poster && video.getAttribute('poster') !== poster) video.setAttribute('poster', poster);
    if (!poster) video.removeAttribute('poster');
    if (src && video.getAttribute('src') !== src) video.setAttribute('src', src);
    video.setAttribute('aria-label', title);
  }, [video, src, poster, preload, title]);

  useEffect(() => {
    const onMetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        onMeasured(video.videoWidth / video.videoHeight);
      }
    };
    const onPlay = () => {
      // A speed chosen in another player applies here from the next play.
      const rate = storedSpeed();
      if (video.playbackRate !== rate) {
        video.defaultPlaybackRate = rate;
        video.playbackRate = rate;
      }
      setPrecise(false);
    };
    const onPlaying = () => measureFrameRate(video);
    onMetadata();
    video.addEventListener('loadedmetadata', onMetadata);
    video.addEventListener('play', onPlay);
    video.addEventListener('playing', onPlaying);
    return () => {
      video.removeEventListener('loadedmetadata', onMetadata);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('playing', onPlaying);
    };
  }, [video, onMeasured]);

  // Opened to be watched: play at once. Playback can be refused; the play button then stays.
  useEffect(() => {
    if (autoPlay) video.play().catch(quietly);
  }, [autoPlay, video]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // The fill follows the clock every frame while playing; timeupdate alone comes four times a second.
  useLayoutEffect(() => {
    setPlayed(scrubRef.current, state.time, length);
  }, [state.time, length]);
  useEffect(() => {
    if (state.paused || !length) return;
    let frame = 0;
    const tick = () => {
      setPlayed(scrubRef.current, video.currentTime, length);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state.paused, length, video]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 900);
    return () => clearTimeout(timer);
  }, [flash]);
  const say = (text: string) => setFlash({ n: Date.now(), text });

  /** A preload="none" video loads once it is asked to show a frame. */
  const wake = () => {
    if (video.readyState === 0 && video.preload === 'none') video.preload = 'metadata';
  };
  const play = () => {
    video.play().catch(quietly);
  };
  const toggle = () => {
    if (video.paused || video.ended) play();
    else video.pause();
  };
  const seek = (time: number) => {
    setPrecise(false);
    video.currentTime = time;
    setPlayed(scrubRef.current, time, length);
    wake();
  };
  const jump = (by: number) => seek(seekBy(video.currentTime, by, length));
  const stepFrame = (direction: 1 | -1) => {
    video.pause();
    const time = frameStep(video.currentTime, frameRate(video), direction, length);
    video.currentTime = time;
    setPlayed(scrubRef.current, time, length);
    setPrecise(true);
    wake();
  };
  const setSpeed = (rate: number) => {
    video.defaultPlaybackRate = rate;
    video.playbackRate = rate;
    storeSpeed(rate);
    say(`Speed ${speedLabel(rate)}`);
  };

  const canFullscreen = document.fullscreenEnabled || 'webkitEnterFullscreen' in video;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(quietly);
    } else if (document.fullscreenEnabled) {
      rootRef.current?.requestFullscreen().catch(quietly);
    } else if ('webkitEnterFullscreen' in video) {
      // iPhone Safari: only the video itself goes full screen, with the system's controls.
      (video as unknown as { webkitEnterFullscreen: () => void }).webkitEnterFullscreen();
    }
  };

  const canPip = Boolean(document.pictureInPictureEnabled) && !video.disablePictureInPicture;
  const togglePip = () => {
    if (document.pictureInPictureElement === video) {
      document.exitPictureInPicture().catch(quietly);
    } else if (video.readyState === 0) {
      wake();
      video.addEventListener(
        'loadedmetadata',
        () => {
          video.requestPictureInPicture().catch(quietly);
        },
        { once: true },
      );
    } else {
      video.requestPictureInPicture().catch(quietly);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = keyName(event);
    // Space and Enter on a button press that button.
    if ((key === 'Space' || key === 'Enter') && event.target instanceof HTMLButtonElement) return;
    if (/^[1-9]$/.test(key)) {
      const digit = Number(key);
      const time = numberKeyTime(digit, chapters, length);
      if (time === null) return;
      event.preventDefault();
      seek(time);
      const chapter = chapters[digit - 1];
      say(chapter ? `${digit}  ${chapter.label}` : playerClock(time, length));
      return;
    }
    const id = shortcutFor('player', key);
    if (!id) return;
    event.preventDefault();
    switch (id) {
      case 'player.toggle':
        toggle();
        break;
      case 'player.back5':
        jump(-5);
        say('−5 s');
        break;
      case 'player.forward5':
        jump(5);
        say('+5 s');
        break;
      case 'player.back1':
        jump(-1);
        break;
      case 'player.forward1':
        jump(1);
        break;
      case 'player.prevFrame':
        stepFrame(-1);
        break;
      case 'player.nextFrame':
        stepFrame(1);
        break;
      case 'player.slower':
        setSpeed(nextSpeed(video.playbackRate, -1));
        break;
      case 'player.faster':
        setSpeed(nextSpeed(video.playbackRate, 1));
        break;
      case 'player.start':
        seek(0);
        break;
      case 'player.end':
        if (length) seek(length);
        break;
      case 'player.fullscreen':
        if (canFullscreen) toggleFullscreen();
        break;
      case 'player.pip':
        if (canPip) togglePip();
        break;
      case 'player.leave':
        // Back to the exhibit, where the page's keys (j, k, e) work again.
        rootRef.current?.closest<HTMLElement>('figure')?.focus();
        break;
      default:
        break;
    }
  };

  const playing = !state.paused && !state.ended;
  const active = chapterAt(chapters, state.time);
  const chapter = chapters[active];

  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a media player, not a form's fieldset */}
      <div
        ref={rootRef}
        data-player=""
        data-autofocus={autoPlay ? '' : undefined}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the player takes its keys while focused, as native controls do
        tabIndex={0}
        role="group"
        aria-roledescription="video player"
        aria-label={title}
        onKeyDown={onKeyDown}
        className={cn(
          'stage relative w-fit max-w-full overflow-hidden rounded-xl bg-stage text-stage-foreground shadow-card outline-none ring-1 ring-card-edge focus-visible:ring-[3px] focus-visible:ring-ring/50',
          fullscreen && 'flex size-full max-w-none flex-col rounded-none',
        )}
      >
        <div
          className={cn('relative max-w-full', fullscreen && 'min-h-0 w-full flex-1')}
          style={
            fullscreen
              ? undefined
              : {
                  aspectRatio: ratio,
                  width: `min(100cqw, calc(72vh * ${ratio})${maxWidth ? `, ${maxWidth}px` : ''})`,
                }
          }
        >
          {/* The <video> is put in here by hand; React leaves this element's children alone. */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the picture plays or pauses, as Space does */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the player's keys do the same */}
          <div
            ref={hostRef}
            className="absolute inset-0"
            onClick={toggle}
            onDoubleClick={canFullscreen ? toggleFullscreen : undefined}
          />
          {!state.started && !playing && !state.failed && (
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={`Play ${title}`}
              onClick={() => {
                play();
                rootRef.current?.focus({ preventScroll: true });
              }}
              className="glass-media absolute top-1/2 left-1/2 size-16 -translate-x-1/2 -translate-y-1/2 hover:bg-black/60"
            >
              <Play aria-hidden="true" className="size-7 translate-x-0.5 fill-current" />
            </Button>
          )}
          {flash && (
            <p
              key={flash.n}
              aria-hidden="true"
              className="glass-media pointer-events-none absolute top-3 animate-in fade-in-0 left-1/2 max-w-[80%] -translate-x-1/2 truncate rounded-full px-3 py-1 font-medium text-sm"
            >
              {flash.text}
            </p>
          )}
          {state.failed && (
            <CannotPlay
              file={item.objectKey ? fileUrl(item.objectKey, { download: true }) : null}
              className="glass-media absolute inset-x-3 bottom-3 rounded-xl px-3 py-2"
            />
          )}
        </div>
        {/* w-0 min-w-full: the bar takes the video's width and never widens the case. */}
        <div className="w-0 min-w-full p-1.5">
          <div className="glass-dark rounded-xl px-2.5 pt-0.5 pb-1">
            <Scrubber
              scrubRef={scrubRef}
              video={video}
              time={state.time}
              length={length}
              buffered={state.buffered}
              chapters={chapters}
              ratio={ratio}
              src={src}
              onSeek={seek}
            />
            <div className="flex items-center gap-0.5">
              <BarButton
                label={playing ? 'Pause' : 'Play'}
                keys="Space K"
                hint="Space"
                onClick={toggle}
              >
                {playing ? (
                  <Pause aria-hidden="true" className="fill-current" />
                ) : (
                  <Play aria-hidden="true" className="fill-current" />
                )}
              </BarButton>
              <BarButton label="Previous frame" keys="Comma" hint="," onClick={() => stepFrame(-1)}>
                <StepBack aria-hidden="true" />
              </BarButton>
              <BarButton label="Next frame" keys="Period" hint="." onClick={() => stepFrame(1)}>
                <StepForward aria-hidden="true" />
              </BarButton>
              <span className="ml-1.5 whitespace-nowrap text-xs tabular-nums">
                <span className="sr-only">Time </span>
                {playerClock(state.time, length, precise && state.paused)}
                <span className="text-stage-muted">
                  {' / '}
                  {length ? playerClock(length, length) : '–:––'}
                </span>
              </span>
              <span className="ml-2 min-w-0 flex-1 truncate text-stage-muted text-xs">
                {chapter && (
                  <>
                    <span className="sr-only">Chapter: </span>
                    {chapter.label}
                  </>
                )}
              </span>
              <SpeedMenu rate={state.rate} onChange={setSpeed} />
              {canPip && (
                <BarButton
                  label={state.pip ? 'Leave picture in picture' : 'Picture in picture'}
                  keys="P"
                  hint="P"
                  pressed={state.pip}
                  onClick={togglePip}
                >
                  <PictureInPicture2 aria-hidden="true" />
                </BarButton>
              )}
              {canFullscreen && (
                <BarButton
                  label={fullscreen ? 'Leave full screen' : 'Full screen'}
                  keys="F"
                  hint="F"
                  onClick={toggleFullscreen}
                >
                  {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
                </BarButton>
              )}
            </div>
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {flash?.text ?? ''}
        </p>
      </div>
      {chapters.length > 0 && (
        <ol className="flex w-0 min-w-full flex-wrap gap-1.5 pt-2.5" aria-label="Chapters">
          {chapters.map((c, i) => (
            <li key={`${c.t}-${c.label}`}>
              <Button
                variant="secondary"
                size="sm"
                aria-current={i === active ? 'step' : undefined}
                aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                onClick={() => {
                  seek(c.t);
                  play();
                }}
                className="h-auto min-h-8 whitespace-normal py-1 text-left font-normal aria-[current=step]:bg-tint aria-[current=step]:text-tint-ink"
              >
                <span
                  className={cn(
                    'text-xs tabular-nums',
                    i === active ? 'text-inherit' : 'text-muted-foreground',
                  )}
                >
                  {clock(c.t)}
                </span>
                {c.label}
              </Button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
