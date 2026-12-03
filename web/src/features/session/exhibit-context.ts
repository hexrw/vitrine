import { createContext, useContext } from 'react';

export interface ExhibitContextValue {
  /** Section names already used in this session, offered when editing an item. */
  sections: readonly string[];
  /** Opens the lightbox on a screenshot. */
  openShot: (itemId: number) => void;
  /** Opens any item where it can be looked at: a screenshot in the lightbox, the rest in the viewer. */
  openItem: (itemId: number) => void;
}

export const ExhibitContext = createContext<ExhibitContextValue>({
  sections: [],
  openShot: () => {},
  openItem: () => {},
});

export const useExhibitContext = () => useContext(ExhibitContext);
