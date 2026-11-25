import { describe, expect, it } from 'vitest';
import { findEnglishText, stringLiterals } from './englishText.mjs';

function texts(source) {
    return findEnglishText(source).map(finding => finding.text);
}

describe('findEnglishText', () => {
    it('flags English handed to the page: text options, attributes, textContent, toasts and dialogs', () => {
        // Arrange
        const source = [
            "h('button', { text: 'Cancel' });",
            "h('button', { attrs: { 'aria-label': 'Close' } });",
            "status.textContent = 'none';",
            "button.setAttribute('title', 'Remove');",
            "dialogs.toast('Saved.');",
            "await dialogs.confirmAsync({ title: 'Clear?', message: 'Gone for good.' });",
        ].join('\n');

        // Act & Assert
        expect(texts(source)).toEqual(['Cancel', 'Close', 'none', 'Remove', 'Saved.', 'Clear?', 'Gone for good.']);
    });

    it('flags a literal that reads as a sentence wherever it is', () => {
        // Arrange
        const source = "const PAUSED = 'Nearby search is paused.';";

        // Act
        const findings = findEnglishText(source);

        // Assert
        expect(findings.map(finding => finding.reason)).toEqual(['reads as a sentence']);
    });

    it('leaves keys, attribute names, the brand, symbols, logs, errors and comments alone', () => {
        // Arrange
        const source = [
            "h('button', { translation: 'common.cancel', text: 'Ether' });",
            "h('span', { text: ' · ', attrs: { 'aria-label': 'settings.close' } });",
            "logger.info('app', 'PIN removed');",
            "throw new Error('Licenses could not load');",
            "// A comment says 'Pair with a code' here.",
            "/* And 'Another one' here. */",
            "const value = 'data-translations-title';",
        ].join('\n');

        // Act & Assert
        expect(texts(source)).toEqual([]);
    });

    it('reads past regular expressions and template literals', () => {
        // Arrange
        const source = [
            "const quoted = /['\"`]/g;",
            'const line = `Sent ${count} files`;',
        ].join('\n');

        // Act
        const literals = stringLiterals(source).map(literal => literal.value);

        // Assert
        expect(literals).toEqual(['Sent {} files']);
        expect(texts(source)).toEqual(['Sent {} files']);
    });
});
