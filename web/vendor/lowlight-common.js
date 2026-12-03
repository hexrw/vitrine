// git-diff-view registers every highlight.js grammar (about 190); Vitrine's diff viewer needs
// the common ones (about 37: TypeScript, CSS, JSON, SQL, shell, Python, Go...). vite.config.ts
// points `lowlight` here, which keeps the viewer's chunk a third of the size.
export { createLowlight } from 'lowlight-core-internal';
export { grammars as all, grammars as common } from 'lowlight-common-internal';
