import { readCompoundStream, tryReadCompoundFile } from '../../media/office/compoundFile.js';
import { readDocFile } from '../../media/office/docReader.js';
import type { DocDocument, DocProblem } from '../../media/office/docReader.js';
import type { Translation } from '../localization/translationTypes.js';
import { readDocEncryption } from '../../media/office/encryption/docEncryption.js';
import { readPackageEncryption } from '../../media/office/encryption/officeEncryption.js';
import type { DocumentRequest } from './documentTypes.js';
import type { WordLibraries } from './docxHtml.js';
import { unlockOfficeFileAsync } from './officeUnlock.js';
import {
    NOT_WORD_TEXT,
    readDocxAsync,
    unreadable,
    WORD_OLD_FORMAT_TEXT,
    WORD_UNLOCK_OPTIONS,
    WORD_UNREADABLE_TEXT,
    WORD6_NOTE,
} from './wordContent.js';
import type { WordContent } from './wordContent.js';

// A Word file in an OLE compound file: a Word 97–2003 document, read by Ether's own reader, or a DOCX encrypted
// with a password. Either may ask for its password first. This module, with the compound-file reader it brings,
// loads only when such a file opens.

// What a Word 97–2003 file that can't be shown says.
const PROBLEM_TEXTS: Readonly<Record<DocProblem, Translation>> = Object.freeze({
    'encrypted': WORD_UNREADABLE_TEXT,
    'old-format': WORD_OLD_FORMAT_TEXT,
    'not-word': NOT_WORD_TEXT,
    'damaged': WORD_UNREADABLE_TEXT,
});

function blocksOf(document: DocDocument): WordContent {
    return {
        kind: 'blocks',
        blocks: document.blocks,
        ...(document.version === 'word6' ? { note: WORD6_NOTE } : {}),
    };
}

export async function readCompoundAsync(
    bytes: Uint8Array,
    request: DocumentRequest,
    libraries: WordLibraries,
): Promise<WordContent> {
    const container = tryReadCompoundFile(bytes);
    if (container == null) {
        throw unreadable(WORD_UNREADABLE_TEXT);
    }

    const packageEncryption = readPackageEncryption(container);
    if (packageEncryption != null) {
        const plain = await unlockOfficeFileAsync(packageEncryption, request, WORD_UNLOCK_OPTIONS);

        return readDocxAsync(plain, libraries);
    }

    const result = readDocFile(bytes);
    if (result.ok) {
        return blocksOf(result.document);
    }

    const wordDocument = readCompoundStream(container, 'WordDocument');
    if (result.problem !== 'encrypted' || wordDocument == null) {
        throw unreadable(PROBLEM_TEXTS[result.problem]);
    }

    const encryption = readDocEncryption({ bytes, container, wordDocument, isWord6: result.version === 'word6' });
    const unlocked = readDocFile(await unlockOfficeFileAsync(encryption, request, WORD_UNLOCK_OPTIONS));
    if (!unlocked.ok) {
        throw unreadable(PROBLEM_TEXTS[unlocked.problem]);
    }

    return blocksOf(unlocked.document);
}
