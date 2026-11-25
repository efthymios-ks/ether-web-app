# SheetJS Community Edition (vendored)

Ether reads Excel workbooks (`.xlsx`, `.xlsm`, `.xlsb`, `.xls` and their templates) with SheetJS Community Edition (Apache-2.0),
and uses its compound-file reader for Word 97–2003 documents and password-protected Office files.  
It is installed from the committed tarball `vendor/sheetjs/xlsx-latest.tgz`,
not from the npm registry.

## Why not npm

- `xlsx@0.18.5`, the last version on the public npm registry, has a high-severity advisory.
- The SheetJS team publishes Community Edition from <https://cdn.sheetjs.com>,
  which is the canonical source.

## How it is wired

`package.json` declares `"xlsx": "file:vendor/sheetjs/xlsx-latest.tgz"`,
so a normal `npm install` or `npm ci` installs it into `node_modules/xlsx`.  
`src/media/office/workbookReader.ts` and `src/media/office/compoundFile.ts` import `xlsx`,
and esbuild bundles it into a chunk of its own that loads the first time a workbook or a Word 97–2003 document opens;
nothing is fetched from SheetJS at run time.  
Its licence reaches `licenses.txt` and the Open-source licenses dialog through `scripts/thirdPartyNotices.mjs`, like every bundled package.

The tarball is the same file Nib Studio vendors (SheetJS 0.20.3,
SHA-256 `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`).

## How to refresh

```powershell
Invoke-WebRequest -Uri 'https://cdn.sheetjs.com/xlsx-latest/xlsx-latest.tgz' -OutFile .\vendor\sheetjs\xlsx-latest.tgz
npm install --ignore-scripts
```

Then run `npm test` and `npm run check:app`, and commit the new tarball together with `package-lock.json`.
