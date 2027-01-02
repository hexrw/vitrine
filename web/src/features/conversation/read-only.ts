// A conversation shown to be read, not gone on with (the master's earlier ones): inside it a card
// keeps its words and its state and offers nothing to press.
import { createContext, useContext } from 'react';

export const ReadOnly = createContext(false);

export const useReadOnly = (): boolean => useContext(ReadOnly);
