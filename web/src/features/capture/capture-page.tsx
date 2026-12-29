// Quick capture, /capture (docs/desktop.md, "Quick capture"): one box and where it goes, for a small
// window the desktop app shows over any program. Nothing is sent as the page loads or from its
// address; a prompt goes by the calls the Master's page and New session use.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { recentFoldersQuery, useCreateHosted } from '@/api/hosted';
import { masterState, sendMaster } from '@/api/master';
import { settingsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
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
import { Keys, onMac } from '@/features/shortcuts/keys-view';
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
  const answer = useQuery(settingsQuery).data;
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
      : firstTarget(targets, answer, lastFolder(localStorage));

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
  const mac = onMac();
  const known = !master.isPending && !folders.isPending;

  const said = sent ? CAPTURE.sent[sent] : known && targets.length === 0 ? CAPTURE.nowhere : null;

  // The palette's sibling: the words on the window's own ground, a prompt's mark in the gutter, and
  // a foot that says where it goes and what the keys do. In a window larger than its own it stands
  // where the palette does, at the palette's width.
  return (
    <form
      id="main"
      data-capture=""
      className="mx-auto flex h-dvh w-full flex-col bg-popover text-popover-foreground text-sm min-[44rem]:mt-[18dvh] min-[44rem]:h-64 min-[44rem]:max-w-[40rem] min-[44rem]:rounded-lg min-[44rem]:border"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <h1 className="sr-only">{CAPTURE.title}</h1>
      <div className="flex min-h-0 flex-1 gap-1 px-2 pt-3 pb-2">
        <span
          aria-hidden="true"
          className="grid h-6 w-(--gutter-w) shrink-0 select-none place-items-center font-mono text-base text-muted-foreground"
        >
          ›
        </span>
        <Textarea
          ref={box}
          aria-label={CAPTURE.box}
          aria-describedby={`${id}-keys`}
          className="field-sizing-fixed h-full min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent p-0 text-base leading-6 shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
          placeholder={CAPTURE.placeholder}
          value={text}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (!sendsCapture(e.nativeEvent)) return;
            e.preventDefault();
            void send();
          }}
        />
      </div>
      {error ? (
        <div className="max-h-1/2 shrink-0 overflow-y-auto px-3 pb-2">
          <InlineError title={CAPTURE.failed} error={error} />
        </div>
      ) : null}
      <p id={`${id}-keys`} className="sr-only">
        {CAPTURE.keys}
      </p>
      <div
        data-capture-foot=""
        className="flex min-h-10 shrink-0 items-center gap-3 border-t py-1.5 pr-1.5 pl-3 text-muted-foreground text-xs"
      >
        {targets.length > 0 && (
          <div className="flex min-w-0 items-center gap-1">
            <Label htmlFor={`${id}-to`} className="shrink-0 font-normal text-xs">
              {CAPTURE.to}
            </Label>
            <Select value={target ?? ''} onValueChange={(next) => setChosen(next as CaptureTarget)}>
              <SelectTrigger
                id={`${id}-to`}
                size="sm"
                className="min-w-0 border-transparent bg-transparent px-1.5 text-foreground text-sm shadow-none hover:bg-fill data-[size=sm]:h-7 pointer-coarse:data-[size=sm]:h-11 dark:bg-transparent dark:hover:bg-fill"
              >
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
          </div>
        )}
        <p role="status" className="min-w-0 flex-1">
          {said}
        </p>
        <span className="flex shrink-0 items-center gap-1.5 max-[30rem]:hidden">
          <Keys keys={['Escape']} mac={mac} /> {CAPTURE.hides}
        </span>
        <Button
          type="submit"
          size="sm"
          className="h-7 shrink-0 pointer-coarse:h-11"
          disabled={!what || busy}
        >
          {CAPTURE.send}
          <Kbd aria-hidden="true" className="bg-black/20 text-current pointer-coarse:hidden">
            ↵
          </Kbd>
        </Button>
      </div>
    </form>
  );
}
