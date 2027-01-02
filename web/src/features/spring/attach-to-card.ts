// A file let go on a session's card: into the box when it is drawn here, else into the session's
// draft at the server, without opening it (docs/chat.md, "A file carried to another session"; the
// draft's side is lib/card-drop.ts). Undo takes it out again.

import { imagesRefusal } from '@shared/sdk-control';
import type { HostedSession } from '@shared/types';
import { toast } from 'sonner';
import { attachFile, dropAttachment } from '@/api/chat';
import { changeDraft } from '@/features/conversation/change-draft';
import { readKeptDraft } from '@/features/conversation/use-kept-draft';
import { toastUndo } from '@/features/todo/undo';
import { attachRefusal, isImageName, turned } from '@/lib/attachments';
import { withDropped, withoutDropped } from '@/lib/card-drop';
import type { DraftFile } from '@/lib/chat-draft';
import { pathWords, taken } from '@/lib/drops';
import { BOX } from '@/lib/glossary-chat';
import { hostedTitle } from '@/lib/hosted';
import { kindOffer } from '@/lib/session-kind';
import { boxOf, type Dropped, keepForBox } from './spring-store';

const A = BOX.attach;
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const forget = (id: string, files: readonly DraftFile[]) => {
  for (const file of files) void dropAttachment(id, file.name).catch(() => {});
};

/** Sends the files to the server, one at a time: those it keeps, and why others were refused. */
async function send(session: HostedSession, given: readonly File[]) {
  const kept: DraftFile[] = [];
  const refused: string[] = [];
  // Where images go to Claude as images, what one message takes counts those in the draft.
  const images = kindOffer(session).images
    ? ((await readKeptDraft(session.id))?.files ?? [])
        .filter((f) => isImageName(f.name))
        .map((f) => f.bytes)
    : null;
  for (const file of given) {
    let why = attachRefusal(file, images);
    if (!why) {
      try {
        const one = await attachFile(session.id, file, new AbortController().signal, () => {});
        // A photo the server turned into a JPEG has its size only now.
        why = images && turned(file, one) ? imagesRefusal([...images, one.bytes]) : null;
        if (why) forget(session.id, [one]);
        else {
          kept.push({ path: one.path, name: one.name, original: one.original, bytes: one.bytes });
          if (images && isImageName(one.name)) images.push(one.bytes);
        }
      } catch (error) {
        why = reasonOf(error);
      }
    }
    if (why) refused.push(`${file.name}: ${why}`);
  }
  return { kept, refused };
}

/** Attaches them to the session; `openChat` opens its chat where only its box can take them. */
export async function attachToCard(
  session: HostedSession,
  dropped: Dropped,
  openChat: () => void,
): Promise<void> {
  const { id } = session;
  const box = boxOf(id);
  if (box) {
    box.take(dropped);
    return;
  }
  const title = hostedTitle(session);
  const { paths } = taken(dropped.known, session.cwd);
  const words = paths.length > 0 ? pathWords(paths, session.cwd) : '';
  const saying = toast.loading(A.attachingTo(title));
  let kept: DraftFile[] = [];
  try {
    const sent = await send(
      session,
      dropped.given.filter((_, n) => !paths.some((f) => f.n === n)),
    );
    kept = sent.kept;
    if (kept.length === 0 && words === '') {
      toast.error(A.notAttachedTo(title), { description: sent.refused.join('\n') });
      return;
    }
    // Opened while they were sent: its box has them now, as if let go on it.
    const step = boxOf(id)
      ? 'asks'
      : await changeDraft(id, (held) => withDropped(held, kept, words));
    if (step === 'asks') {
      forget(id, kept);
      const drawn = boxOf(id);
      if (drawn) drawn.take(dropped);
      else {
        keepForBox(id, dropped);
        openChat();
      }
      return;
    }
    const names = kept.map((f) => f.name);
    const undo = async () => {
      const now = boxOf(id);
      if (now) return now.takeOut(names, words);
      const back = await changeDraft(id, (held) => withoutDropped(held, names, words));
      if (back === 'done') forget(id, kept);
      else if (back === 'asks') openChat();
      else toast(A.goneFrom(title));
    };
    toastUndo(
      A.attachedTo(title),
      () =>
        void undo().catch((error: unknown) =>
          toast.error(A.notUndone(title), { description: reasonOf(error) }),
        ),
      [words ? A.droppedPath(paths.length) : '', ...sent.refused].filter(Boolean).join('\n') ||
        undefined,
    );
  } catch (error) {
    forget(id, kept);
    toast.error(A.notAttachedTo(title), { description: reasonOf(error) });
  } finally {
    toast.dismiss(saying);
  }
}
