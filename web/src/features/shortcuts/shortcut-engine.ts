// What the shortcut listener (registry.ts) needs to read keys: the key map and the sequence
// reader, loaded on their own just after the first paint.
export { bindingsFor } from '@/lib/keymap';
export { allowShortcut, EMPTY_SEQUENCE, feedKey, keyName } from '@/lib/keys';
