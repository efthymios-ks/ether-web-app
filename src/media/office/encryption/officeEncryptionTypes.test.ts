import { describe, expect, it } from 'vitest';
import { unsupportedEncryption } from './officeEncryptionTypes.js';

describe('unsupportedEncryption', () => {
    it('describes encryption that can’t be opened here, with its scheme and the reason', () => {
        // Act
        const encryption = unsupportedEncryption('Information Rights Management', 'Only Office can open it.');

        // Assert
        expect(encryption).toEqual({
            kind: 'unsupported',
            scheme: 'Information Rights Management',
            reason: 'Only Office can open it.',
        });
    });
});
