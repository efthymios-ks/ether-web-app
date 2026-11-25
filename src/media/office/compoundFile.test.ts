import { describe, expect, it } from 'vitest';
import {
    hasCompoundStream,
    readCompoundStream,
    rewriteCompoundFile,
    tryReadCompoundFile,
} from './compoundFile.js';
import { hasCompoundSignature } from './compoundSignature.js';
import { buildCompoundFile, streamOf } from './testing/compoundFixtures.js';

describe('hasCompoundSignature', () => {
    it('tells a compound file by its first eight bytes', () => {
        // Act & Assert
        expect(hasCompoundSignature(buildCompoundFile({ WordDocument: Uint8Array.of(1) }))).toBe(true);
        expect(hasCompoundSignature(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe(true);
    });

    it('turns down other bytes, and bytes cut short before the signature ends', () => {
        // Act & Assert
        expect(hasCompoundSignature(Uint8Array.of(0x50, 0x4b, 0x03, 0x04))).toBe(false);
        expect(hasCompoundSignature(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).toBe(false);
        expect(hasCompoundSignature(new Uint8Array())).toBe(false);
    });
});

describe('tryReadCompoundFile', () => {
    it('reads a compound file and its streams', () => {
        // Arrange
        const bytes = buildCompoundFile({ WordDocument: Uint8Array.of(7, 8) });

        // Act
        const container = tryReadCompoundFile(bytes);

        // Assert
        expect(container).toBeDefined();
        expect(hasCompoundStream(container!, 'WordDocument')).toBe(true);
        expect(hasCompoundStream(container!, 'Workbook')).toBe(false);
        expect(readCompoundStream(container!, 'WordDocument')).toEqual(Uint8Array.of(7, 8));
        expect(readCompoundStream(container!, 'Workbook')).toBeUndefined();
    });

    it('gives undefined for bytes that are no readable compound file', () => {
        // Arrange
        const signatureOnly = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);

        // Act & Assert
        expect(tryReadCompoundFile(signatureOnly)).toBeUndefined();
        expect(tryReadCompoundFile(new TextEncoder().encode('Plain text, not Office.'))).toBeUndefined();
    });
});

describe('rewriteCompoundFile', () => {
    it('replaces streams and removes the ones given as undefined', () => {
        // Arrange
        const bytes = buildCompoundFile({ Workbook: Uint8Array.of(1, 2, 3), encryption: Uint8Array.of(9) });

        // Act
        const rewritten = rewriteCompoundFile(bytes, new Map([
            ['Workbook', Uint8Array.of(4, 5, 6, 7)],
            ['encryption', undefined],
        ]));

        // Assert
        expect(streamOf(rewritten, 'Workbook')).toEqual(Uint8Array.of(4, 5, 6, 7));
        expect(hasCompoundStream(tryReadCompoundFile(rewritten)!, 'encryption')).toBe(false);
    });
});
