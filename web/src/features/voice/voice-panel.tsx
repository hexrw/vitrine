// What the microphone button's run does now, over the button: that it listens and in which
// language, where the audio goes, the words that may still change, or why it stopped. It never
// takes the focus, which stays in the box. Loaded when a run first starts.
import { Mic, MicOff } from 'lucide-react';
import type { RefObject } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { languageName, VOICE } from '@/lib/glossary-voice';
import type { SpeechState } from '@/lib/speech';

function line({ phase, lang, fault }: SpeechState): string {
  const language = languageName(lang);
  if (phase === 'error') return VOICE.faults[fault ?? 'other'];
  if (phase === 'fetching') return VOICE.fetching(language);
  if (phase === 'asking') return VOICE.asking;
  if (phase === 'listening') return VOICE.listening(language);
  return phase === 'settling' ? VOICE.settling : VOICE.preparing;
}

export default function VoicePanel({
  state,
  anchor,
}: {
  state: SpeechState;
  anchor: RefObject<HTMLButtonElement | null>;
}) {
  const failed = state.phase === 'error';
  const Icon = failed ? MicOff : Mic;
  const keep = (event: Event) => event.preventDefault();
  return (
    <Popover open>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side="top"
        align="end"
        aria-label={VOICE.panel}
        data-voice-panel={state.phase}
        className="grid w-72 max-w-[calc(100vw-2rem)] gap-1.5 p-3 text-sm"
        onOpenAutoFocus={keep}
        onCloseAutoFocus={keep}
        onInteractOutside={keep}
        onEscapeKeyDown={keep}
      >
        <p role="status" className="flex items-start gap-2">
          <Icon
            aria-hidden="true"
            className={
              state.phase === 'listening'
                ? 'mt-0.5 size-4 shrink-0 motion-safe:animate-pulse'
                : 'mt-0.5 size-4 shrink-0'
            }
          />
          <span className="min-w-0">{line(state)}</span>
        </p>
        {state.interim && (
          // Not read out: it changes with every word, and what settles goes into the box.
          <p
            aria-hidden="true"
            data-voice-interim=""
            className="line-clamp-4 text-muted-foreground [overflow-wrap:anywhere]"
          >
            {state.interim}
          </p>
        )}
        {!failed && (
          <p className="text-muted-foreground text-xs">
            {state.lang && `${state.local ? VOICE.here : VOICE.maker} · `}
            {VOICE.keys}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
