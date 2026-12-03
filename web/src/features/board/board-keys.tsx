// The board's keyboard (arrows, j and k, Enter, h, p, g t), loaded just after the board's first
// paint: board-page.tsx renders it lazily and reaches focusLater through a ref.
import { type RefObject, useEffect } from 'react';
import { type BoardKeysApi, type BoardKeysOptions, useBoardKeys } from './use-board-keys';

export default function BoardKeys({
  options,
  api,
}: {
  options: BoardKeysOptions;
  api: RefObject<BoardKeysApi | null>;
}) {
  const keys = useBoardKeys(options);
  useEffect(() => {
    api.current = keys;
  });
  return null;
}
