import { describe, expect, it } from 'vitest';
import { qrcodeGeneratorEncoder } from './qrcodeGeneratorEncoder.js';

// The QR encoder on qrcode-generator: the smallest version that holds the segments, in the modes they ask for.

describe('qrcodeGeneratorEncoder', () => {
    it('picks the smallest version, which alphanumeric mode keeps lower than bytes', () => {
        // Arrange
        const code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

        // Act
        const alphanumeric = qrcodeGeneratorEncoder.encode([{ mode: 'Alphanumeric', data: code }], 'M');
        const bytes = qrcodeGeneratorEncoder.encode([{ mode: 'Byte', data: code }], 'M');

        // Assert
        expect(alphanumeric.version).toBeLessThan(bytes.version);
        expect(alphanumeric.size).toBe(alphanumeric.version * 4 + 17);
    });

    it('needs a higher version for a higher error correction level', () => {
        // Act
        const versions = (['L', 'H'] as const).map(level => (
            qrcodeGeneratorEncoder.encode([{ mode: 'Byte', data: 'https://example.com/' }], level).version
        ));

        // Assert
        expect(versions[0]).toBeLessThan(versions[1] ?? 0);
    });

    it('throws when the segments fit no version', () => {
        // Arrange
        const segments = [{ mode: 'Byte', data: 'x'.repeat(3000) }] as const;

        // Act
        const encode = (): unknown => qrcodeGeneratorEncoder.encode(segments, 'M');

        // Assert
        expect(encode).toThrow();
    });
});
