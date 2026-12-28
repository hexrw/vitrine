// The first screen of a device that reaches this Mac through remote access without being paired
// (docs/remote.md, "Pairing"): the app's shell with one form, the code the Mac shows and a name
// for the device. Nothing of the app's data loads before it: the gate answers an unpaired caller
// only the shell, "who am I" and this form's POST /api/remote/pair. Its own chunk (main.tsx).
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Wordmark } from '@/components/brand';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { REMOTE } from '@/lib/glossary-remote';
import { typedCode } from '@/lib/remote';

/** Over HTTPS, when "who am I" got no answer (main.tsx): the app is not drawn, only this. */
export function NoAnswerScreen() {
  return (
    <main className="flex min-h-dvh items-start justify-center px-4 py-12">
      <Card className="w-full max-w-sm" data-no-answer-screen>
        <CardHeader className="justify-items-center text-center">
          <Wordmark />
          <CardTitle className="mt-4 text-lg">{REMOTE.noAnswerTitle}</CardTitle>
          <CardDescription>{REMOTE.pairOffline}</CardDescription>
        </CardHeader>
        <CardContent className="grid">
          <Button onClick={() => window.location.reload()}>{REMOTE.tryAgain}</Button>
        </CardContent>
      </Card>
    </main>
  );
}

export function PairingScreen() {
  const codeId = useId();
  // The one thing to do here: the code's field has the focus as the screen opens.
  const codeField = useRef<HTMLInputElement>(null);
  useEffect(() => codeField.current?.focus(), []);
  const nameId = useId();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const pair = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch('/api/remote/pair', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ code, name: name.trim() }),
      });
      if (res.ok) {
        // Paired: the cookie is set; the app loads as this device.
        window.location.replace('/');
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      setProblem(body?.error ?? REMOTE.pairFailed);
    } catch {
      setProblem(REMOTE.pairOffline);
    }
    setBusy(false);
  };

  return (
    <main className="flex min-h-dvh items-start justify-center px-4 py-12">
      <Card className="w-full max-w-sm" data-pairing-screen>
        <CardHeader className="justify-items-center text-center">
          <Wordmark />
          <CardTitle className="mt-4 text-lg">{REMOTE.pairTitle}</CardTitle>
          <CardDescription>{REMOTE.pairHow}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={pair}>
            <div className="grid gap-2">
              <Label htmlFor={codeId}>{REMOTE.codeLabel}</Label>
              <Input
                id={codeId}
                ref={codeField}
                value={code}
                onChange={(e) => setCode(typedCode(e.target.value))}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                placeholder="____-____"
                className="h-11 text-center font-mono text-lg tracking-widest"
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={nameId}>{REMOTE.nameLabel}</Label>
              <Input
                id={nameId}
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 80))}
                placeholder={REMOTE.namePlaceholder}
                autoComplete="off"
                className="h-11"
              />
            </div>
            {problem && (
              <p role="alert" className="text-destructive text-sm">
                {problem}
              </p>
            )}
            <Button
              type="submit"
              className="h-11"
              disabled={busy || code.replace('-', '').length !== 8}
            >
              {busy ? REMOTE.pairing : REMOTE.pairButton}
            </Button>
            <p className="text-center text-muted-foreground text-sm">{REMOTE.pairNote}</p>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
