import { describe, expect, it } from 'vitest';
import { markedMarkdownConverter } from './markedMarkdownConverter.js';

// The Markdown converter on marked: GitHub-flavoured HTML, task boxes as the preview expects them, and HTML of the
// text passed on as it is, for the sanitiser.

describe('markedMarkdownConverter', () => {
    it('converts headings, emphasis, strikethrough and code blocks, the code escaped', async () => {
        // Arrange
        const markdown = '# Title\n\nSome **bold**, *italic* and ~~gone~~ words.\n\n```js\nif (a < b) {}\n```\n';

        // Act
        const html = await markedMarkdownConverter.convertToHtmlAsync(markdown);

        // Assert
        expect(html).toBe('<h1>Title</h1>\n'
            + '<p>Some <strong>bold</strong>, <em>italic</em> and <del>gone</del> words.</p>\n'
            + '<pre><code class="language-js">if (a &lt; b) {}\n</code></pre>\n');
    });

    it('converts a GitHub table, with its alignment', async () => {
        // Arrange
        const markdown = '| Name | Size |\n| :--- | ---: |\n| α | 3 |\n';

        // Act
        const html = await markedMarkdownConverter.convertToHtmlAsync(markdown);

        // Assert
        expect(html).toBe('<table>\n<thead>\n<tr>\n<th align="left">Name</th>\n<th align="right">Size</th>\n'
            + '</tr>\n</thead>\n<tbody><tr>\n<td align="left">α</td>\n<td align="right">3</td>\n</tr>\n'
            + '</tbody></table>\n');
    });

    it('gives each task its box, marked done when ticked', async () => {
        // Arrange
        const markdown = '- [x] Packed\n- [ ] Sent\n- Plain\n';

        // Act
        const html = await markedMarkdownConverter.convertToHtmlAsync(markdown);

        // Assert
        expect(html).toBe('<ul>\n'
            + '<li><span class="document-task-box document-task-done"></span>Packed</li>\n'
            + '<li><span class="document-task-box"></span>Sent</li>\n'
            + '<li>Plain</li>\n'
            + '</ul>\n');
    });

    it('links web addresses, and passes HTML in the text on as it is', async () => {
        // Arrange
        const markdown = 'See www.example.com.\n\n<div onclick="alert(1)">Raw <b>HTML</b></div>\n';

        // Act
        const html = await markedMarkdownConverter.convertToHtmlAsync(markdown);

        // Assert
        expect(html).toBe('<p>See <a href="http://www.example.com">www.example.com</a>.</p>\n'
            + '<div onclick="alert(1)">Raw <b>HTML</b></div>\n');
    });

    it('converts each text on its own, the same text the same way', async () => {
        // Act
        const first = await markedMarkdownConverter.convertToHtmlAsync('[a]: https://example.com\n\n[a]\n');
        const second = await markedMarkdownConverter.convertToHtmlAsync('[a]\n');
        const again = await markedMarkdownConverter.convertToHtmlAsync('[a]: https://example.com\n\n[a]\n');

        // Assert
        expect(first).toBe('<p><a href="https://example.com">a</a></p>\n');
        expect(second).toBe('<p>[a]</p>\n');
        expect(again).toBe(first);
    });
});
