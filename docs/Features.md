# Features

Ether sends files between two devices on the same Wi‑Fi, straight from one browser to the other.
This page lists what it does in plain words, with links to the documents that hold the details.
[How the parts talk](#how-the-parts-talk) shows the devices, the STUN servers and the relay hub at work.

## Pairing

- **Nearby devices.** Devices behind the same router that have Ether open show up on Home.
  Tap one to ask it, and the two pair once it accepts.
  It needs the internet, and the Find nearby devices setting turns it off.
  ([Nearby](Nearby.md), [Screens](Screens.md#nearby))
- **PIN.** A device can have a PIN of 4 to 8 digits, set or removed with a tap on PIN on Home.
  Whoever taps it types the PIN, and the right PIN connects at once, with no Accept on the other device.
  The PIN never leaves the device that set it,
  and after 5 wrong tries within 10 minutes that asker is turned away for a minute.
  ([Nearby](Nearby.md#pin))
- **Visible to.** Settings → Visible to decides who sees this device nearby:
  Everyone nearby (the default), Paired devices or No one,
  and, while it is one of the last two, Everyone for 10 minutes.
  Whatever it says, the device still sees the devices nearby and can ask them.
  ([Nearby](Nearby.md#who-sees-this-device))
- **Pair with a code.** For devices that don't show up nearby, one device shows a QR code,
  the other scans it and shows a reply, and the first device scans that.
  Without a camera, Copy code and Paste do the same with text.
  It needs no internet, only the Wi‑Fi, and it never asks for the PIN.
  A code works once and expires after 5 minutes.
  ([Screens](Screens.md#pair-with-a-code), [Network](Network.md#the-pairing-code))
- **Check code.** Once connected, both screens show the same four characters, such as "Check BXWU".
  If they differ, someone is in between: disconnect.
  ([Screens](Screens.md#peer-bar))
- **Reconnect.** When the link drops, the peer bar offers Reconnect.
  It asks the device at once when it is nearby, or waits for it to show up and asks it then,
  and the session carries on where it stopped. Use a code is there too.
  ([Screens](Screens.md#peer-bar))
- **Device name.** Each device gets a name such as "Swift Perseus", an adjective and a Greek hero or god.
  Tap it on Home to change it.
  ([Settings and logs](AdminAndLogs.md#rename-sheet-dn-02))

## Encryption in transit

Files are encrypted from one device to the other, so on a public or shared Wi‑Fi nobody else can read them.

- **An encrypted, direct link.** Files and every message between the two devices travel over WebRTC,
  which always encrypts with DTLS.
  The link runs straight between the devices on the local network, with no server in the middle.
  ([Requirements](Requirements.md#14-security-and-privacy))
- **The key's fingerprint in the code.** Each pairing code carries the fingerprint of its device's encryption key,
  so only the device that holds the matching key can complete the connection.
  ([Network](Network.md#the-pairing-code))
- **The check code against a man in the middle.** The check code is made from both devices' fingerprints.
  Anyone who gets between them, for example with a photo of a QR code, has other keys,
  so the two screens show different codes.
  ([Requirements](Requirements.md#14-security-and-privacy))
- **Nearby requests sealed for one device.** A pairing request and its answer cross the relays sealed
  for the one device they are meant for, with a key only the two devices can work out,
  so neither the relays nor other devices in the room can read them.
  ([Nearby](Nearby.md#messages))
- **Only encrypted messages through the relay.** The relay passes presence, requests and answers, all encrypted,
  and never a file.
  Presence is encrypted with a key made from the public address, though,
  so anyone who knows or guesses that address can read device names and types.
  ([Nearby](Nearby.md#privacy))
- **HTTPS for the page.** The app is served from GitHub Pages over HTTPS, with a strict Content Security Policy,
  and loads scripts and fonts from its own site only.
  ([Overview](Overview.md), [Requirements](Requirements.md#14-security-and-privacy))
- **Not encrypted at rest, by design.** Files and history stored on a device sit in the browser's storage
  as they are, not encrypted.
  Settings → Storage → **Clear all data…** removes them.
  ([Requirements](Requirements.md#14-security-and-privacy))

## How the parts talk

The STUN servers and the relay hub only help two devices find each other.
STUN tells each device its public address, and nothing else:
Ether asks Cloudflare's and Google's servers at once and takes the address most of them agree on.
The relay hub is Ether's own relay on Cloudflare, with public Nostr relays as a backup,
and every message goes to all of them.
Pairing with a code needs neither, and the files always go straight from one device to the other.

```mermaid
sequenceDiagram
    participant D1 as Device 1
    participant STUN as STUN servers
    participant Relay as Relay hub
    participant D2 as Device 2
    alt Nearby devices, the default
        D1->>STUN: What is my public address?
        STUN-->>D1: Your public IPv4 address
        D2->>STUN: What is my public address?
        STUN-->>D2: The same address, as both are behind one router
        Note over D1,D2: The room name is a hash of that address, so both join the same room
        D1->>Relay: Join the room, with presence encrypted by the room key
        D2->>Relay: Join the room, with presence encrypted by the room key
        Relay-->>D1: Presence of Device 2
        Relay-->>D2: Presence of Device 1
        D1->>Relay: Pairing request with the offer code, sealed for Device 2 only
        Relay-->>D2: The sealed request
        alt Device 2 has a PIN
            Note over D2: The right PIN in the request accepts it at once
        else No PIN
            D2->>D2: The person taps Accept
        end
        D2->>Relay: Accept with the answer code, sealed for Device 1 only
        Relay-->>D1: The sealed answer
    else Pair with a code, with no STUN and no relay
        D1-->>D2: The code, as a QR code to scan or text to paste
        D2-->>D1: The reply, as a QR code to scan or text to paste
        Note over D1,D2: The codes move by camera or clipboard, never over a network
    end
    rect rgba(128, 128, 128, 0.15)
        D1->>D2: Direct WebRTC link on the local network, encrypted with DTLS
        Note over D1,D2: Both screens show the same check code, made from both key fingerprints
        loop Every page of every file, in either direction
            D1->>D2: The page, then its SHA-256
            D2-->>D1: Acknowledged once its hash matched and it was saved
        end
        Note over D1,D2: Files never pass through the relay hub or any server
    end
```

## Sending and receiving

- **Pickers.** Thin buttons above the session's list offer Photos & videos, Files and Folder on phones,
  and Files and Folder on desktop; a folder keeps its paths.
  iPhone and iPad have Folder from iOS 18.4, the first that picks folders.
  Chrome 131 on Android, and every browser built on Chromium 131 there, has no Folder, since it crashes
  when a folder is picked.
  They stay while files move, so more can be sent at any time, and thousands of files can go in one batch.
  ([Screens](Screens.md#picker-buttons))
- **Share into Ether.** On Android, on ChromeOS and in Edge on Windows,
  the installed app shows up in the system's share sheet.
  Shared files ask to go to the connected device, or wait on Home until one connects,
  and are deleted after 24 hours if not sent.
  iPhone, iPad and Chrome on Windows, macOS and Linux have no share target.
  ([Offline](Offline.md#share-into-ether-pk-07-to-pk-09), [Screens](Screens.md#shared-files))
- **Open with Ether.** In Chrome and Edge on a computer, the installed app is among the programs
  that open photos, videos, PDFs and ZIP files, so the file manager's Open with hands them to Ether.
  They then behave as shared files.
  ([Offline](Offline.md#open-with-ether-pk-10))
- **Metadata kept.** Files are sent byte for byte, so the date taken, the location and the camera stay inside them.
  ([Media](Media.md))
- **Sounds.** One soft chime, Halo, when something needs you: a pairing request, files offered,
  the other device's answer, a finished transfer or a failure. Never for your own taps, at most once a second,
  and only after the first tap on the page, as browsers require; the iPhone's silent switch mutes it.
  Settings → Sounds turns it off.
- **Ask before receiving.** On by default, so each batch asks first,
  for example "Pixel 8 wants to send you 24 items", with its size and the free space.
  With it off, files from the connected device arrive without asking.
  ([Screens](Screens.md#receive-dialog))
- **Accept what fits.** When a batch is bigger than the free space,
  the dialog also offers Accept what fits, which takes the files in order as far as the space goes.
  ([Screens](Screens.md#receive-dialog))
- **Progress.** While files move, each row of the list shows its own bar and percent,
  and the Total progress floats at the bottom left as a small ring with the percent inside.
  A tap opens it with the elapsed time, the bytes and speed, and the time left, beside Stop, Resume or Done.
  ([Screens](Screens.md#total-progress))
- **Screen kept on.** Ether keeps the screen on while connected,
  and asks iPhone users to keep the app open until a transfer is done.
  ([Screens](Screens.md#notices))

## Checks, Stop and Resume

- **Pages with hashes.** Files move in pages, 1 MiB each by default.
  The receiver checks each page's SHA-256 and saves the page before it acknowledges it,
  and a page that arrives damaged is sent again.
  ([Client](Client.md#one-file))
- **Whole-file check.** Once the last page is in, the whole file is checked against a hash over all its pages.
  A mismatch starts the file again once, then marks it failed.
  ([Client](Client.md#one-file))
- **Checked again on the way out.** Opening a received file checks every stored page against its hash first,
  and a copy that no longer matches says Damaged and is never put in a ZIP.
  Each file in a ZIP carries the CRC-32 worked out as it arrived, so the unzip tool checks it too.
  ([Client](Client.md#getreceivedfileasync), [Screens](Screens.md#damaged-copies))
- **Stop keeps what arrived.** Stop halts the files on both devices and keeps what arrived.
  Resume, on the Total progress or in a file's ⋯, continues from the last saved page.
  A file's Cancel or Delete partial throws it away instead, after asking.
  ([Screens](Screens.md#total-progress), [UI plan](UiPlan.md#10-decision-log))
- **Resumes after anything.** After a dropped link, a locked iPhone or a reload,
  each unfinished file continues from its saved pages once the devices pair again.
  A resume always sends the last saved page again, so a page cut off while it was being saved is healed.
  ([Client](Client.md#resume-74))
- **Pick a file again.** After a reload the sending page no longer holds the files,
  so unfinished ones read Needs picking again in the list, and their ⋯ says, for example,
  "Pick IMG_2231.MOV again to resume from page 1312 of 2048 (64%)." with Pick file again.
  Picking the same file again, alone or among others, continues it from the receiver's saved pages.
  ([Screens](Screens.md#list-rows))
- **Nothing sent twice.** Sending files the other device already has skips them after a whole-file hash check,
  and they show "Skipped · already on Pixel 8".
  ([Screens](Screens.md#skipped-files))

## Sessions and history

- **One session per pair of devices.** Each pair of devices has a session that survives reconnects,
  with everything sent and received and every unfinished file.
  ([Client](Client.md#restore-prompt))
- **Restore or start fresh.** Connecting again to a device whose session holds files asks on both devices.
  Restore lets transfers carry on once both chose it,
  and Start fresh clears the history with that device on both.
  ([Screens](Screens.md#restore-prompt))
- **Previous sessions.** The clock in the header opens a drawer with every paired device, last connected first,
  tagged Nearby or with its unfinished files.
  Tap one to connect again, or clear its session with the bin.
  ([Screens](Screens.md#previous-sessions))
- **Unfinished files from other devices.** When a device comes back as a new device,
  for example after its data was cleared, the session offers to send it the files that were left unfinished.
  ([Screens](Screens.md#picker-buttons))

## The session's list

- **One list.** Every file of the session, received and sent, shows in one list,
  each row with a small arrow before its size: green down for received, accent up for sent.
  ([Screens](Screens.md#the-list))
- **Search.** Looks in names and folders, whatever the case and the accents.
  Greek drops its tonos and dialytika and reads final ς as σ, so "αθηναι" finds "Αθηναίισσα.mp3".
  ([Screens](Screens.md#search))
- **View & filter.** One sheet shows all the files or only the received or the sent ones,
  groups them by day, month (the default) or year, shows them as a list or as tiles,
  and filters them by type and status.
  A dot on its button and a "Filtered: … Clear" line say when anything is filtered.
  ([Screens](Screens.md#the-list))
- **Selection.** Select picks received files one by one, a whole day, month or year, a range, or all of them shown,
  for Download ZIP or Delete; sent files stay out of it.
  ([Screens](Screens.md#selection))
- **ZIP download.** Received files leave the app as one ZIP of the picked files,
  or of every file not downloaded yet with New in one tap,
  which keeps each file's modified date, and its date taken as the created date where the unzip tool reads it.
  It is named by the local date and time, such as `ether_20261203_0744.zip`, so it sorts by date.
  Nothing downloads or is deleted by itself.
  ([Screens](Screens.md#download-new), [Screens](Screens.md#saving), [Media](Media.md#dates-in-the-zip))

## Viewing files

- **Photos.** JPEG, PNG (animated too), GIF, WebP, BMP, icons and SVG open full size in every browser,
  and so does TIFF, through Ether's own reader where the browser has none.
  AVIF, HEIC and HEIF (iPhone photos), JPEG XL and JPEG 2000 open where the browser decodes them,
  HEIC in Safari for one; elsewhere they show their icon.
  ([Media](Media.md#previews))
- **Videos.** MP4, QuickTime `.mov` (what iPhones and most cameras record), WebM, Matroska `.mkv`, Ogg and 3GPP
  play with the browser's controls, only on a tap, wherever the browser has the codec inside:
  H.264 plays everywhere, and HEVC, which newer iPhones record, in Safari and on devices that decode it.
  MPEG and transport streams (`.mpg`, `.mts`) play only where the browser says it can,
  and AVI, WMV and Flash video never do.
  ([Media](Media.md#previews))
- **Songs.** MP3, M4A and AAC, WAV, FLAC, Ogg and Opus, and WebM audio play where the browser has them,
  as Chrome, Edge and Firefox do; AIFF and CAF play in Safari, and WMA and MIDI show their icon.
  A video or song whose codec the browser lacks shows its icon with "This browser can’t play this format.",
  never a broken player.
  ([Media](Media.md#previews))
- **Documents.** Text (notes, CSV, JSON, subtitles, code), PDFs, Word documents (`.docx`, `.doc`)
  and Excel workbooks (`.xlsx`, `.xls`) open in the viewer, with nothing uploaded.
  Password-protected ones ask for the password, which is never stored, logged or sent.  
  Markdown and HTML files open formatted, with a Raw | Preview switch for their source;
  a web page shows its content, never its scripts, styles or anything from the web.
  ([Media](Media.md#documents), [Media](Media.md#markdown-and-html), [Media](Media.md#passwords))
- **File icons.** A file without a thumbnail shows its kind's icon, the same everywhere:
  audio, documents, archives, or a plain page for anything else.
  ([Screens](Screens.md#file-icons))
- **Details.** A file's Details show its size, dates, date taken, camera, length and tags.
  A place in a photo opens in Google Maps, only on a tap.
  ([Screens](Screens.md#file-details))

## Offline and install

- **Installable.** Ether installs as an app: an Install button on Android and in desktop Chrome and Edge,
  and Share → Add to Home Screen on iPhone and iPad.
  ([Offline](Offline.md#install-pw-05))
- **Offline.** After the first visit, a service worker keeps every file of the app,
  so it opens with no internet, the document readers and the licences included.
  Pairing with a code still works on a Wi‑Fi without internet.
  ([Offline](Offline.md))
- **Updates.** A new version shows "An update is ready." with Update now,
  and the page never reloads during a transfer.
  ([Offline](Offline.md#updates-pw-03))
- **iPhone and iPad.** Use the installed app: Safari and the Home Screen app keep separate history,
  and Safari may delete stored data after 7 days without a visit.
  The system Camera opens Safari, and the link drops when the screen locks,
  so keep the app open until a transfer is done.
  ([Screens](Screens.md#platforms))

## Privacy

- **No telemetry, no accounts.** Ether has no analytics, no third-party scripts or fonts, and no sign-in.
  A device is known by a random ID made on it.
  Ether's own relay is set up with Wrangler's telemetry off.
  ([Requirements](Requirements.md#14-security-and-privacy), [relay](../relay/README.md#telemetry))
- **The servers it talks to.** Once loaded, the page talks to no server but the STUN servers and relays
  that find nearby devices, and with Find nearby devices off, not even to them.
  Google Maps opens only when a location is tapped.
  ([Overview](Overview.md), [Nearby](Nearby.md#privacy))
- **What the relay sees.** The public address of the connection, the page's origin, the room name,
  when and how big each message is, and a key made for that page load.
  Visible to Paired devices or No one keeps the device's name and type from the room.
  ([Nearby](Nearby.md#privacy))
- **What never reaches a server.** Sessions, settings, files and history are kept on the device,
  and never reach the relay or any server.
  The PIN doesn't reach the other device either.
  ([Nearby](Nearby.md#privacy))

## Languages

Ether speaks English and Greek, chosen from the flag in the header.
Its menu names each language in its own words, English and Ελληνικά, beside its flag.
Each language is one JSON file of whole sentences, applied to the page through data attributes,
so every sentence is translated as a whole and Greek keeps its own word order.
([Screens](Screens.md#header), [Languages](Screens.md#languages))

## Open-source licences

Settings → **Open-source licenses** lists every package the app ships,
with its version, its licence and the full text, offline too.
Nothing is shipped under the GPL.
([Screens](Screens.md#settings), [README](../README.md#licence))

## Measuring speed

- **On your own devices.** Add `?debug=1` to the address on both devices, for example
  `https://efthymios-ks.github.io/ether-web-app/?debug=1`, or the address `Start-Debug.ps1 -Tunnel` prints.
  The log viewer opens with the page. Pair, then send one large file, such as a video of a few hundred MB.
- **What to read.** Once a second the sender logs the file's rate, as in "IMG_2231.MOV 1340/2048 (65.4%) 28.0 MiB/s".
  The sender logs each page's "ack … ms", and the receiver each page's "saved … ms".
  The accept line says what the two devices agreed on, as in "pageSize=1 MiB inFlight=4".
- **Fair runs.** Use the same Wi‑Fi each time, 5 GHz if the router has it, with nothing else uploading.
  Run each case three times and take the middle result.
  The link is always direct between the devices: pairing codes carry only their addresses on the local network.
- **One computer.** `npm run check:speed` pairs two browsers on this computer and prints the same numbers,
  to compare two versions of Ether. `-- --speed-receiver-cpu=4` makes the receiver four times slower, like a phone.
  ([Requirements](Requirements.md), TR-13)

## Limits

- **Same Wi‑Fi only.** The devices must reach each other on the local network.
  There is no TURN relay, so nothing goes across the internet,
  and guest Wi‑Fi that keeps devices apart, or a VPN, can block the link.
  ([Requirements](Requirements.md#3-pairing-and-handshake))
- **Files only.** There is no text sending: text or a link shared into Ether is left out.
- **No server storage.** No server keeps anything: files exist only on the two devices, so both must be open at once.
  Received files stay in that browser's storage until they are deleted there, and leave it only as a ZIP.
- **Browser storage limits.** Received files fill the browser's storage quota.
  A full store pauses a file as Storage full and keeps its pages, and Settings → Storage shows what is used and free.
  ([Offline](Offline.md#storage-persistence-pw-06-to-pw-08))
- **One device at a time.** A page connects to one other device at a time.
  ([Requirements](Requirements.md#4-connection-health))
- **Nearby devices need the internet.** They also need the same public address,
  so a VPN or a router with two connections can keep them apart, and strangers behind the same address can show up.
  Pairing with a code works in every case.
  ([Nearby](Nearby.md#limits))
- **Previews where the browser can.** Ether ships no audio or video codecs,
  so HEIC photos and HEVC videos preview only where the browser has them, as in Safari.
  ([Media](Media.md#previews))
