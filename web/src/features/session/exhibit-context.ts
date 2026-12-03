import { createContext, useContext } from 'react';

/** Reordering, moving and the cover: only a session's own page offers them. */
export interface OrderTools {
  /** Whether the item can move one place earlier (-1) or later (1) among those shown with it. */
  canStep: (itemId: number, by: 1 | -1) => boolean;
  step: (itemId: number, by: 1 | -1) => void;
  /** Moves the item to another section; null for none. */
  moveTo: (itemId: number, section: string | null) => void;
  /** The item chosen as the session's picture on the board, or null for automatic. */
  coverId: number | null;
  setCover: (itemId: number | null) => void;
}

export interface ExhibitContextValue {
  /** Section names already used in this session, offered when editing an item. */
  sections: readonly string[];
  /** Opens the lightbox on a screenshot. */
  openShot: (itemId: number) => void;
  /** Opens any item where it can be looked at: a screenshot in the lightbox, the rest in the viewer. */
  openItem: (itemId: number) => void;
  order?: OrderTools | null;
}

export const ExhibitContext = createContext<ExhibitContextValue>({
  sections: [],
  openShot: () => {},
  openItem: () => {},
});

export const useExhibitContext = () => useContext(ExhibitContext);
