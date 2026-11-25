# Offline, install and updates

After the first visit, Ether opens with no internet: a service worker keeps every built file (§12).  
The Wi‑Fi is still needed to reach the other device, but nothing is ever fetched from a server to do so.

## Service worker (PW-02)

`src/sw/serviceWorker.ts` is bundled by `scripts/build.mjs` into `dist/sw.js`,  
with two values put in at build time: `__PRECACHE__`, the list of every built file (`./`, `index.html`, the hashed scripts and styles,  
the PDF reader's chunk and its worker, fonts and picture decoders in `assets/pdfjs-<version>/`,
the Word and Excel readers' chunks (mammoth, DOMPurify, SheetJS and Ether's own `.doc` reader and Office decryption),
`licenses.json` and `licenses.txt`, the manifest and the icons; source maps and esbuild's `.LEGAL.txt` files left out),
and `__BUILD_VERSION__`, e.g. `0.1.0+7d1025df`, which changes whenever any built file changes.  
So PDFs, TIFFs, Word documents, Excel workbooks and the Open-source licenses sheet open offline too.  
The precache is about 4.3 MB, 2.5 MB of it the PDF reader and 0.8 MB the Word and Excel readers;
the start-up script itself is about 660 KB.

| Event | What the worker does |
| --- | --- |
| `install` | Opens the cache `ether-<build version>` and adds every precached file, bypassing the HTTP cache so an update never stores an older copy. If one file fails, the install fails and the old version keeps running. |
| `activate` | Deletes every other cache whose name starts with `ether-`, then claims the open pages, so the first install works offline without a reload. |
| `fetch` | Same-origin `GET` only: the cached file first, the network otherwise. A page navigation ignores the query (`?debug=1`) and falls back to the cached `./`. Other origins and other methods are left to the browser, except the share below. |
| `fetch` `POST ./share` | Takes the files shared into the app, keeps them, and redirects to the app (see [Share into Ether](#share-into-ether-pk-07-to-pk-09)). |
| `message` `skip-waiting` | Calls `skipWaiting()`, so a waiting version takes over. |
| `message` `version` | Answers `{ type: 'version', version }` on the message port, or to the sender. |
| `message` `share-stored` | A page stored files opened with Ether itself (see [Open with Ether](#open-with-ether-pk-10)): the worker tells every window, as after a share. |

It sends one message of its own: `{ type: 'share-received' }`, to every window of the app,
once a share is stored or a page says it stored files.

Every path is relative to the worker's scope, so the site works under `https://<user>.github.io/ether-web-app/` (PW-04).  
The `#` part of an address, which carries pairing codes, never reaches the worker.  
The worker type-checks on its own with `npx tsc --noEmit -p src/sw/tsconfig.json` (WebWorker library).

## Registration

`registerServiceWorker({ logger })` in `src/app/pwa/serviceWorkerClient.ts` registers `./sw.js` with scope `./`.  
It skips quietly, with one line in the log, where service workers are missing or the page is not a secure context  
(plain `http` on a LAN address); the app then works online only.  
It logs in category `sw`: registered, installed (offline ready), update found, update waiting, activated, applying update, reloading,
and shared files arrived.

It returns four functions for the shell:

- `getVersion()`: the build version the controlling worker reported, for diagnostics.
- `onUpdateReady(handler)`: called when a new version is installed and waiting, also when one was already waiting at load.
- `applyUpdate()`: sends `skip-waiting` to the waiting worker and reloads the page once, when the new worker takes control.  
  A controller change nobody asked for (the first install claiming the page) never reloads.
- `onShareReceived(handler)`: called when the worker says it stored files shared into the app while this page is open.

Beside it, `announceSharedFilesAsync()` posts `share-stored` to the worker that controls the page, or to the active one,
once the page stored files opened with Ether itself.

## Updates (PW-03)

The browser looks for a new `sw.js` when the page loads; Ether makes no update requests of its own (§1).  
When a new version is waiting, the shell shows "An update is ready." with **Update now**.  
During a transfer the banner says it can install once the transfer finishes and has no button,  
and the shell refuses to call `applyUpdate()` until then, so a page never reloads mid-transfer.  
After the reload, the new version answers `version`, and the old cache is gone.

## Install (PW-05)

`createInstallController({ platform, logger })` in `src/app/pwa/installController.ts` keeps the browser's `beforeinstallprompt` event  
(and stops the browser's own mini bar), so the shell can offer its own button,  
and listens for `appinstalled`. The shell shows an install banner while installing is possible.

| Platform | `method` | What the user sees |
| --- | --- | --- |
| Android, Chrome | `prompt` | **Install** once the browser offers its prompt, which it opens once (`promptAsync()` resolves `true` when accepted); `steps()` gives the browser-menu way |
| Desktop Chrome and Edge | `prompt` | **Install**, once the browser offers the prompt |
| iPhone and iPad, Safari tab | `instructions` | **How?**: Share → Add to Home Screen → open Ether from the Home Screen (there is no prompt API on iPhone) |
| Desktop Safari and Firefox | `none` | Nothing; neither installs web apps from a page |
| Any installed app | `none` | Nothing |

`steps()` returns the platform's steps (`Platform.installSteps()`), and `on('change', handler)` fires when the prompt arrives,  
is used, or the app gets installed.  
The installed app on iPhone has its own storage and identity, separate from Safari's (DN-05, §7.5).

## Storage persistence (PW-06 to PW-08)

- The client calls `navigator.storage.persist()` once, at the first transfer (PW-06),  
  and logs `persistent storage granted` or `not granted` in category `device`.  
  Settings → Storage shows the storage used and free.
- Safari deletes script-written storage after 7 days without a visit to the site; home-screen apps count their own days (PW-07).  
  Ether shows no warning about it.
- A full quota makes writes fail with `QuotaExceededError`, handled as "Storage full" (PW-08).
- **Clear all data…** removes sessions, files, history, saved logs and the shared files that wait to be sent;
  the cached app files stay until the next version replaces them.

## Share into Ether (PK-07 to PK-09)

On Android, and on desktops where the browser supports it, the installed app shows up in the system's share sheet,
so photos and files can be shared into Ether from the Gallery, the file manager or any app's Share.  
What the app then shows is in [Screens](Screens.md#shared-files).

### Manifest

```json
"launch_handler": { "client_mode": "navigate-new" },
"share_target": {
  "action": "./share",
  "method": "POST",
  "enctype": "multipart/form-data",
  "params": {
    "title": "title",
    "text": "text",
    "url": "url",
    "files": [{ "name": "files", "accept": ["*/*"] }]
  }
}
```

- `action` is relative, like every address in the manifest, so it is `/ether-web-app/share` on GitHub Pages (PW-04).
- `*/*` takes files of any type; files can only be posted as `multipart/form-data`.
- Ether sends files only, yet `title`, `text` and `url` are named on purpose:
  when they are missing, Chrome on Android turns shared text into a text file and posts it among the files.  
  Named, they arrive as plain form fields, and the worker leaves them out.
- `launch_handler` is explained under [An Ether window that is already open](#an-ether-window-that-is-already-open).

### Service worker

`src/sw/shareTarget.ts` handles a same-origin `POST` to `./share` under the worker's scope, whatever its query:

1. It reads the form and keeps every file part, whatever its field;
   text fields, and the nameless empty part of a file input left empty, are left out.
2. It stores the files in the share inbox (`src/core/shareInbox.ts`), all of them or none:
   a share that doesn't fit leaves nothing behind.
3. It posts `{ type: 'share-received' }` to every window of the app, also one it doesn't control yet.
4. It answers `303` to `./?share=received`, or `./?share=empty` when no file came,
   or `./?share=failed` when the form can't be read or storage is full.

It works offline and with no page open: the share sheet starts the app at `./share`, and the worker answers it.  
The address it redirects to is built from the worker's scope, never from the request,
so nothing that was shared ends up in an address, and the answer never leads to another site.  
A `POST` whose referrer is another site stores nothing and just opens the app:
a share comes with no referrer, or the app's own.  
The address alone can't prove who posts, so a shared file never leaves without the person's **Send**.

The page reads `?share=` once at start (`takeShareOutcome`) and takes it out of the address, so a reload doesn't repeat it.

### The share inbox

The files wait in a Cache Storage cache of their own, `ether.shared`, one entry per file at `./shared/<id>`.  
The body is the file, which the browser writes to disk; headers keep its name, type, size, modified date,
when it was shared and its place in the share, so listing never reads a body.  
The worker writes it and the page reads it, through the same module.  
Cache Storage rather than IndexedDB, because:

- the worker stores a file without reading it into memory, and the page reads it back as a `File` backed by the disk;
- it needs no database upgrade, so an older page can never block the worker, nor the worker an older page;
- the name is outside the `ether-<build version>` caches that `activate` deletes, so an update keeps the files.

A page that is not a secure context has no caches, and nothing can be shared into it either.  
The browser counts the cache in `navigator.storage.estimate()`,
so **Settings → Storage** includes the shared files, and **Clear all data…** deletes the cache.

A stored copy goes:

- once its batch has ended: every file of it sent, skipped, failed or cancelled;
- on **Discard**, or **Clear all data…**;
- 24 hours after the share, while it isn't on its way,
  checked when Ether opens, when the page shows again, and on a timer while it is open.

A stopped or paused batch keeps its copies.  
After a reload the page no longer knows they went into a batch, so it offers them again,
and sending them again continues each file from the receiver's saved pages ([Client](Client.md#sendfilesasync)).

### An Ether window that is already open

What happens to an open window, perhaps mid-transfer, depends on the platform,
read from the Chromium source (`web_app_launch_process.cc`, `share_target_utils.cc`,
`WebappLauncherActivity.java`, `DefaultCustomTabIntentHandlingStrategy.java`) and not yet tried on every device.

| Platform | Ether in the share sheet | Ether already open |
| --- | --- | --- |
| Android, Chrome (installed app) | Yes, from Chrome 76 | Chrome loads the share in the app's one window, so the open page is replaced. See below. |
| ChromeOS, Chrome (installed app) | Yes, from Chrome 89 | A new app window opens, and the open one is left alone, its connection and transfers included. See below. |
| Windows, Edge (installed app) | Microsoft documents it; not tried here | As on ChromeOS. |
| Windows, macOS and Linux, Chrome | No: Chromium builds the share's form on ChromeOS only | — |
| iPhone and iPad, any browser | No: Safari has no `share_target`, in a tab or on the Home Screen | — |
| Firefox, desktop Safari | No | — |

**Desktop (ChromeOS, Edge on Windows).** `launch_handler` decides where a launch goes, and a share is a launch:

- `navigate-new`, Ether's choice and what `auto` means on desktop: the share opens a new window
  and the worker takes the `POST` there. The new window finds the Web Lock `ether-connection` taken,
  so it doesn't start a second app; it says "The shared files are in the other Ether window" with **Try again**.  
  The open window got `share-received` and asks to send them, or shows them on Home.
- `navigate-existing` would post the share into the open window, reloading it and dropping its connection.
- `focus-existing` would reuse the open window without loading anything: the `POST` is never made,
  and the shared files are lost, since `launchQueue` gets only the address.

**Android.** Chrome applies `launch_handler` to Trusted Web Activities only, not to installed web apps (WebAPKs),
and gives a share to the running app as a new intent that loads the share in its one window.  
The open page goes away, as with a reload, and nothing in the manifest can keep it:

- The shared files are stored before the app's page loads, so they are never lost,
  and the new page shows them on Home.
- `pagehide` sends `bye`, so the other device shows "Disconnected · 2 paused" at once (HC-06).
- The session's own resume takes over: Reconnect, or a code, pairs again;
  the Restore prompt asks, and the question about the shared files waits until it is answered;
  then the paused files resume from their saved pages (§7.4).
  Picked files that were being sent need picking again, as after any reload (PK-05).
- When the app's worker isn't registered yet (installed, never opened), Chrome loads the start address first
  and sends the share once the worker is active.

iPhone and iPad have no share target, so the app never looks for shared files there and shows nothing about them
(`Platform.takesSharedFiles` is false).

## Open with Ether (PK-10)

In Chrome and Edge on Windows, macOS, Linux and ChromeOS, the installed app is among the programs
that open a few common file types,
so the file manager's **Open with** hands photos, videos, PDFs and ZIP files to Ether.  
From then on they are shared files: they wait in the share inbox,
the window that holds the connection asks to send them,
and Home keeps them until a device connects ([Screens](Screens.md#shared-files)).

### Manifest

```json
"file_handlers": [
  {
    "action": "./?open=files",
    "accept": {
      "image/jpeg": [".jpg", ".jpeg"],
      "image/png": [".png"],
      "image/heic": [".heic"],
      "video/mp4": [".mp4"],
      "video/quicktime": [".mov"],
      "application/pdf": [".pdf"],
      "application/zip": [".zip"]
    },
    "launch_type": "single-client"
  }
]
```

- The list stays short on purpose: Ether sends any file, but every type here puts Ether in that type's Open with menu.  
  Any other file goes through the Files button.
- `action` is relative, like every address in the manifest, and its query tells the page why it opened.
- `single-client` gives all the files picked together to one window, so they go as one batch.
- `launch_handler` `navigate-new` applies here too: opening files opens a new window and leaves an open one alone.

### The page

There is no `POST` here: the browser opens `./?open=files` and hands the files to the page through `window.launchQueue`.  
`src/app/composition.ts` does it at start, before it asks for the Web Lock `ether-connection`:

1. `takeOpenLaunch()` (`sharing/shareLaunch.ts`) reads `?open=files` once and takes it out of the address,
   like `?share=`, so a reload doesn't wait for files again.
2. Only where `supportsFileHandling(info)` holds, the installed app on desktop with `window.launchQueue`,
   `storeOpenedFilesAsync` (`sharing/openedFiles.ts`) sets the launch queue's consumer and waits for the files,
   for 3 seconds at most; with none, the app starts as usual and says nothing.
3. It reads every file handle (a folder is left out) and stores the files in the share inbox, all of them or none,
   then posts `share-stored` to the service worker, which tells every window, as it does after a share.
4. The outcome goes where `?share=` goes: `received`, or `failed` when a file can't be read or storage is full.

The rest is the share's own path:

- **No Ether window open:** this window takes the Web Lock, starts the app,
  and Home shows the files, or the question asks to send them once a device connects.
- **An Ether window already open:** this new window finds the Web Lock taken
  and says "The shared files are in the other Ether window" with **Try again**.  
  The open window got `share-received` and asks to send them, or shows them on Home.
- **Storing failed:** "The shared files didn’t arrive" in either window.

| Platform | Ether in Open with |
| --- | --- |
| Windows, macOS, Linux and ChromeOS: Chrome and Edge (installed app) | Yes, from Chrome 102 |
| Android | No: Chrome opens no files with a web app |
| iPhone and iPad, any browser | No: Safari has no `file_handlers` |
| Firefox, desktop Safari | No |

The table follows Chromium's documentation, and a device has yet to confirm it.  
The browser asks once, the first time a file is opened with Ether, whether Ether may open such files.  
`npm run check:app` opens a second window at `./?open=files` beside a connected Ether,
with stand-ins for the installed app's display mode and its launch queue,
and sends the file it was handed once the open window asks.  
The file manager itself can't be driven from a script: install the app from Chrome on a computer,
then right-click a photo in the file manager and choose **Open with** → **Ether**.

## Checking it

1. `node scripts/build.mjs`, then `node scripts/serve.mjs` and open `http://127.0.0.1:5173/` (localhost counts as a secure context).
2. In the developer tools, Application → Service workers shows `sw.js` activated, and Cache storage shows `ether-<version>`  
   with every built file.
3. Turn the network off (Network → Offline) and reload: the app opens. `?debug=1` opens it with the log viewer.
4. Change any source file, build again and reload: the version at the bottom of Settings stays the old one  
   until **Update now** in the banner, after which it shows the new one and the old cache is gone.
5. Sharing: `npm run check:app` posts a form to `./share` from a browser page, as the share sheet does,
   with Ether open and connected, and with no Ether page open.  
   The share sheet itself can't be driven from a script: on a phone, install the app, share a photo from the Gallery
   and choose Ether; Cache storage then shows `ether.shared` with one entry per file.
