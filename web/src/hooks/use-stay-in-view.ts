import { type RefObject, useEffect } from 'react';

/** What a person does that ends it: from then on the scrolling is theirs. */
const THEIRS = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;

/**
 * Keeps the field a dialog opened on in view while the dialog settles: once its opening
 * animation has ended, and as its body or its form changes size (the actions at its foot come,
 * what it reads arrives), for as long as the field holds the focus and until the person scrolls,
 * presses or types. The focus alone scrolls to where the field stood before all that.
 */
export function useStayInView(on: boolean, id: string, form: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const content = form.current;
    const body = content?.closest<HTMLElement>('[data-dialog-body]');
    if (!on || !content || !body) return;
    let over = false;
    const show = () => {
      const field = document.getElementById(id);
      if (over || !field?.contains(document.activeElement)) return;
      field.scrollIntoView({ block: 'nearest' });
    };
    const sizes = new ResizeObserver(show);
    sizes.observe(body);
    sizes.observe(content);
    const opening = body.parentElement?.getAnimations() ?? [];
    void Promise.allSettled(opening.map((a) => a.finished)).then(show);
    const end = () => {
      over = true;
      sizes.disconnect();
      for (const kind of THEIRS) body.removeEventListener(kind, end);
    };
    for (const kind of THEIRS) body.addEventListener(kind, end, { passive: true });
    return end;
  }, [on, id, form]);
}
