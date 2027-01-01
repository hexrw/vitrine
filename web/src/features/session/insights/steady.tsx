// A box that stands among lines somebody else draws: the diff viewer makes its whole table anew
// whenever the file changes. Each box is drawn once, in an element of its own, and that element
// goes from the old table to the new one. What is typed in it, the selection and the focus stay,
// and no key is lost in between: until its place is drawn it waits out of sight, and can be typed in.
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

interface Boxes {
  /** Where they wait. */
  park: RefObject<HTMLDivElement | null>;
  of: (name: string) => HTMLElement;
  /** Whether it stands for the first time. */
  first: (name: string) => boolean;
}

const BoxesContext = createContext<Boxes | null>(null);

function useBoxes(): Boxes {
  const boxes = useContext(BoxesContext);
  if (!boxes) throw new Error('steady boxes are drawn inside SteadyBoxes');
  return boxes;
}

/** Around what has such boxes and the places they stand in. */
export function SteadyBoxes({ children }: { children: ReactNode }) {
  const park = useRef<HTMLDivElement>(null);
  const [boxes] = useState((): Boxes => {
    const made = new Map<string, HTMLElement>();
    const stood = new Set<string>();
    return {
      park,
      of: (name) => {
        const box = made.get(name) ?? document.createElement('div');
        made.set(name, box);
        return box;
      },
      first: (name) => !stood.has(name) && stood.add(name).has(name),
    };
  });
  return (
    <BoxesContext value={boxes}>
      <div ref={park} className="sr-only" />
      {children}
    </BoxesContext>
  );
}

/** Moves it; an element that is moved loses the focus, which it gets back before the next key. */
function put(box: HTMLElement, place: HTMLElement): void {
  const active = document.activeElement;
  const had = active instanceof HTMLElement && box.contains(active) ? active : null;
  const field = had instanceof HTMLTextAreaElement || had instanceof HTMLInputElement ? had : null;
  const at = field && ([field.selectionStart, field.selectionEnd, field.scrollTop] as const);
  place.append(box);
  had?.focus({ preventScroll: true });
  if (field && at) {
    field.setSelectionRange(at[0], at[1]);
    field.scrollTop = at[2];
  }
}

/** The box of that name, and what is in it. */
export function Steady({ name, children }: { name: string; children: ReactNode }) {
  const { of, park } = useBoxes();
  const box = of(name);
  useLayoutEffect(() => {
    if (!box.isConnected) park.current?.append(box);
  }, [box, park]);
  return createPortal(children, box);
}

/** The place it stands in. `onFirst`: when it does for the first time. */
export function Stand({ name, onFirst }: { name: string; onFirst?: (box: HTMLElement) => void }) {
  const { of, park, first } = useBoxes();
  const place = useRef<HTMLDivElement>(null);
  const box = of(name);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it stands once, whoever is told
  useLayoutEffect(() => {
    const here = place.current;
    if (!here) return;
    put(box, here);
    if (first(name)) onFirst?.(box);
    return () => {
      // Unless another place has it by now.
      if (box.parentNode === here && park.current) put(box, park.current);
    };
  }, [box, name]);
  return <div ref={place} />;
}
