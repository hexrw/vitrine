// Changes the draft of a session whose message box is not drawn here (docs/chat.md, "The draft"): a
// file let go on its card (features/spring/attach-to-card.ts), a message from the map that did not
// arrive after its box had gone.
import type { KeptDraft } from '@shared/types';
import { boxOf } from '@/features/spring/spring-store';
import { readStored, writeStored } from '@/hooks/use-stored';
import { copyKept, draftInput, type HeldDraft, heldDraft } from '@/lib/card-drop';
import { DRAFTS_KEY, parseDrafts } from '@/lib/chat-draft';
import { BOX } from '@/lib/glossary-chat';
import { cardPage, readKeptDraft, saveKeptDraft } from './use-kept-draft';

const copies = () => parseDrafts(readStored(DRAFTS_KEY), Date.now());

/** `asks`: only its box can settle it. */
export async function changeDraft(
  id: string,
  to: (held: HeldDraft) => HeldDraft | null,
): Promise<'done' | 'nothing' | 'asks'> {
  const held = heldDraft(copies()[id] ?? null, await readKeptDraft(id), cardPage());
  if (!held) return 'asks';
  const next = to(held);
  if (!next) return 'nothing';
  const kept: KeptDraft | null | 'refused' = await saveKeptDraft(
    id,
    draftInput(next),
    false,
    cardPage(),
  );
  if (kept === 'refused') throw new Error(BOX.attach.refused);
  // A box drawn meanwhile hears of it as of another page's save, and keeps the copy itself.
  if (!boxOf(id)) {
    writeStored(DRAFTS_KEY, JSON.stringify(copyKept(copies(), id, kept, Date.now())));
  }
  return 'done';
}

/** A message that did not arrive, before whatever was written since; false when it could not be kept. */
export async function putTextBack(id: string, text: string): Promise<boolean> {
  try {
    const done = await changeDraft(id, (held) => {
      const whole = held.text.trim() ? `${text}\n${held.text}` : text;
      return { ...held, text: whole, caret: whole.length };
    });
    return done === 'done';
  } catch {
    return false;
  }
}
