// The linked computers' sessions for a list that holds this computer's too (docs/computers.md, "On
// the pages"): their rows, and the choices of a filter by computer. Both are empty while no
// computer is linked, so a list that draws what it is given looks as it did.
import type { ComputersResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { computersQuery } from '@/api/computers';
import {
  type ComputerFilter,
  type ComputerRow,
  computerFilters,
  computerRows,
} from '@/lib/computers';

export interface ComputerRows {
  rows: ComputerRow[];
  /** All, this computer, each linked one; empty while none is linked: show no filter then. */
  filters: { value: ComputerFilter; label: string }[];
  /** The whole answer, for each computer's state; undefined until it came. */
  list: ComputersResponse | undefined;
}

/**
 * `ready`: the list's own sessions stand. Until then nothing is asked, so the first load does not
 * wait for another computer. Afterwards the event stream says when to ask again.
 */
export function useComputerRows(ready: boolean): ComputerRows {
  const list = useQuery({ ...computersQuery, enabled: ready }).data;
  return useMemo(
    () => ({ rows: computerRows(list), filters: computerFilters(list), list }),
    [list],
  );
}
