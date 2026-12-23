// The body of the card for an MCP server's question (an elicitation, docs/chat.md): its message,
// then a field for each thing it asks, a box for a JSON answer when its form cannot be drawn, or
// the address it asks to have opened. Send (or Done), Decline and Cancel are the Agent SDK's
// accept, decline and cancel. Where the session daemon declines it by itself (an older one, or one
// out of the server's reach), the time left shows. In a phone's sheet its buttons stand in the
// footer, outside the form, which Send names.
import { NO_EXPIRY } from '@shared/elicitation';
import type { ChatAnswer, ChatElicitation, ChatRequest, ElicitField } from '@shared/types';
import { ExternalLink } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CardActions } from '@/features/conversation/card-frame';
import { elicitDraft, elicitForm, elicitJson, elicitSecondsLeft } from '@/lib/elicitation';
import { CARD } from '@/lib/glossary-chat';

const WORDS = CARD.elicit;
/** The entry of an optional choice that takes the choice back: no option is named so. */
const NONE = '\u0000none';

function TimeLeft({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  const left = elicitSecondsLeft({ until }, now);
  return (
    <p data-elicit-left={left} className="text-waiting-ink text-xs tabular-nums">
      {WORDS.left(left)}
    </p>
  );
}

function Field({
  field,
  typed,
  problem,
  onType,
}: {
  field: ElicitField;
  typed: string;
  problem: string | undefined;
  onType: (typed: string) => void;
}) {
  const id = useId();
  const hint = field.description ?? (field.format ? WORDS.format[field.format] : undefined);
  const about = {
    'aria-describedby': hint || problem ? `${id}-about` : undefined,
    'aria-invalid': problem ? true : undefined,
  };
  return (
    <div data-elicit-field={field.name} className="grid min-w-0 gap-1.5">
      <Label id={`${id}-label`} htmlFor={id} className="[overflow-wrap:anywhere]">
        {field.label}
        {!field.required && (
          <span className="font-normal text-muted-foreground text-xs">{WORDS.optional}</span>
        )}
      </Label>
      {field.type === 'boolean' ? (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1}
          id={id}
          aria-labelledby={`${id}-label`}
          value={typed}
          onValueChange={onType}
          className="flex justify-start"
        >
          {(['yes', 'no'] as const).map((value) => (
            <ToggleGroupItem
              key={value}
              value={value}
              className="bg-card px-2.5 pointer-coarse:min-h-11 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
            >
              {WORDS[value]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : field.type === 'choice' ? (
        <Select value={typed} onValueChange={(value) => onType(value === NONE ? '' : value)}>
          <SelectTrigger id={id} size="sm" className="w-full min-w-0 bg-card" {...about}>
            <SelectValue placeholder={WORDS.choose} />
          </SelectTrigger>
          <SelectContent>
            {!field.required && typed && <SelectItem value={NONE}>{WORDS.none}</SelectItem>}
            {field.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          id={id}
          value={typed}
          inputMode={field.type === 'number' ? (field.whole ? 'numeric' : 'decimal') : undefined}
          autoComplete="off"
          onChange={(event) => onType(event.target.value)}
          className="h-8 bg-card pointer-coarse:min-h-11"
          {...about}
        />
      )}
      {(hint || problem) && (
        <p id={`${id}-about`} className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {problem ? <span className="text-destructive">{problem}</span> : hint}
        </p>
      )}
    </div>
  );
}

/** A form the card cannot draw: the answer as JSON, beside the schema it must fit. */
function JsonField({
  schema,
  typed,
  onType,
}: {
  schema: string | null;
  typed: string;
  onType: (typed: string) => void;
}) {
  const id = useId();
  const wrong = typed.trim() !== '' && elicitJson(typed) === null;
  return (
    <div className="grid min-w-0 gap-1.5">
      <p className="text-muted-foreground text-xs">{WORDS.json}</p>
      {schema && (
        <figure className="grid min-w-0 gap-1">
          <figcaption className="text-muted-foreground text-xs">{WORDS.schema}</figcaption>
          <pre className="max-h-40 min-w-0 overflow-auto whitespace-pre-wrap rounded-lg bg-card px-2.5 py-2 font-mono text-[0.75rem] leading-[1.45] [overflow-wrap:anywhere]">
            {schema}
          </pre>
        </figure>
      )}
      <Label htmlFor={id}>{WORDS.jsonLabel}</Label>
      <Textarea
        id={id}
        rows={3}
        value={typed}
        placeholder="{ }"
        spellCheck={false}
        aria-invalid={wrong ? true : undefined}
        aria-describedby={wrong ? `${id}-wrong` : undefined}
        onChange={(event) => onType(event.target.value)}
        className="min-h-16 bg-card font-mono text-[0.75rem]"
      />
      {wrong && (
        <p id={`${id}-wrong`} className="text-destructive text-xs">
          {WORDS.jsonWrong}
        </p>
      )}
    </div>
  );
}

export function ElicitForm({
  asked,
  until,
  pending,
  onAnswer,
}: {
  asked: ChatElicitation;
  until: ChatRequest['until'];
  pending: boolean;
  onAnswer: (answer: ChatAnswer) => void;
}) {
  const [draft, setDraft] = useState(() => elicitDraft(asked.fields ?? []));
  const [json, setJson] = useState('');
  const url = asked.mode === 'url';
  const form = asked.fields ? elicitForm(asked.fields, draft) : null;
  const content = form ? form.content : elicitJson(json);
  const id = useId();
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (pending || content === null) return;
    onAnswer({ kind: 'elicit', action: 'accept', ...(url ? {} : { content }) });
  };
  return (
    <form id={id} noValidate onSubmit={send} className="grid min-w-0 gap-3">
      {asked.message && (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{asked.message}</p>
      )}
      {asked.fields?.map((field) => (
        <Field
          key={field.name}
          field={field}
          typed={draft[field.name] ?? ''}
          problem={form?.problems[field.name]}
          onType={(typed) => setDraft((all) => ({ ...all, [field.name]: typed }))}
        />
      ))}
      {!form && <JsonField schema={asked.schema} typed={json} onType={setJson} />}
      {url && !asked.url && <p className="text-muted-foreground text-xs">{WORDS.noAddress}</p>}
      {url && asked.url && (
        <div className="grid min-w-0 gap-1.5">
          <p className="text-muted-foreground text-xs">{WORDS.openFirst}</p>
          <a
            href={asked.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-w-0 items-start gap-1.5 text-primary underline underline-offset-4 [overflow-wrap:anywhere]"
          >
            <ExternalLink aria-hidden="true" className="mt-1 size-3.5 shrink-0" />
            <span className="min-w-0">{asked.url}</span>
          </a>
        </div>
      )}
      {until !== NO_EXPIRY && <TimeLeft until={until} />}
      <CardActions className="flex flex-wrap items-start gap-2">
        {(!url || asked.url) && (
          <Button type="submit" form={id} size="sm" disabled={pending || content === null}>
            {pending && <Spinner className="size-3" aria-hidden="true" />}
            {url ? WORDS.done : WORDS.send}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          title={WORDS.declineHint}
          disabled={pending}
          onClick={() => onAnswer({ kind: 'elicit', action: 'decline' })}
        >
          {WORDS.decline}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          title={WORDS.cancelHint}
          disabled={pending}
          onClick={() => onAnswer({ kind: 'elicit', action: 'cancel' })}
        >
          {WORDS.cancel}
        </Button>
      </CardActions>
    </form>
  );
}
