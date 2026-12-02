import { createContext, useContext } from 'react';

export interface ExhibitContextValue {
  /** Section names already used in this session, offered when editing an item. */
  sections: readonly string[];
  /** Opens the lightbox on a screenshot. */
  openShot: (itemId: number) => void;
}

export const ExhibitContext = createContext<ExhibitContextValue>({
  sections: [],
  openShot: () => {},
});

export const useExhibitContext = () => useContext(ExhibitContext);
