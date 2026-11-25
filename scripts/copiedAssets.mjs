// The package files the build copies beside the scripts, as they are: build.mjs copies them, and
// thirdPartyNotices.mjs gives each one's licence.
//
// pdf.js's worker and the files it loads while it reads a PDF go into assets/pdfjs-<version>/ (pdfAssetsFolder in
// src/app/documents/pdfJsEngine.ts), so a PDF opens without the network and an update never meets an older worker.
// The worker is the legacy build's, like the bundled library, and keeps a .js name, which every host serves as a
// script. The fonts are Symbol and Dingbats, the two pdf.js never takes from the system; the JBIG2 and JPEG 2000
// decoders are the JavaScript ones, since the Content Security Policy allows no WebAssembly.
// Adobe's CMaps, for Chinese, Japanese and Korean text in PDFs without embedded fonts, are left out for their size.

export const PDFJS_PACKAGE = 'pdfjs-dist';

export const PDFJS_FILES = Object.freeze([
    { from: 'legacy/build/pdf.worker.min.mjs', to: 'pdf.worker.min.js' },
    { from: 'standard_fonts/FoxitSymbol.pfb', to: 'standard_fonts/FoxitSymbol.pfb' },
    { from: 'standard_fonts/FoxitDingbats.pfb', to: 'standard_fonts/FoxitDingbats.pfb' },
    { from: 'wasm/jbig2_nowasm_fallback.js', to: 'wasm/jbig2_nowasm_fallback.js' },
    { from: 'wasm/openjpeg_nowasm_fallback.js', to: 'wasm/openjpeg_nowasm_fallback.js' },
]);

// What the build copies, as thirdPartyNotices.mjs takes it.
export const COPIED_FILES = Object.freeze(PDFJS_FILES.map(file => ({ packageName: PDFJS_PACKAGE, path: file.from })));
