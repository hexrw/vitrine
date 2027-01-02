// Words of one session or one file that another reads, or that the owner decides on: nothing is in
// them that no screen shows, so that what a person sees is what a session gets.

// Control characters but tab and new line, what breaks or turns a line, and all that no screen shows.
const HIDDEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028-\u202e]|\p{Default_Ignorable_Code_Point}/gu;

/** `text` without what no screen shows; its line breaks are \n. */
export const seenWords = (text: string): string => text.replace(/\r\n?/g, '\n').replace(HIDDEN, '');
