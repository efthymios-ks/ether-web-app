import { describe, expect, it } from 'vitest';
import { childElement, decodeXmlEntities, readXmlElements } from './encryptionXml.js';

describe('readXmlElements', () => {
    it('reads nested elements and their attributes, skipping the declaration, comments and text', () => {
        // Arrange
        const xml = [
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
            '<!-- written by a test -->',
            '<encryption xmlns="urn:e" xmlns:p="urn:p">',
            '  <keyData saltValue="AAEC" keyBits=\'256\'/>',
            '  <keyEncryptors>text<keyEncryptor uri="urn:password"><p:encryptedKey spinCount="10"/></keyEncryptor>',
            '  </keyEncryptors>',
            '</encryption>',
        ].join('\n');

        // Act
        const root = readXmlElements(xml);

        // Assert
        expect(root?.localName).toBe('encryption');
        expect(childElement(root!, 'keyData')?.attributes.get('keyBits')).toBe('256');
        const encryptor = childElement(childElement(root!, 'keyEncryptors')!, 'keyEncryptor');
        expect(encryptor?.attributes.get('uri')).toBe('urn:password');
        const encryptedKey = childElement(encryptor!, 'encryptedKey');
        expect(encryptedKey?.name).toBe('p:encryptedKey');
        expect(encryptedKey?.attributes.get('spinCount')).toBe('10');
    });

    it('decodes the entities in attribute values', () => {
        // Act
        const root = readXmlElements('<a title="1 &lt; 2 &amp;&amp; &quot;x&quot; &apos;y&apos; &#65;&#x42;"/>');

        // Assert
        expect(root?.attributes.get('title')).toBe('1 < 2 && "x" \'y\' AB');
    });

    it('gives undefined for text whose elements don’t nest', () => {
        // Act & Assert
        expect(readXmlElements('<encryption')).toBeUndefined();
        expect(readXmlElements('<a><b></a></b>')).toBeUndefined();
        expect(readXmlElements('<a>')).toBeUndefined();
        expect(readXmlElements('<a/><b/>')).toBeUndefined();
        expect(readXmlElements('<a><!-- open')).toBeUndefined();
        expect(readXmlElements('no markup at all')).toBeUndefined();
    });
});

describe('decodeXmlEntities', () => {
    it('leaves entities it doesn’t know as written', () => {
        // Act & Assert
        expect(decodeXmlEntities('&nbsp; &amp; &#xFFFFFFF;')).toBe('&nbsp; & &#xFFFFFFF;');
    });
});
