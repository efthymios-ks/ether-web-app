# Media and QR

The media layer (`src/media`) reads metadata, makes thumbnails, sorts files into categories, builds ZIP files and cleans file names.  
The QR layer (`src/qr`) draws the pairing code and reads it back from the camera.  
Neither layer changes the bytes that are sent (MD-01): metadata is read from the file, and thumbnails are drawn from a decoded copy.

The client receives the media layer as a `MediaToolkit` (`src/media/metadataTypes.ts`),  
so it runs under Node in tests with a fake toolkit.  
In the browser, `createBrowserMediaToolkit(logger)` wires the real readers and the canvas code.

## Metadata summary

Each file's `offer` carries a `FileMetadata` summary, so the receiver can show it without parsing the file (§8).  
Fields without a value are left out, never stored as `null` (MD-02).

| Field | Images | Videos | Audio |
| --- | --- | --- | --- |
| `takenAt`, `takenAtSource` | EXIF `DateTimeOriginal` + `OffsetTimeOriginal` | QuickTime `creationdate`, then `mvhd` creation time | File date only |
| `latitude`, `longitude`, `altitude` | EXIF GPS (altitude below sea level is negative) | `com.apple.quicktime.location.ISO6709`, or `©xyz` in `udta` | — |
| `make`, `model` | EXIF `Make`, `Model` | `com.apple.quicktime.make` / `model`, or `©mak` / `©mod` | — |
| `lens` | EXIF `LensModel`, XMP `aux:Lens` | — | — |
| `width`, `height` | EXIF `ExifImageWidth` / `Height`, TIFF size, PNG `IHDR`, WebP `VP8X` | `tkhd` of the first track with a picture | — |
| `orientation` | EXIF orientation 1–8 | — | — |
| `rotation` | — | Clockwise degrees from the `tkhd` matrix (0, 90, 180, 270) | — |
| `durationSeconds` | — | `mvhd` duration ÷ timescale | `<audio>` `duration`, where the browser plays the format |
| `tags` | IPTC `Keywords`, XMP `dc:subject`, Windows `XPKeywords` | — | — |
| `title` | XMP `dc:title`, IPTC `ObjectName`, Windows `XPTitle` | — | — |
| `description` | XMP `dc:description`, IPTC `Caption`, EXIF `ImageDescription`, Windows `XPComment` / `XPSubject` | — | — |
| `rating` | XMP `xmp:Rating`, Windows `Rating` (1–5) | — | — |
| `originalName`, `relativePath` | `File.name`, `File.webkitRelativePath` | Same | Same |

Dates are ISO 8601.  
They carry the offset when the file has one (`2026-11-23T14:05:42+01:00`),  
and stay as wall-clock time without an offset when it doesn't (`2026-11-23T14:05:42`).  
`mvhd` times are UTC by definition (`…Z`).  
QuickTime's `+0100` becomes `+01:00`.  
Placeholders such as `0000:00:00 00:00:00` and impossible dates are dropped.

Values are kept small, because a manifest may not exceed 64 KiB (SP-05):  
coordinates are rounded to 6 decimals (about 0.1 m), altitude to 0.1 m and durations to 1 ms,  
at most 30 tags of 64 characters, titles up to 200 characters and descriptions up to 1,000.  
GPS `0, 0` counts as "no fix" and is left out.

### Date taken

`takenAt` comes from the first source that has a valid date (MD-05):

1. EXIF `DateTimeOriginal` (then `CreateDate`, then XMP `photoshop:DateCreated` and `xmp:CreateDate`): `takenAtSource: 'exif'`
2. QuickTime `com.apple.quicktime.creationdate`: `'quicktime'`
3. `mvhd` creation time: `'mvhd'`
4. `File.lastModified`, written in this device's time zone: `'file'`, shown as "file date"

Never trust the file name or `lastModified` as the date a photo was taken; they are only the last resort.

### Time limit

`extractMetadataAsync(file)` resolves within 2 seconds (MD-06).  
On timeout or failure it resolves `undefined` and logs a `warn` in category `xfer`; it never rejects,  
so the file is sent without a summary.  
Each file category has at most one reader (`METADATA_READERS`): images, videos and audio.  
Documents, archives and other files get the file-level fields only.

### Images

[exifr](https://github.com/MikeKovarik/exifr) reads EXIF, GPS, XMP, IPTC and the PNG header from JPEG, HEIC, AVIF, TIFF and PNG.  
It reads a `File` in 64 KiB slices and stops once it has the segments it needs,  
so a 2 MB photo costs at most 128 KiB of reading (MD-03).  
Values are read raw (no translated enums and no `Date` objects), so dates keep their wall-clock time and offset.  
The library is loaded with a dynamic `import()`, which keeps it out of the start-up bundle.  
It sits behind `ImageMetadataParser` (`media/imageMetadata.ts`), on exifr in `media/exifrMetadataParser.ts`,
which also turns exifr's sections into the summary.

exifr has no WebP reader.  
For WebP, the RIFF chunk headers are walked with `File.slice()`:  
the `EXIF` chunk goes to exifr as raw TIFF data, the `XMP ` chunk as an XMP sidecar,  
and `VP8X` gives the canvas size.

### Videos

MP4 and MOV metadata lives in the `moov` box, which may sit after the media data at the end of the file (MD-04).  
`findMovieBoxAsync` walks only the 16-byte top-level box headers with `File.slice()`:  
it follows 64-bit sizes (size field `1`), treats size `0` as "to the end of the file" and skips `mdat` without reading it.  
A file whose first header is not four printable characters is not ISO media and gets no video metadata.

The `moov` payload is then read in one slice, up to 16 MiB, and parsed in memory:

- `mvhd`: creation time (seconds since 1904-01-01 UTC; `0` means unset) and duration, version 0 and 1;
- `tkhd`: width and height (16.16 fixed point) and the rotation, `atan2(b, a)` of the display matrix;
- `meta` with `keys` and `ilst`: Apple's `com.apple.quicktime.*` values,  
  with or without the version field that ISO `meta` boxes carry;
- `udta`: the QuickTime text atoms `©xyz`, `©mak` and `©mod` that Android and older cameras write.

A `moov` with `mvex` belongs to a fragmented MP4 and yields file-level fields only.

ISO 6709 locations are read in all three forms:

| Form | Example |
| --- | --- |
| Degrees | `+37.3317-122.0302+012.345/` |
| Degrees and minutes | `+4851.5040+00217.6700/` |
| Degrees, minutes and seconds | `+485130.24+0021740.20CRSWGS_84/` |

### Audio

Audio files carry no date taken, place or camera that Ether reads, so their summary adds only the length (MD-09).  
`readAudioMetadataAsync` reads it the way a player does:  
an `<audio preload="metadata">` loads the header from an object URL, and `duration` is kept to the millisecond.  
So the length is known wherever the sender's browser plays the format, and left out elsewhere.  
A header without a length (`Infinity`, common in recordings made in a browser) leaves it out too.  
The reader gives up after 1 second, well inside the 2-second limit,  
so a slow file still goes with its file date; the element and the object URL are released either way.

## Thumbnails

`createThumbnailAsync(file, metadata)` returns a JPEG of at most 256 px on the longest side and at most 24 KiB (TH-01).  
It starts at quality 0.7 and steps down by 0.1 to 0.2 until the JPEG fits.  
It never enlarges, it draws on white so transparent images don't turn black,  
and it resolves `undefined` when the browser can't decode the file; the UI then shows its category's icon.

The first source that decodes wins:

1. **Photos, embedded preview:** the JPEG preview in EXIF (`exifr.thumbnail`).  
   Its pixels are stored unrotated, so the EXIF orientation from the metadata is applied with a canvas transform.  
   It is skipped when the metadata is missing, because the orientation is then unknown.
2. **Photos, full decode:** `createImageBitmap(file)`.  
   The browser applies the EXIF orientation itself.  
   When the metadata gives the size, the decoder is asked for the longest displayed side only (`resizeWidth: 256` or `resizeHeight: 256`),  
   so a stale stored size can't distort the aspect ratio.
3. **Videos:** a `<video>` loads the file from an object URL, seeks to 1 s (the middle of clips shorter than 2 s),  
   and that frame is drawn.  
   The object URL is revoked afterwards, and every wait gives up after 5 seconds.

Drawing uses `OffscreenCanvas` where it exists and a `<canvas>` elsewhere.  
The decisions (order, layout, orientation transforms, quality steps) live in `thumbnail.ts` and run under Node in tests;  
the browser calls live in `canvasImaging.ts`.

## Previews

`canPreview(mime, name)` answers whether the browser can show an image, or play a video or audio type, itself (RX-06, SP-06).  
Only what the browser decodes counts: Ether ships no audio or video codec, so nothing patent-encumbered, and no ffmpeg build.  
JPEG, PNG (animated too), GIF, WebP, BMP, icons (`.ico`) and SVG are always previewed.  
An SVG shows only through an `<img>` of a `blob:` URL typed `image/svg+xml`, never inline,
so its scripts don't run and it loads nothing from outside the file; it sits on white, as most drawings expect.  
Engine-specific types are probed once at start-up by `probePreviewSupportAsync()`:  
videos (MP4, QuickTime, WebM, Matroska, Ogg, 3GPP and 3GPP2, MPEG and MPEG transport streams)
and audio (MP3, M4A and AAC, WAV, FLAC, Ogg and Opus, WebM, Matroska audio, AIFF, CAF, AC-3 and AMR)
with an element's `canPlayType`,  
and images (AVIF, HEIC and HEIF, JPEG XL, TIFF and JPEG 2000) with a `<picture>`
whose `<source type>` the engine skips when it can't decode that type.  
So HEIC previews appear on Safari and fall back to an icon on Chrome and Firefox, and FLAC plays only where the engine has the codec,  
without sniffing the browser name.  
Aliases such as `audio/x-m4a`, `audio/mp3`, `audio/x-wav`, `image/vnd.microsoft.icon` and `video/matroska`
count as their standard names.  
Matroska (`.mkv`, `.mka`) is the format WebM is cut from, and engines answer `canPlayType` for WebM only:
where WebM plays, a Matroska file goes to the player typed as WebM (`previewTypeOf`),
and one with other codecs fails there and gives way to its icon.  
QuickTime (`.mov`, `.qt`) stands to MP4 the same way: Chrome and Edge play the `.mov` files phones and cameras write
(H.264, or HEVC where the device decodes it) yet answer `canPlayType('video/quicktime')` with nothing,
so where QuickTime isn't claimed and MP4 plays, a `.mov` goes to the player typed as MP4.  
ProRes and other codecs fail there and give way to the icon; Safari claims QuickTime and keeps the file's own type.  
Windows Media, Flash video and AVI have no player in any browser and keep their icon.

`previewTypeOf(mime, name)` gives the type an `<img>`, `<video>` or `<audio>` is handed:
the file's own when the browser decodes it, the stand-in type for Matroska and QuickTime, and `undefined` otherwise.  
A file whose picker reported no type is re-typed for its preview, so an SVG without a type still draws.

`mediaTypeOf(mime, name)` is the type a file is judged by: its MIME type,  
or, when the picker reports none (common for HEIC on Windows) or `application/octet-stream`, the type its extension stands for.  
`mediaKindOf(mime, name)` sorts files into `image`, `video` and `other` by that type; the client stores it as the record's `kind`.

## File categories and icons

`fileCategoryOf(mime, name)` (`media/fileCategory.ts`) gives every file one category,  
which decides its icon, its preview and the Type filter (MD-10):

| Category | What | Preview |
| --- | --- | --- |
| `image` | Photos and pictures, as `mediaKindOf` says | Thumbnail; full size in the viewer where the browser decodes it |
| `video` | Videos, as `mediaKindOf` says | Poster thumbnail; plays in Details and the viewer where the browser plays it |
| `audio` | `audio/*`, or `.mp3`, `.m4a`, `.aac`, `.wav`, `.flac`, `.ogg`, `.opus`, `.weba`, `.aiff`, `.wma`… | Fixed icon; plays in Details and the viewer where the browser plays it |
| `document` | PDF, Word, Excel, PowerPoint, OpenDocument, iWork, e-books, RTF, `text/*` (plain text, Markdown, CSV, HTML), JSON, XML, and every file the viewer opens as text (YAML, logs, subtitles, source code…) | One fixed icon for every kind; text, Markdown, web pages, PDFs, TIFFs, Word documents and Excel workbooks open in the viewer |
| `archive` | ZIP, gzip, tar, bzip2, xz, Zstandard, 7-Zip, RAR, CAB, disk images | Fixed icon |
| `other` | Everything else | Fixed icon |

Photos and videos are what `mediaKindOf` says, so a file's category always agrees with its stored kind.  
For the rest, the MIME type decides when it names a category, including the names Windows and older tools use  
(`application/x-zip-compressed`, `application/vnd.ms-excel` for CSV), and the extension decides when it doesn't.  
The UI reads it through `categoryOf(record)` in `app/fileIcon.ts`, which lets the record's stored kind settle photo or video.

`app/fileIcon.ts` turns a category into its icon: `<span class="file-icon" data-category="audio">` around the SVG from `app/icons.ts`,  
coloured by the theme's file-type tokens (`--ft-image`, `--ft-video`, `--ft-audio`, `--ft-word` for documents, `--ft-archive`, `--ft-unknown`),  
which are defined for both themes.  
Tiles, list rows, Details and the viewer all use it, so a file looks the same everywhere.  
A thumbnail is drawn over the icon once it arrives; one this browser can't draw (its `<img>` fails) gives the icon back,  
and a player that fails (`error` on the `<audio>` or `<video>`) gives way to the icon with "This browser can’t play this format."  
Nothing is ever shown broken.

Audio and video play from an object URL of the stored file, which the Content Security Policy allows (`media-src 'self' blob:`).

## Documents

A file that is no photo, video or song the browser shows opens in the viewer through a document renderer
(`app/documents`), with no toolbar, zoom, search or page tools: it just opens.  
`documentKindOf(mime, name)` (`media/documentKind.ts`) gives its kind, by its MIME type, else by its extension:

| Kind | Files | Renderer |
| --- | --- | --- |
| `text` | `text/*` (but Markdown and HTML), JSON and `+json`, XML and `+xml` (SVG excepted), YAML, TOML, scripts, SQL, subtitles (`.srt`, `.vtt`, `.ass`), calendars and contacts, keys and certificates, source code of every common language, `.log`, `.ini`, `.env`, `.gitignore`… | `textDocument.ts` |
| `markdown` | `text/markdown`, `text/x-markdown`, `.md`, `.markdown` | `markupDocument.ts`, with marked: Preview, and Raw as text |
| `html` | `text/html`, `.html`, `.htm` | `markupDocument.ts`: Preview, and Raw as text |
| `pdf` | `application/pdf`, `.pdf` | `pdfDocument.ts`, with pdf.js |
| `tiff` | `image/tiff`, `.tif`, `.tiff`, where the browser can't show TIFF itself | `tiffDocument.ts`, with UTIF.js |
| `word` | Word documents and templates, macro-enabled ones too: `.docx`, `.docm`, `.dotx`, `.dotm`, `.doc` and their MIME types | `wordDocument.ts`, with mammoth and Ether's own `.doc` reader |
| `workbook` | Excel workbooks and templates: `.xlsx`, `.xlsm`, `.xlsb`, `.xltx`, `.xltm`, `.xls` and their MIME types | `workbookDocument.ts`, with SheetJS |

Windows gives CSV files the type `application/vnd.ms-excel` too, so that type is left to the extension:
`.xls` opens as a workbook and `.csv` as text.  
`text/plain` says no more than that a file is text, so under it a Markdown or HTML name decides:
`README.md` sent as `text/plain` still opens as Markdown.  
XHTML (`.xhtml`, `application/xhtml+xml`) opens as text.  
A `.dot` file is far more often a Graphviz graph than a Word template, so it has no kind of its own.  
A document or a file of no known kind (`other`) that has no kind opens as text when its first 8 KiB read as text
(`looksLikeText` in `media/textSniff.ts`): UTF-16 behind a byte order mark, or bytes that are all valid UTF-8,
with no NUL byte among them.  
Photos, videos, songs and archives are never sniffed.

### Text

`textDocument.ts` reads at most the first 2 MiB and says "Showing the first 2.1 MB of 14.3 MB." when the file is longer.  
`decodeTextBytes` (`media/textEncoding.ts`, after Nib Studio's) reads the bytes:

1. UTF-8 or UTF-16 (little or big endian) behind its byte order mark, which is dropped;
2. UTF-8 when every byte reads as UTF-8 (a character cut by the 2 MiB limit is left out);
3. otherwise Windows-1253 (Greek) or Windows-1252 (Western), whichever its words read better in:
   words in one script and in a usual letter case count for a code page,
   mixed scripts, odd cases, Greek final sigma inside a word and runs of accented Latin letters against it.
   A tie goes to Greek on a browser set to Greek, and to Western otherwise.
   So old Greek subtitles and Western text saved by older Windows programs read right.

A file whose name or type says text but that holds NUL bytes (outside UTF-16) is binary:
it says "This file doesn’t read as text."  
Line breaks become `\n`, and the text goes in through `textContent` only, so HTML and scripts show as their source.  
It is laid out in blocks of whole lines of about 32,000 characters with `content-visibility: auto`,
so the browser lays out only the blocks on screen.  
The Raw view of a Markdown or HTML file is this view (below).

### Markdown and HTML

A Markdown or HTML file opens on **Preview**,
under a **Raw | Preview** switch at the top of the stage (`markupDocument.ts`):
two buttons with `aria-pressed` in a group named "Show as".  
**Raw** is the text view above: the same first 2 MiB, decoded the same way, with the same line under it.  
**Preview** shows that text formatted, on the Word view's white page (below),
so Markdown, web pages and Word documents read alike.  
The switch holds for the open file only: the next file, or this one opened again, starts on Preview.  
Raw is laid out the first time it shows, and the switch keeps the focus while the view under it changes.

**Markdown:** marked (MIT) loads the first time a Markdown file's preview shows, in a chunk of its own,
behind `MarkdownConverter` (`markdownConverter.ts`, on marked in `markedMarkdownConverter.ts`).  
It reads GitHub-flavoured Markdown: headings, emphasis, strikethrough, lists, task lists,
tables with their column alignment, code blocks, links, and web addresses as links.  
A task's box shows as a disabled checkbox, made after the sanitiser, which drops every form control of the file.  
Headings get GitHub's ids (`headingSlug`: lower case, without punctuation or symbols, spaces as hyphens,
and `-1`, `-2`… after a repeat), so the links of a table of contents scroll to their headings, Greek ones too.  
HTML written in the Markdown passes through marked as it is, and then through the sanitiser with the rest.

**HTML:** a page's own styles, scripts and remote files could not apply anyway,
as the app's Content Security Policy holds for everything the app shows, a `srcdoc` frame included:
`style-src 'self'`, `script-src 'self'`, `img-src 'self' blob: data:`.  
So Preview shows the page's content in the viewer's own styling: its headings, paragraphs, lists, tables, links,
and the pictures it holds as `data:` URLs.  
Its scripts, styles, forms, frames, objects and anything remote are left out,
and a picture that would load from elsewhere shows a **Picture** placeholder.  
A page whose content is all scripts and styles, such as a web app's `index.html`,
says "There’s nothing to preview. Tap Raw to see the file as it is."

Both go through `sanitizeDocumentHtml` and DOMPurify, as a DOCX does (below),
so nothing of the file runs or loads by itself, and:

- a web or mail link (`http:`, `https:`, `mailto:`) opens in a new tab with `rel="noopener noreferrer"`;
- a link to a place in the file (`#…`) scrolls the preview there, without touching the app's address;
- any other link (a relative path, `javascript:`, `file:`…) is plain text.

### PDF

pdf.js (`pdfjs-dist`, the legacy build, which runs on Safari 17) loads the first time a PDF opens, in a chunk of its own,
and its worker comes from Ether's own origin (`assets/pdfjs-<version>/pdf.worker.min.js`).  
The PDF view knows it only as `PdfEngine` (`pdfEngine.ts`); `pdfJsEngine.ts` is the engine on pdf.js.  
Every document gets its own worker, which ends when the viewer moves on or closes.  
Received files are untrusted, so pdf.js only parses and draws:

- no script of a PDF runs: pdf.js 6 runs PDF scripts only through its viewer's scripting sandbox, which is not shipped,
  and it compiles nothing with `eval` (its old `isEvalSupported` option is gone; the page's policy has no `unsafe-eval` anyway);
- no remote fetches: the file is handed over as bytes, and pdf.js fetches only its own files from the site;
  the annotation and link layers are not drawn as page elements, so a link in a PDF opens nothing;
- no WebAssembly (`useWasm: false`): JBIG2 and JPEG 2000 pictures, common in scans,
  decode with pdf.js's JavaScript decoders, and colour profiles give way to the device colour spaces;
- no XFA forms (`enableXfa: false`);
- the standard fonts shipped are Symbol and ZapfDingbats (Foxit's), the two pdf.js never takes from the system;
  other missing fonts use the system's.
  Adobe's CMaps are not shipped, so Chinese, Japanese or Korean text in a PDF without embedded fonts may not show.

Pages lie one under the other at the stage's width, up to 900 px, each on white in both themes.  
An `IntersectionObserver` draws a page on its canvas once it comes within a screen's height of view, one page at a time,
and empties the canvas once it leaves, so a long document costs no more memory than a short one.  
A canvas is drawn at up to 3 device pixels per CSS pixel and at most 8 megapixels;
a change of width of more than a tenth draws the pages in view again.  
A page that can't be drawn says "This page could not be drawn.", and the others still show.  
The whole file goes to pdf.js in memory, so a PDF over 50 MiB says "Too large to preview here." instead.  
A damaged file or one that isn't a PDF says "This PDF can’t be shown. The file is damaged, or it isn’t a PDF."

### Word

`wordDocument.ts` reads the file's first bytes, not its name (`sniffWordContainer` in `media/office/wordContainer.ts`),
so a DOCX named `.doc` shows as a DOCX, and a `.doc` that holds something else still shows what it can:

| The bytes hold | Shown |
| --- | --- |
| A ZIP package (DOCX, DOCM, DOTX, DOTM) | mammoth's HTML, sanitised (below) |
| An OLE compound file with a `WordDocument` stream | Ether's own reader (below) |
| An OLE compound file with an `EncryptedPackage` stream | A locked DOCX: its password, then mammoth |
| RTF | Its text, as paragraphs, with "This document is in Rich Text Format, so its text shows without its formatting." |
| A web page | Its text, tables and lists, through the same sanitiser as a DOCX |
| Plain text | Its lines, as paragraphs |
| Word 2003 XML, a Word 1.0 or 2.0 file, nothing, or other bytes | A sentence that says so |

The document shows as one page-like column on white paper in both themes, at most a Letter page (816 px) wide,
in a Calibri-like face, scrolling inside the stage.  
Its headings, title and subtitle, bold, italics, underline, lists, tables, links, footnotes and pictures show;
its own fonts, colours, spacing and page layout don't.  
Macros never run: a `.docm` or `.dotm` shows like a `.docx`.  
A document with no text says "This document is empty." under the page.

**DOCX:** mammoth (BSD-2-Clause) loads the first time a DOCX opens, in a chunk of its own,
behind `DocxConverter` (`docxConverter.ts`, on mammoth in `mammothDocxConverter.ts`).  
It turns the document into plain semantic HTML: Word's Title, Subtitle, Quote, Caption and heading styles map to elements
the page styles, and pictures stored in the file come as `data:` URLs.  
Mammoth reads nothing outside the package (`externalFileAccess: false`).  
DOMPurify (taken under Apache-2.0), behind `HtmlSanitizer` (`htmlSanitizer.ts`, on DOMPurify in
`domPurifySanitizer.ts`), then keeps only text, tables, lists, links and pictures,
and returns elements, never markup that is parsed again;
the same allowlist runs once more over what it returns, before the elements join the page.  
Before any of it parses the HTML, `removeInlineStyles` (`inlineStyles.ts`) takes out its style attributes and `<style>` elements,
since the page's Content Security Policy reports each inline style a parser makes, even in a document of no window's;
it reads the markup as the HTML tokenizer does, so text, comments and attribute values stay as written.  
So:

- dropped with what they hold: scripts, styles, frames, objects, embeds, media, SVG, MathML and forms;
- dropped: every attribute but `href`, `id`, `class`, `colspan`, `rowspan`, `title`, `lang`, `src`, `alt`, `width`, `height` and `align`,
  so no handler (`onerror`, `onclick`…) and no `style` survives;
- a picture shows only from a `data:` URL of PNG, JPEG, GIF, WebP, BMP, AVIF, SVG or ICO;
  any other picture (EMF, WMF, or one that would load from the web or the disk) shows a **Picture** placeholder;
- a link within the document (a footnote, a bookmark) keeps its target and scrolls the view there,
  without touching the app's address;
  a web or mail link (`http:`, `https:`, `mailto:`) opens in a new tab with `rel="noopener noreferrer"`;
  any other link (`javascript:`, `file:`…) is plain text;
- every id gets the prefix `word-`, so none clashes with an id of the app's own.

**Word 97–2003:** `media/office/docReader.ts`, after Nib Studio's, reads the binary format itself from the compound file
(SheetJS's compound-file reader, behind `CompoundFileCodec` in `compoundFile.ts`): the FIB, the piece table, the character and paragraph formatting, the style sheet,
the list tables and the pictures ([MS-DOC]).  
It shows paragraphs, tables (nested ones flattened into their cell), bold, italics, underline, strikethrough,
superscript and subscript, the Title, Subtitle and heading styles, alignment, bulleted and numbered lists,
line and page breaks, and fields as their result.  
PNG, JPEG, GIF and BMP pictures show from `blob:` URLs that end with the view, at the size and crop the document gives them;
a floating picture shows as a block at the start of its paragraph.  
EMF, WMF, PICT and TIFF pictures show a placeholder that names them, such as **Picture (EMF)**,
and pictures past 50 MiB in all a **Picture** placeholder.  
Hidden text and tracked deletions are left out.  
A Word 6.0 or 95 file shows its text with its character formatting in the code page of its language,
with "This document is in the Word 6.0 or 95 format, so its text shows without styles, lists or pictures."  
The reader and its compound-file reader load only when such a file opens (`wordCompound.ts`), so a plain DOCX never loads SheetJS:  
recognising a compound file takes only its first 8 bytes (`hasCompoundSignature`, `media/office/compoundSignature.ts`), which need no library.

The whole file is read into memory, so a Word file over 50 MiB says "Too large to preview here."  
One that can't be read says "This document can’t be shown. The file is damaged, or it isn’t a Word document.";
an Excel workbook or a PowerPoint presentation with a Word name says "This file isn’t a Word document."

### Excel

`workbookDocument.ts` opens a workbook with SheetJS Community Edition (Apache-2.0),
which loads the first time a workbook opens, in a chunk of its own.  
It comes from the tarball in `vendor/sheetjs/`, not from npm, whose last `xlsx` release has a high-severity advisory
(see [vendor/sheetjs/README.md](../vendor/sheetjs/README.md)).  
The renderer knows SheetJS only as `WorkbookParser` (`media/office/workbookReader.ts`);
`media/office/sheetJs.ts` reads each cell with it as Excel shows it (`format_cell`): numbers and dates as formatted,
formulas as their stored result; macros never run.  
A CSV, HTML or XML table saved under an Excel name opens too, as SheetJS reads it; bytes that are none of these can't.

One sheet shows at a time, as a plain table under Excel's column letters and beside its row numbers,
both of which stay in view while the table scrolls both ways.  
A cell keeps to one line, as in Excel, keeping the line breaks typed into it;
text longer than 40 characters wraps in a column of reading width, and numbers and dates line up on the right.  
A workbook of several sheets lists them under the table, in workbook order, as buttons (`aria-pressed`);
hidden sheets are left out, unless every sheet is hidden.

So a phone stays responsive, only the first 500 rows and 50 columns of a sheet are read and shown
(SheetJS's `sheetRows`), and a line under the table says so:
"Showing the first 500 of 12,345 rows.", "Showing the first 50 of 80 columns."
or "Showing the first 500 of 12,345 rows and the first 50 of 80 columns."  
An empty sheet says "This sheet is empty.", and an empty file "This workbook is empty."  
The whole file is read into memory, and a workbook unpacks to many times its size,
so one over 25 MiB says "Too large to preview here."  
One that can't be read says "This workbook can’t be shown. The file is damaged, or it isn’t an Excel workbook."

### Passwords

A protected PDF asks for its password in the stage (`documents/passwordPrompt.ts`, after Nib Studio's password panel):
pdf.js's `onPassword` asks, and again with "That password is incorrect. Try again." after a wrong one.  
**Cancel** stops the opening and leaves "It stays closed until its password is entered." with **Enter password**.  
The password goes from the field to the file's decryption and nowhere else: the field is emptied as it is sent,
and it is never stored, logged or sent to the other device.  
A PDF with only an owner password, which restricts printing or copying, opens without asking.

Word documents and Excel workbooks ask with the same prompt (`officeUnlock.ts`):
`unlockWithPasswordAsync(askPasswordAsync, tryPasswordAsync)` asks until a password opens the file or the user cancels.  
The encryption is read and undone in the page, after Nib Studio's (`media/office/encryption/`, [MS-OFFCRYPTO]):

| Files | Encryption |
| --- | --- |
| DOCX, XLSX and the other Office Open XML files | Agile encryption (AES-128 or AES-256, with SHA-1, SHA-256, SHA-384 or SHA-512) and Standard encryption (AES-128 or AES-256 with SHA-1) |
| Word 97–2003 (`.doc`) | RC4 and RC4 CryptoAPI |
| Excel 97–2003 (`.xls`) | RC4, RC4 CryptoAPI and XOR obfuscation |

AES runs through Web Crypto; the key made from the password (hashed 100,000 times in files Office saves) and RC4
run in the page itself, after a frame lets the spinner show.  
A workbook locked with Excel's own password, `VelvetSweatshop`, which only protects it against changes,
opens without asking, as in Excel.  
The plain file lives only as long as the view that shows it; nothing is kept between openings.

What can't be opened says so plainly, "This document’s encryption isn’t supported." or "This workbook’s encryption isn’t supported.",
followed by the reason:
Information Rights Management, encryption for a certificate rather than a password,
third-party (extensible) encryption, ciphers other than AES or RC4, AES-192, which Web Crypto lacks,
unknown versions, password hashing settings out of range (over 1,000,000 rounds, ten times what Office saves with),
the XOR obfuscation of older Word versions, and Word 6.0/95 and Excel 5.0/95 encryption.  
The first sentence follows the app's language;
the reason comes from the file reader in `src/media/office` and stays in English.

### TIFF

Safari shows TIFF itself, so there it previews as a picture.  
Elsewhere UTIF.js (`utif2`, MIT, with `pako` for Deflate), behind `TiffCodec` (`media/tiffDecoder.ts`, on UTIF.js
in `media/utifTiffCodec.ts`), decodes the first full-size page in the page,
turns it upright by its orientation tag and draws it on a canvas;
a file of several pages says "Showing the first of 4 pages."  
It loads the first time a TIFF opens; a file over 64 MiB, or a picture over 40 megapixels, is "Too large to preview here."  
Thumbnails of TIFFs are made only where the sender's browser decodes TIFF.

### Adding a renderer

1. Give the format a kind in `media/documentKind.ts`: add it to `DocumentKind` and `DOCUMENT_KINDS`,
   and its MIME types to `KIND_BY_TYPE` and its extensions to `KIND_BY_EXTENSION`.
2. Write `app/documents/<format>Document.ts` exporting a `DocumentRenderer`:
   `maxBytes` when it reads the whole file, and `renderAsync({ file, name, signal, askPasswordAsync })`,
   which resolves a `DocumentView` (`element`, an optional `note`, and `dispose`)
   or throws a `DocumentError` (`too-large`, `unreadable` or `password-cancelled`) with the words to show.  
   A protected format asks with `askPasswordAsync`, or loops with `unlockWithPasswordAsync`.
3. Add its line to `DOCUMENT_RENDERERS` in `app/documents/documentRenderers.ts`,
   loading the module with a dynamic `import()` so its library stays out of the start-up bundle.
4. Ship its library's licence: a bundled package is listed by itself;
   files copied beside the scripts go in `scripts/copiedAssets.mjs`, with a rule in `COPIED_FILE_RULES`
   (`scripts/thirdPartyNotices.mjs`) when they carry a licence of their own,
   and code the library inlines without a licence file, as pdf.js does core-js, goes in `INLINED_PARTS`.

The viewer, Details (its **Open**), the size limit, the password prompt and the failure messages then work for it as they do for PDFs.  
The Word and Excel renderers followed these steps; their libraries' licences, JSZip's included,
reach the notices through `ELECTED_LICENSES` and `INLINED_PARTS` (see [README](../README.md#licence)).

## ZIP

`createZipBlob(entries)` builds a store-only ZIP as a `Blob` made of the headers and each entry's own `Blob` (SV-04).  
File data is never read or copied into memory, so a 3 GB selection is ready at once.  
The CRC-32 of each file is computed while its pages arrive (`crc32Update`), so every size and CRC is known up front.

| Detail | Choice |
| --- | --- |
| Method | 0 (stored) |
| Names | UTF-8, general-purpose flag bit 11 |
| Data descriptors | None: CRC and sizes are in the local header |
| Date and time | DOS format from `lastModified` in local time, 2-second steps, clamped to 1980–2107 |
| Extended timestamp (`0x5455`, "UT") | Unix seconds, signed 32-bit (1901–2038). Local header: modified, accessed (= modified) and created, flags `0x07`. Central directory: modified only, same flags |
| NTFS times (`0x000A`) | Tag 1: modified, accessed (= modified) and created as Windows FILETIME (100 ns since 1601-01-01 UTC), in both headers |
| Extra field order | ZIP64 (when present), then UT, then NTFS |
| Version made by | Unix, so the file mode `0644` in the external attributes applies |
| Version needed | 2.0, or 4.5 for entries with ZIP64 fields |
| ZIP64 extra field | When a size or a local header offset reaches `0xFFFFFFFF`; it lists only the fields whose 32-bit slot holds `0xFFFFFFFF` |
| ZIP64 end record and locator | When there are 65,535 entries or more, or the central directory's size or offset reaches `0xFFFFFFFF` |

An entry whose `size` differs from its `Blob` throws a `RangeError` instead of producing a broken archive.  
The tests parse the output (headers, CRCs, offsets, ZIP64 records and time fields), including a forced ZIP64 archive and 65,535 entries.  
The archives were also checked by hand with Python's `zipfile` (`testzip()` and a byte-for-byte comparison) and with `bsdtar`.

### Dates in the ZIP

Received files leave the app as a ZIP, so each entry carries its dates as sent:  
`lastModified`, and `created` when the sender knew it (otherwise the modified time).  
The same instant is written three ways, because unzip tools each read a different field:

| Tool | Modified time | Created time |
| --- | --- | --- |
| Windows `tar -xf` (libarchive 3.x) | Restored to the second, from UT; the NTFS field is ignored | Not restored: the file gets the extraction time |
| PowerShell `Expand-Archive` (.NET) | From the DOS field: 2-second steps, local time | Not restored |
| Python `zipfile` | Read from the DOS field (`date_time`); `extractall` doesn't set file times | Not read |
| Info-ZIP `unzip`, macOS `ditto` and Archive Utility | Expected from UT, to the second | UT created time is read by Info-ZIP builds that support it |
| Windows Explorer and 7-Zip | Expected from the NTFS field, to 100 ns | Expected from the NTFS field |

The first three rows were checked on Windows 11; the last two follow the tools' documentation and were not tested here.  
Without an accessed time in UT, libarchive sets the accessed time to 1970-01-01,  
so UT carries the modified time as the accessed time too.  
On iPhone, photo apps sort by the date inside the file (EXIF), not by these fields (RX-04).

```ts
const archive = createZipBlob(
    receivedFiles.map(received => ({
        name: uniqueFileName(sanitizeFileName(received.name), takenNames),
        data: received.blob,
        size: received.size,
        crc32: received.crc32,
        lastModified: received.lastModified,
        created: received.created,
    })),
);
```

## File names

| Function | Rule | Example |
| --- | --- | --- |
| `sanitizeFileName` | `/ \ : * ? " < > \|`, control and text-direction characters become `_` | `a:b?.jpg` → `a_b_.jpg` |
| `sanitizeFileName` | Trailing dots and spaces go; an empty name becomes `file` | `notes.txt. ` → `notes.txt` |
| `sanitizeFileName` | Reserved Windows names gain `_`, whatever the extension | `nul.txt` → `nul_.txt` |
| `sanitizeFileName` | NFC normalisation and at most 255 UTF-8 bytes, keeping the extension | — |
| `uniqueFileName` | ` (2)`, ` (3)`… before the extension, ignoring case; `taken` holds lower-case names and gains the result | `IMG_1.jpg` → `IMG_1 (2).jpg` |
| `flattenRelativePath` | Folders joined with ` - ` for phones, where Photos and Downloads have no folders | `Trip/Day 1/IMG_1.jpg` → `Trip - Day 1 - IMG_1.jpg` |
| `truncateMiddle` | Cuts the middle of the name and keeps the extension, by code point (UI-09) | `IMG_20261123_140542_holiday.jpeg`, 16 → `IMG_2…liday.jpeg` |

An extension is a final dot followed by 1–12 characters without spaces or dots, so `Mr. Smith goes to town` has none.

## QR codes

The pairing QR holds the app URL, `#` and the Base32 code (HS-04).  
`createQrMatrix(text, encoder)` splits that into two segments:  
the URL up to and including `#` in byte mode (as UTF-8, because the path is case-sensitive),  
and the code in alphanumeric mode, which needs 5.5 bits per character instead of 8.  
Text that isn't a URL with a Base32 code goes in as one byte segment.  
Error correction is level M, and the smallest version that fits is chosen.  
The encoder is a `QrEncoder`; the composition root passes qrcode-generator's (`qr/qrcodeGeneratorEncoder.ts`).

| Text | Mixed segments | Byte mode only |
| --- | --- | --- |
| `https://example.github.io/ether-web-app/#` + 112 characters (70 bytes) | Version 7 | Version 9 |
| `https://example.github.io/ether-web-app/#` + 140 characters | Version 8 (49 × 49) | Version 10 |
| `https://example.github.io/ether-web-app/#` + 176 characters (110 bytes) | Version 9 | Version 11 |

`renderQrSvg(matrix)` returns an SVG with a white background, black modules as one `<path>` of horizontal runs,  
a 4-module quiet zone and `shape-rendering="crispEdges"` (UI-03).  
It has no `width`, `height` or `style` attributes: the page's CSS sizes it, and the Content Security Policy forbids inline styles.  
It stays black on white in every theme.

```ts
const matrix = createQrMatrix(offer.url, qrcodeGeneratorEncoder);
qrContainer.innerHTML = renderQrSvg(matrix);
```

### Scanning

`openCameraAsync(constraints)` opens the camera with video only and rejects like `getUserMedia`,  
so the UI can fall back to the paste box (UI-04).  
`torchSupported` is read live from `getCapabilities().torch`, because some Android cameras report the torch only once frames flow;  
`setTorchAsync(on)` applies `{ advanced: [{ torch: on }] }` and does nothing without a torch.

`createQrScanner({ video, onCode, logger, imageDecoder })` reads about 8 frames a second (HS-09):

- with `BarcodeDetector` (`qr_code`) where the browser has it;
- otherwise, and after the first `detect()` failure, with the `QrImageDecoder` on a frame scaled down to at most 640 px:
  jsQR (`qr/jsQrDecoder.ts`), which the composition root passes;
- a code is reported once while it stays in view, and again only after it has been out of view for 3 seconds;
- a frame that fails is logged at most once every 10 seconds, and scanning goes on.

```ts
const camera = await openCameraAsync(platform.cameraPlan().constraints);
cameraView.srcObject = camera.stream;
const scanner = createQrScanner({
    video: cameraView,
    logger,
    imageDecoder: jsQrDecoder,
    onCode: text => joinWithCodeAsync(text),
});
scanner.start();
```

`jsQrDecoder.decode(imageData)` decodes one RGBA frame; the tests use it to read back codes drawn by `createQrMatrix`.

## Modules

| File | Exports |
| --- | --- |
| `media/metadataTypes.ts` | `FileMetadata`, `MediaToolkit`, `MediaKind`, `EmbeddedMetadata`, `EmbeddedDateSource` |
| `media/mediaToolkit.ts` | `createBrowserMediaToolkit` |
| `media/fileMetadata.ts` | `extractFileMetadataAsync`, `buildFileMetadata`, `METADATA_READERS`, `METADATA_TIMEOUT_MS` |
| `media/imageMetadata.ts` | `readImageMetadataAsync`, `readEmbeddedThumbnailAsync`, `ImageMetadataParser` |
| `media/exifrMetadataParser.ts` | `exifrMetadataParser`, `mapExifrOutput`: exifr behind `ImageMetadataParser` |
| `media/videoMetadata.ts` | `readVideoMetadataAsync`, `findMovieBoxAsync`, `parseMovieBox`, `parseIso6709`, `readBoxes` |
| `media/metadataDates.ts` | `parseMetadataDate`, `normalizeOffset`, `formatUtcDate`, `formatLocalDate`, `quickTimeSecondsToDate` |
| `media/metadataValues.ts` | `withoutUndefined`, `cleanText`, `cleanTags`, `toCoordinates` and the text limits |
| `media/thumbnail.ts` | `createThumbnailAsync`, `thumbnailLayout`, `decodeHint`, `encodeWithinBudgetAsync`, `videoFrameTime` |
| `media/canvasImaging.ts` | `createCanvasImaging` (browser only) |
| `media/mediaKind.ts` | `mediaKindOf`, `mediaTypeOf`, `extensionOf`, `canPreview`, `previewTypeOf`, `probePreviewSupportAsync`, `normalizeMime` |
| `media/fileCategory.ts` | `fileCategoryOf`, `isPreviewCategory`, `FileCategory`, `FILE_CATEGORIES` |
| `media/documentKind.ts` | `documentKindOf`, `DocumentKind`, `DOCUMENT_KINDS` |
| `media/textEncoding.ts` | `decodeTextBytes`, `byteOrderMarkOf`, `isUtf8`, `withoutCutCharacter`, `preferredCodePage` |
| `media/textSniff.ts` | `looksLikeText`, `looksLikeTextFileAsync`, `mayBeText`, `TEXT_SNIFF_BYTES` |
| `media/tiffDecoder.ts` | `decodeTiff`, `TiffError`, `MAX_TIFF_PIXELS`, `TiffCodec` (loaded on demand) |
| `media/utifTiffCodec.ts` | `utifTiffCodec`: UTIF.js behind `TiffCodec` |
| `media/office/wordContainer.ts`, `docReader.ts` | `sniffWordContainer`, `readDocFile` and the `.doc` model (`docModel.ts`), styles, lists, sprms, pictures (`docPictures.ts`, `officeArt.ts`), code pages and RTF text |
| `media/office/workbookReader.ts` | `readWorkbook`, `visibleSheetsOf`, `columnName`, `MAX_SHEET_ROWS`, `MAX_SHEET_COLUMNS`, `WorkbookParser` |
| `media/office/compoundFile.ts` | `readCompoundStream`, `rewriteCompoundFile` and the rest of the OLE compound-file access, `CompoundFileCodec` |
| `media/office/compoundSignature.ts` | `hasCompoundSignature`: the 8 bytes every compound file starts with |
| `media/office/sheetJs.ts` | `sheetJsCompoundFiles`, `sheetJsWorkbookParser`: SheetJS behind `CompoundFileCodec` and `WorkbookParser` |
| `media/office/encryption/*` | `readPackageEncryption`, `readWorkbookEncryption`, `readDocEncryption`, `EXCEL_DEFAULT_PASSWORD`; Agile, Standard, RC4 and XOR decryption |
| `app/documents/documentRenderers.ts` | `DOCUMENT_RENDERERS`: document kind → renderer |
| `app/documents/documentStage.ts` | `createDocumentStage`: loading, password, document or reason |
| `app/documents/passwordPrompt.ts` | `createPasswordForm`, `createPasswordClosed`, `unlockWithPasswordAsync` |
| `app/documents/textDocument.ts`, `pdfDocument.ts`, `tiffDocument.ts`, `wordDocument.ts`, `workbookDocument.ts` | The renderers |
| `app/documents/pdfEngine.ts`, `pdfJsEngine.ts` | `PdfEngine`, and pdf.js behind it (`loadPdfJsEngineAsync`, `createPdfJsEngineAsync`, `pdfAssetsFolder`) |
| `app/documents/docxHtml.ts`, `docBlocks.ts`, `wordCompound.ts`, `officeUnlock.ts` | A DOCX through the DOCX converter and the sanitiser, a `.doc`'s blocks as elements, the compound-file path, and the Office password loop |
| `app/documents/docxConverter.ts`, `mammothDocxConverter.ts` | `DocxConverter`, and mammoth behind it |
| `app/documents/htmlSanitizer.ts`, `domPurifySanitizer.ts` | `HtmlSanitizer`, and DOMPurify behind it |
| `media/audioMetadata.ts` | `readAudioMetadataAsync`, `readAudioDurationAsync`, `AUDIO_TIMEOUT_MS` |
| `media/zip.ts` | `createZipBlob`, `ZipEntry`, `toDosDateTime`, `toFileTime` |
| `media/fileNames.ts` | `sanitizeFileName`, `uniqueFileName`, `flattenRelativePath`, `truncateMiddle`, `splitExtension` |
| `media/crc32.ts` | `crc32`, `crc32Update`, `CRC32_INITIAL` |
| `qr/qrCode.ts` | `createQrMatrix`, `renderQrSvg`, `splitQrSegments`, `toQrMatrix`, `QrMatrix`, `QrEncoder` |
| `qr/qrcodeGeneratorEncoder.ts` | `qrcodeGeneratorEncoder`: qrcode-generator behind `QrEncoder` |
| `qr/qrScanner.ts` | `createQrScanner`, `createRepeatFilter`, `frameSize`, `QrImageDecoder` |
| `qr/jsQrDecoder.ts` | `jsQrDecoder`: jsQR behind `QrImageDecoder` |
| `qr/camera.ts` | `openCameraAsync`, `CameraSession` |
