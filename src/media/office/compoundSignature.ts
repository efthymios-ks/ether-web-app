// The first bytes of every OLE compound file (.doc, .xls, password-protected Office files). Checking them needs no
// compound-file library, so a DOCX, which never is one, opens without loading SheetJS.
const COMPOUND_SIGNATURE: readonly number[] = Object.freeze([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export function hasCompoundSignature(bytes: Uint8Array): boolean {
    return COMPOUND_SIGNATURE.every((byte, index) => bytes[index] === byte);
}
