// Quick capture, /capture (docs/desktop.md, "Quick capture"): one box and where it goes, for a small
// window the desktop app shows over any program. Nothing is sent as the page loads or from its
// address; a prompt goes by the calls the Master's page and New session use.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { recentFoldersQuery, useCreateHosted } from '@/api/hosted';
import { masterState, sendMaster } from '@/api/master';
import { settingsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { InlineError } from '@/features/errors/error-box';
import { useDocumentTitle } from '@/hooks/use-document-title';
import {
  type CaptureTarget,
  captured,
  captureTargets,
  firstTarget,
  keepDraft,
  keepFolder,
  keptDraft,
  lastFolder,
  sendsCapture,
  TO_MASTER,
} from '@/lib/capture';
import { PANEL_HIDE } from '@/lib/desktop-app';
import { CAPTURE } from '@/lib/glossary-capture';

/** The app hides the window and gives the keyboard back; in a browser nothing hears it. */
const hide = () => void window.dispatchEvent(new CustomEvent(PANEL_HIDE));

export function CapturePage() {
  useDocumentTitle(CAPTURE.title);
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => keptDraft(localStorage));
  const [chosen, setChosen] = useState<CaptureTarget | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<keyof typeof CAPTURE.sent | null>(null);
  const [busy, setBusy] = useState(false);
  const setting = useQuery(settingsQuery).data?.captureTarget;
  const master = useQuery({
    queryKey: ['capture', 'master'],
    queryFn: async () => (await masterState()).enabled,
    retry: false,
  });
  const folders = useQuery(recentFoldersQuery);
  const create = useCreateHosted();
  const targets = captureTargets(master.data === true, folders.data?.folders ?? []);
  const target =
    chosen && targets.includes(chosen)
      ? chosen
      : firstTarget(targets, setting, lastFolder(localStorage));

  // The app shows the window with the page as it was: the keyboard goes to the box each time.
  useEffect(() => {
    const focus = () => box.current?.focus();
    focus();
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An open list takes Escape for itself.
      if (event.key === 'Escape' && !event.defaultPrevented) hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const type = (next: string) => {
    setText(next);
    keepDraft(localStorage, next);
    setSent(null);
  };
  const what = captured(target, text);
  const send = async () => {
    if (!what || !target || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (what.to === 'master') await sendMaster(what.body);
      else await create.mutateAsync(what.body);
      keepFolder(localStorage, target);
      type('');
      setSent(what.to);
      hide();
    } catch (failed) {
      // The text stays, to be sent again.
      setError(failed);
    } finally {
      setBusy(false);
    }
  };
  const nameOf = (one: CaptureTarget) =>
    one === TO_MASTER
      ? CAPTURE.master
      : CAPTURE.session(folders.data?.folders.find((f) => f.path === one)?.name ?? one);
  const known = !master.isPending && !folders.isPending;

  return (
    <form
      data-capture=""
      className="mx-auto grid w-full max-w-2xl gap-3 p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <h1 className="sr-only">{CAPTURE.title}</h1>
      <Textarea
        ref={box}
        aria-label={CAPTURE.box}
        aria-describedby={`${id}-keys`}
        className="min-h-24"
        placeholder={CAPTURE.placeholder}
        value={text}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (!sendsCapture(e.nativeEvent)) return;
          e.preventDefault();
          void send();
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-to`}>{CAPTURE.to}</Label>
        <Select
          value={target ?? ''}
          disabled={targets.length === 0}
          onValueChange={(next) => setChosen(next as CaptureTarget)}
        >
          <SelectTrigger id={`${id}-to`} className="min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {targets.map((one) => (
              <SelectItem key={one} value={one}>
                {nameOf(one)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" disabled={!what || busy}>
          {CAPTURE.send}
        </Button>
      </div>
      {error ? <InlineError title={CAPTURE.failed} error={error} /> : null}
      <p id={`${id}-keys`} role="status" className="text-muted-foreground text-xs">
        {sent ? CAPTURE.sent[sent] : known && targets.length === 0 ? CAPTURE.nowhere : CAPTURE.keys}
      </p>
    </form>
  );
}
