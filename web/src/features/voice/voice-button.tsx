// The microphone button of a box whose text goes to an agent (docs/chat.md, "Speaking a prompt"):
// it speaks into the box where the browser recognises speech on this device, and elsewhere puts the
// focus in the box and says once per device how to dictate with the system. What is said is text in
// the box; nothing is sent by it.
import { Mic, Square } from 'lucide-react';
import { lazy, type RefObject, Suspense, useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { type SpokenField, useSpeech } from '@/hooks/use-speech';
import { readStored, writeStored } from '@/hooks/use-stored';
import { loadVoicePanel } from '@/lazy';
import { phoneAgent } from '@/lib/device';
import { VOICE } from '@/lib/glossary-voice';
import { keyHint } from '@/lib/row-menu';
import { cn } from '@/lib/utils';
import { useOfferVoice } from './voice-boxes';

const VoicePanel = lazy(loadVoicePanel);
/** Set once this device was told how to dictate. */
const HINTED = 'vitrine.voice.hinted';

function hintOnce() {
  if (readStored(HINTED)) return;
  writeStored(HINTED, '1');
  toast(VOICE.hint, {
    description: phoneAgent(navigator.userAgent) ? VOICE.hintPhone : VOICE.hintMac,
    duration: 15_000,
  });
}

export function VoiceButton({
  field,
  text,
  disabled = false,
  className,
}: {
  field: RefObject<SpokenField | null>;
  /** What the box holds now. */
  text: string;
  disabled?: boolean;
  className?: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const { state, listens, setting, press } = useSpeech({ field, button, text, onHint: hintOnce });
  const on = setting !== 'off' && !disabled;
  useOfferVoice(on, field, press);
  if (setting === 'off') return null;
  const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
  const name = listens ? VOICE.stop : VOICE.speak;
  return (
    <>
      <Button
        ref={button}
        type="button"
        // Listening: filled, and a square to stop it with, so it never rests on colour alone.
        variant={listens ? 'default' : 'ghost'}
        size="icon"
        className={cn('shrink-0', !listens && 'text-muted-foreground', className)}
        aria-label={name}
        aria-keyshortcuts="Meta+Shift+U Control+Shift+U"
        title={`${listens ? VOICE.stopHint : `${name}: ${VOICE.speakHint}`} (${keyHint({ shortcut: 'speak' }, mac)})`}
        data-voice={state.phase}
        disabled={disabled}
        // The box keeps the focus and its caret, and a phone's keyboard stays up.
        onMouseDown={(event) => event.preventDefault()}
        onClick={press}
      >
        {listens ? (
          <Square aria-hidden="true" className="size-3 fill-current" />
        ) : (
          <Mic aria-hidden="true" />
        )}
      </Button>
      {(listens || state.phase === 'error') && (
        <Suspense fallback={null}>
          <VoicePanel state={state} anchor={button} />
        </Suspense>
      )}
    </>
  );
}
