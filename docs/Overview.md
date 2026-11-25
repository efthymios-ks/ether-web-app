# Overview

Ether is a static web page that sends files directly between two browsers on the same Wi‑Fi over WebRTC.  
Devices pair with a tap on a nearby device, the default, or with a code: two QR scans, or copy and paste of the same codes.  
After the page has loaded, nothing talks to a server,
except [Nearby devices](Nearby.md), which lists the devices on the same network through STUN servers and relays
and sends a pairing request only to the one the user taps (the **Find nearby devices** setting).  
The requirements are in [Requirements](Requirements.md); IDs such as `HS-05` or `TR-06` refer to it.

- **Runtime:** Safari 17+, current Chrome, Edge and Samsung Internet, Firefox 126+; served from GitHub Pages over HTTPS
- **Source:** TypeScript (strict), no UI framework, SCSS, bundled by esbuild
- **Storage:** IndexedDB database `ether`, behind `src/storage`,
  and the cache `ether.shared` for files shared into the app (see [Storage](#storage))
- **Tests:** Vitest, co-located `*.test.ts` files, logic on Node (`logic` project) and UI on happy-dom (`ui` project),
  plus browser checks in `scripts/checks` that pair two real Chromium pages

## Layers

```mermaid
flowchart TD
    app["app: screens, Settings sheet, log viewer"] --> client["client: use cases, protocol, sessions, storage"]
    app --> platform["platform: desktop, Android and iOS behaviour"]
    app --> qr["qr: encode and scan codes"]
    app --> discovery["discovery: nearby devices, STUN, relays"]
    discovery --> network
    app --> storage["storage: the IndexedDB database, behind ClientStorage and LogStore"]
    client --> network["network: pairing codes, channels, frames, health"]
    client --> media["media: metadata, thumbnails, ZIP"]
    network --> rtc["RTCPeerConnection"]
    core["core: logger, settings, events, device info"] -.-> app
    core -.-> client
    core -.-> network
```

Dependencies go one way (AR-01).  
`scripts/conventions.test.mjs` fails when the network imports the client, media, platform or UI code,
when discovery imports the client, media, QR or UI code,
when the client imports the UI, a platform or the storage folder,
when code outside `src/storage`, tests included, names IndexedDB (`indexedDB`, an `IDB*` type or fake-indexeddb),
when code other than a library's adapter imports the library ([Third-party libraries](#third-party-libraries)),
when code other than `src/platform/features.ts` reads the capability flags it decides on ([Platforms](#platforms)),
or when any code but the console sink calls `console`.

| Folder | Holds |
| --- | --- |
| `src/core` | Logger and sinks, settings schema, typed events, device detection |
| `src/storage` | The only code that knows IndexedDB: the database `ether`, its schema and upgrades, and the stores behind `ClientStorage` and `LogStore` |
| `src/platform` | The `Platform` interface and its desktop, Android and iOS implementations, and the feature checks that depend on the family or a browser version (`features.ts`) |
| `src/network` | `Network`: compact codes, SDP rebuilding, five negotiated channels, frames, backpressure, health, stats |
| `src/discovery` | `Discovery` ([Nearby](Nearby.md)): the public address from STUN, the room on Nostr relays, presence, pairing requests |
| `src/client` | `Client`: protocol, sessions, files and pages through `ClientStorage`, hashing, the scheduler, resume, batches, gallery |
| `src/media` | Metadata from EXIF, XMP, IPTC and QuickTime boxes, thumbnails, CRC-32 and store-only ZIP, document kinds, text decoding, TIFF decoding, and in `media/office` the Word 97–2003 reader, workbooks through SheetJS and Office password decryption |
| `src/qr` | QR encoding with mixed segments, scanning with `BarcodeDetector` or jsQR |
| `src/app` | The page: shell, screens, Settings sheet, log viewer, gallery, styles and theme |
| `src/app/localization` | The two languages: `en.json` and `el.json` with the same keys, `GLOSSARY.md`, the translator (`translations.ts`: `t`, the language, its detection and storage, plurals and `Intl` formatting) and the data attributes that put the words on the page ([Screens](Screens.md#languages)) |
| `src/sw` | The service worker that precaches the build for offline use and takes files shared into the app |

## Storage

`src/storage` is the only code that knows IndexedDB; everything else reaches it through interfaces.

- `openStorageAsync()` opens the database `ether`, creating or upgrading it first, and returns `DeviceStorage`:  
  `client`, the client's records behind `ClientStorage` (`src/client/storage.ts`);  
  `logs`, the database log sink's entries behind `LogStore` (`src/core/logDatabaseSink.ts`);  
  and `close()`. The composition root opens it once and hands each part to its user.
- `isStorageSupported()` tells the startup guard and device detection whether the browser has IndexedDB.
- `database.ts` holds the schema. Its upgrades are only ever appended, and the database, its stores and indexes
  keep their names (PW-00), so a device opens what an older build stored.
- Tests give each device its storage with `createMemoryDisk()` (`src/storage/memoryDisk.ts`):
  the same schema and transactions on fake-indexeddb, in memory.
  Opening the same disk again finds what was stored, as a reload does.

The device keeps a few other things outside IndexedDB, each where it is used:

- `localStorage`: small choices made on this device: the theme (`ether.theme`), the language (`ether.language`),
  the Files view (`ether.files.view`),
  the batches Done took off the Total progress (`ether.send.dismissed`, the newest 500 as `sessionId:batchId`)
  and dismissed banners (`ether.dismissed.<id>`).
- `sessionStorage`: the tab's nearby identity (`ether.nearby.identity`, `src/discovery/tabIdentity.ts`,
  [Nearby](Nearby.md)).
- Cache Storage: the files shared into the app (`ether.shared`, `src/core/shareInbox.ts`, [Offline](Offline.md)),
  and the service worker's copy of the build (`ether-<version>`).

## Platforms

Behaviour that differs by device family sits behind `Platform` (`src/platform/platform.ts`).  
`createPlatform(info)` picks `IosPlatform` for iPhone and iPad, `AndroidPlatform` for Android,
and `DesktopPlatform` for everything else.  
Each overrides `BasePlatform` where its family differs:
picker buttons (§5), the camera and the hook that exposes local IPs (HS-05),
failure hints (HS-10), background behaviour (§10), install and storage warnings (§12), and setting defaults.

The family comes from the OS, never from the browser name.  
Inside each implementation, capability flags still decide which browser APIs are used,
so a phone without a camera pairs by Copy and Paste, and a browser without Wake Lock shows the "Keep this screen open" banner.  
A feature that also depends on the family, or on a browser version with a known bug,
is decided in `src/platform/features.ts`,
with one private function per family and a named constant for each version cut-off, with its reason:

- `supportsDirectoryPicker(info)`: the Folder button (PK-03),
  on desktop and Android wherever the browser knows `webkitdirectory`,
  but not in Chromium 131 on Android (Chrome, Edge, Samsung Internet and the like), which crashes
  when a folder is picked,
  and not on iPhone and iPad until a test on a device confirms it.
- `supportsFileHandling(info)`: Open with Ether (PK-10),
  in the installed app on desktop, where the browser has `window.launchQueue`.

Platform and app code call these and never read the capability flags behind them (`folderInput`, `launchQueue`).  
The notes and steps a platform gives the app are keys of the translation files (`TranslationKey`),
which the app shows in the user's language.

## Third-party libraries

Every library the site ships sits behind an interface of Ether's own, which says in the app's terms what it needs,
and one adapter module, the only code that imports the library.  
Replacing a library means writing a new adapter for its interface and passing it where the table says.  
Libraries that load lazily stay lazy: an adapter loads its library with a dynamic `import()`,
or sits in a chunk that loads only when such a file opens.

| Library | Interface | Adapter | Chosen in |
| --- | --- | --- | --- |
| DOMPurify (`dompurify`) | `HtmlSanitizer`, `src/app/documents/htmlSanitizer.ts` | `src/app/documents/domPurifySanitizer.ts` | `wordRenderer`, `src/app/documents/wordDocument.ts`; `markdownRenderer` and `htmlRenderer`, `src/app/documents/markupDocument.ts` |
| exifr | `ImageMetadataParser`, `src/media/imageMetadata.ts` | `src/media/exifrMetadataParser.ts` | The readers' default parser, `src/media/imageMetadata.ts` |
| jsQR (`jsqr`) | `QrImageDecoder`, `src/qr/qrScanner.ts` | `src/qr/jsQrDecoder.ts` | `createServices`, `src/app/composition.ts` |
| mammoth | `DocxConverter`, `src/app/documents/docxConverter.ts` | `src/app/documents/mammothDocxConverter.ts` | `wordRenderer`, `src/app/documents/wordDocument.ts` |
| marked | `MarkdownConverter`, `src/app/documents/markdownConverter.ts` | `src/app/documents/markedMarkdownConverter.ts` | `markdownRenderer`, `src/app/documents/markupDocument.ts` |
| pdf.js (`pdfjs-dist`) | `PdfEngine`, `src/app/documents/pdfEngine.ts` | `src/app/documents/pdfJsEngine.ts` | `pdfRenderer`, `src/app/documents/pdfDocument.ts` |
| qrcode-generator | `QrEncoder`, `src/qr/qrCode.ts` | `src/qr/qrcodeGeneratorEncoder.ts` | `createServices`, `src/app/composition.ts` |
| UTIF.js (`utif2`) | `TiffCodec`, `src/media/tiffDecoder.ts` | `src/media/utifTiffCodec.ts` | `decodeTiff`'s default codec, `src/media/tiffDecoder.ts` |
| SheetJS (`xlsx`) | `CompoundFileCodec`, `src/media/office/compoundFile.ts`; `WorkbookParser`, `src/media/office/workbookReader.ts` | `src/media/office/sheetJs.ts` | `src/media/office/compoundFile.ts`; `workbookRenderer`, `src/app/documents/workbookDocument.ts` |

`scripts/conventions.test.mjs` fails when any other file, tests and scripts included, imports one of them,
and when a runtime dependency in `package.json` has no adapter.  
Its allowlist names the few files that use a library itself:
jsQR's adapter test, which asks jsQR which segments a code holds;
`scripts/print-qr.mjs`, which Node runs as it is to print the debug address as a QR in the terminal;
and `src/media/office/testing/compoundFixtures.ts`, which writes with SheetJS the compound files and workbooks
the Office readers are tested on.  
Tests stand in for an interface where they test the code around it,
and use the adapter where they test the library's work.

## Naming

- TypeScript files are camelCase and match what they export.
- Every function that returns a promise ends in `Async`, so the requirements' `createOffer()` is `createOfferAsync()`
  and `startPairing()` is `startPairingAsync()`.
- Internal identifiers keep the lowercase name (PW-00): database `ether`, `BroadcastChannel('ether')`,
  Web Lock `ether-connection`, storage keys `ether.*`.

## Build

`scripts/build.mjs` writes `dist`:

- `assets/main-<hash>.js` and its chunks, bundled and minified by esbuild, with linked source maps,
  the two translation files included;
  the text view, the Markdown and HTML previews (DOMPurify, and marked for Markdown only), the TIFF decoder,
  the PDF reader (pdf.js), and the Word and Excel readers (mammoth with DOMPurify, Ether's `.doc` reader, SheetJS),
  each a chunk of its own, loaded the first time such a file opens;
- `assets/pdfjs-<version>/`: pdf.js's worker, its two standard fonts and its JavaScript picture decoders,
  copied from `pdfjs-dist` (`scripts/copiedAssets.mjs`);
- `licenses.txt` and `licenses.json`: the licence of every third-party package the site ships,
  bundled or copied (`scripts/thirdPartyNotices.mjs`); the build fails when one has none;
- `assets/styles-<hash>.css`, compiled from `src/app/styles.scss`;
- `index.html` from `src/app/index.html`, with the Content Security Policy as a meta tag (PW-04, SP-04);
- `sw.js`, with the list of every built file to precache and the build version as its cache name (PW-02);
- `manifest.webmanifest` and the icons from `public`.

Every path is relative, so the site works under `https://<user>.github.io/ether-web-app/`.
