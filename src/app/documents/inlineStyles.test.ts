import { describe, expect, it } from 'vitest';
import { removeInlineStyles } from './inlineStyles.js';

// A page's own styles taken out of its HTML before it is parsed, read as the HTML tokenizer reads it: every style
// attribute and <style> element goes, and everything else stays as it is written.

describe('removeInlineStyles', () => {
    it('takes out a style attribute however it is written', () => {
        // Arrange
        const tags = [
            '<p style="color: red">A</p>',
            '<p STYLE=\'color: red\' class="x">B</p>',
            '<p title="x" style = "color: red" class=y>C</p>',
            '<p style=color:red>D</p>',
            '<p style>E</p>',
            '<p/style="color: red">F</p>',
            '<p title="a > b" style="color: red">G</p>',
            '<br style="clear: both"/>',
        ];

        // Act
        const results = tags.map(removeInlineStyles);

        // Assert
        expect(results).toEqual([
            '<p >A</p>',
            '<p  class="x">B</p>',
            '<p title="x"  class=y>C</p>',
            '<p >D</p>',
            '<p >E</p>',
            '<p/>F</p>',
            '<p title="a > b" >G</p>',
            '<br />',
        ]);
    });

    it('takes out <style> elements with what they hold', () => {
        // Arrange
        const html = '<head><style>p { color: red }</style><STYLE media="print">a { b: c }</style ></head>'
            + '<p>Kept</p><style>left open';

        // Act
        const result = removeInlineStyles(html);

        // Assert
        expect(result).toBe('<head></head><p>Kept</p>');
    });

    it('leaves text, comments, attribute values and the text of script-like elements as they are', () => {
        // Arrange
        const html = 'a < b and style="x" &lt;p style="x"&gt; <!-- <p style="x"> --> <!--> '
            + '<p title=\'style="x"\' data-note="<style>">T</p>'
            + '<textarea><p style="x"></textarea><title><style></title>'
            + '<script>if (a < b) { html = \'<p style="x">\'; }</script>'
            + '<!doctype html><?xml version="1.0"?>';

        // Act
        const result = removeInlineStyles(html);

        // Assert
        expect(result).toBe(html);
    });

    it('treats everything after <plaintext> as text', () => {
        // Act & Assert
        expect(removeInlineStyles('<p style="x">A</p><plaintext><p style="y">'))
            .toBe('<p >A</p><plaintext><p style="y">');
    });
});
