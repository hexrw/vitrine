// The sidebar's variants to choose from (docs/design/sidebar-variants.md), shown in development only
// by `?sidebar=a`, `b` or `c` in the address. Read once by the root route and put on <html> as
// `data-sidebar-variant`; each variant's rules are a block of app.css under that attribute. No
// setting, nothing stored: without the flag the sidebar is as it is.

export type SidebarVariant = 'a' | 'b' | 'c';

const VARIANTS: readonly SidebarVariant[] = ['a', 'b', 'c'];

/** The variant an address's search asks for: only a, b or c; anything else is none. */
export function parseSidebarVariant(search: string): SidebarVariant | null {
  const raw = /(?:^|[?&])sidebar=([^&#]*)/.exec(search)?.[1];
  return VARIANTS.find((v) => v === raw) ?? null;
}
