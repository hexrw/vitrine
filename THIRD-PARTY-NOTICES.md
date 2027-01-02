# Third-party notices

[LICENSE](LICENSE) covers Vitrine's own work. These parts of this repository come from others and stay under their own licences:

| Part | From | Licence |
|---|---|---|
| `web/src/components/ui/` | [shadcn/ui](https://github.com/shadcn-ui/ui) | MIT, below |
| `site/fonts/schibsted-grotesk-latin.woff2` | [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk), the docs site's typeface | SIL Open Font License 1.1, in [`site/fonts/OFL.txt`](site/fonts/OFL.txt) |
| `site/pictures/vitrine.webp` | [A photograph](https://commons.wikimedia.org/?curid=98640410) by Hendrik Jonker, Museum De Lakenhal, Leiden, 1939, cropped | Public domain |
| `web/patches/` (the lines of the packages they change) | [xterm.js](https://github.com/xtermjs/xterm.js), `@xterm/xterm` and `@xterm/addon-webgl` | MIT, below |

Packages that an install downloads (`package.json`, `web/package.json`, `desktop/package.json`, `desktop/src-tauri/Cargo.toml`) are not in this repository and come with their own licences. Four to know: the Claude Agent SDK is Anthropic's, under [its own terms](https://code.claude.com/docs/en/legal-and-compliance); elkjs, which lays out diagrams, is under the Eclipse Public License 2.0; [resvg](https://github.com/linebender/resvg), which draws a session's picture, is in `@resvg/resvg-wasm`, built by [resvg-js](https://github.com/yisibl/resvg-js), and is under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/), its sources at those two addresses; the typefaces IBM Plex Sans and IBM Plex Mono are under the SIL Open Font License 1.1. The icon sets a person can choose from, and their licences: [docs/icons.md](docs/icons.md#licences).

An archive of a release does hold such packages, inside the finished program and page: `PACKAGE-LICENCES.txt` in it names each with its licence, and Bun, which the program runs on. The Claude Agent SDK is not among them: the install downloads it from the public npm registry.

## shadcn/ui

```text
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## xterm.js

```text
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
