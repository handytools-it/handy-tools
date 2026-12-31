# Where the parts come from

Everything here is our own work under AGPL-3.0-or-later, except the parts listed below. The code was written with the help of AI tools (Claude, Gemini), under the direction of the author, from the public descriptions of the file formats. No code was copied from other projects beyond this list.

## Parts by other authors

| Part | Version | Licence | Used in |
|---|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js), with core-js inside | 6.5.438 (core-js 3.51.0) | Apache-2.0 (core-js: MIT) | Handy PDF, Handy Slim |
| OpenJPEG and JBIG2 (PDFium) picture decoders, WebAssembly files from PDF.js | from PDF.js 6.5.438 | BSD-2-Clause; BSD-3-Clause and Apache-2.0 | Handy PDF, Handy Slim |
| [pdf-lib](https://github.com/Hopding/pdf-lib), with pako, UPNG, standard-fonts, tslib and stream readers from PDF.js inside | 1.17.1 | MIT (pako also zlib; tslib and the stream readers Apache-2.0) | Handy PDF, Handy Slim, Handy Fill, Handy Meta |
| Carlito, as "Handy Doc Humanist" | 1.103 | SIL OFL 1.1 | Handy Fill |
| Liberation Sans, Serif and Mono, as "Handy Doc Sans, Serif, Mono" | 2.1.5 | SIL OFL 1.1 | Handy Fill |

What was changed in them, their notices and the full licence texts are in `tools/pdf/vendor`, `tools/fill/fonts` and the `NOTICES.txt` files, and also inside each built HTML file. Handy Wheel, Handy Shrink, Handy Tag, Handy Deck and the rooms contain no code by other authors.

## Standards the code follows

QR codes: ISO/IEC 18004. ZIP: APPNOTE.TXT by PKWARE. Word and Excel files: ECMA-376. Pictures: JPEG (ITU-T T.81, JFIF), PNG, WebP, HEIC and AVIF (ISO 14496-12), TIFF 6.0. Metadata: Exif, XMP, IPTC. Fonts: OpenType.

## Pictures, texts and names

Icons, card drawings and texts were made for this project. Facts in the warm-up questions of Handy Deck are told in our own words. Test files are made up.

Word and Excel are products of Microsoft. QR Code is a registered trademark of DENSO WAVE INCORPORATED. Planning Poker is a trademark of Mountain Goat Software, LLC. These names only say what a tool works with or is similar to.
