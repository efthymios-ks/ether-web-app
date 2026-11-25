import { hasCompoundStream, readCompoundStream, tryReadCompoundFile } from '../compoundFile.js';
import type { CompoundFile } from '../compoundFile.js';
import { hasCompoundSignature } from '../compoundSignature.js';
import { unlockAgilePackageAsync } from './agileEncryption.js';
import { readEncryptionInfo } from './encryptionInfo.js';
import { unsupportedEncryption } from './officeEncryptionTypes.js';
import type { OfficeEncryption } from './officeEncryptionTypes.js';
import { unlockStandardPackageAsync } from './standardEncryption.js';
import { readXlsEncryption } from './xlsEncryption.js';

// How a password-protected Office file opens: an OOXML package (DOCX, XLSX…) wrapped in a compound file, or an
// Excel 97–2003 workbook with a password. Word 97–2003 documents are in docEncryption.ts.

// The password Excel tries by itself before asking, which it uses for workbooks protected only against changes.
export const EXCEL_DEFAULT_PASSWORD = 'VelvetSweatshop';

const RIGHTS_MANAGEMENT_PATH = /DRMEncrypted|\u0009DRMContent/;

// Whether the bytes start as a ZIP file, as every OOXML package does.
export function isZip(bytes: Uint8Array): boolean {
    return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

// The encryption of an OOXML file wrapped in a compound file, or of a file under rights management; undefined
// when the compound file holds neither.
export function readPackageEncryption(container: CompoundFile): OfficeEncryption | undefined {
    if (container.paths.some(path => RIGHTS_MANAGEMENT_PATH.test(path))) {
        return unsupportedEncryption(
            'Information Rights Management',
            'It is protected with Information Rights Management, which only Office can open.',
        );
    }

    const encryptedPackage = readCompoundStream(container, 'EncryptedPackage');
    if (encryptedPackage == null) {
        return undefined;
    }

    const infoBytes = readCompoundStream(container, 'EncryptionInfo');
    if (infoBytes == null) {
        return unsupportedEncryption(
            'Unknown encryption',
            'Its encryption details are missing, so it can’t be decrypted.',
        );
    }

    const info = readEncryptionInfo(infoBytes);
    if (info.kind === 'unsupported') {
        return unsupportedEncryption(info.scheme, info.reason);
    }

    const unlockAsync = (password: string): Promise<Uint8Array | undefined> => {
        if (info.kind === 'agile') {
            const input = { keyData: info.keyData, passwordKey: info.passwordKey, encryptedPackage };

            return unlockAgilePackageAsync(input, password);
        }

        return unlockStandardPackageAsync({ header: info.header, encryptedPackage }, password);
    };

    return {
        kind: 'password',
        scheme: info.scheme,
        unlockAsync: async password => requirePackage(await unlockAsync(password)),
    };
}

// A password that passes the verifier but gives no ZIP package means the encrypted data is damaged.
function requirePackage(plain: Uint8Array | undefined): Uint8Array | undefined {
    if (plain != null && !isZip(plain)) {
        throw new Error('It decrypted to something other than an Office package, so its encrypted data is damaged.');
    }

    return plain;
}

// The encryption of a workbook: an encrypted XLSX, or an Excel 97–2003 workbook with a password; undefined when
// it has none.
export function readWorkbookEncryption(bytes: Uint8Array): OfficeEncryption | undefined {
    const container = hasCompoundSignature(bytes) ? tryReadCompoundFile(bytes) : undefined;
    if (container == null) {
        return undefined;
    }

    const packageEncryption = readPackageEncryption(container);
    if (packageEncryption != null) {
        return packageEncryption;
    }

    const isWorkbook = hasCompoundStream(container, 'Workbook') || hasCompoundStream(container, 'Book');

    return isWorkbook ? readXlsEncryption(bytes, container) : undefined;
}
