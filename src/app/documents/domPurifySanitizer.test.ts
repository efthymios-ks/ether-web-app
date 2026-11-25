import { describe, expect, it } from 'vitest';
import { domPurifySanitizer } from './domPurifySanitizer.js';
import type { SanitizePolicy } from './htmlSanitizer.js';

// The HTML sanitiser on DOMPurify: it keeps what the policy allows and nothing else.

const POLICY: SanitizePolicy = Object.freeze({
    allowedTags: ['p', 'a', 'em'],
    allowedAttributes: ['href', 'title'],
    droppedTags: ['style', 'script'],
    forbiddenAttributes: ['title'],
});

function holder(fragment: DocumentFragment): HTMLElement {
    const element = document.createElement('div');
    element.append(fragment);

    return element;
}

describe('domPurifySanitizer', () => {
    it('keeps the allowed elements and attributes, and the content of other elements', () => {
        // Arrange
        const html = '<p class="x" onclick="alert(1)"><em>Hello</em> <span>there</span></p><a href="#top">Top</a>';

        // Act
        const fragment = domPurifySanitizer.sanitize(html, POLICY);

        // Assert
        expect(fragment).toBeInstanceOf(DocumentFragment);
        expect(holder(fragment).innerHTML).toBe('<p><em>Hello</em> there</p><a href="#top">Top</a>');
    });

    it('drops the dropped elements with what they hold, and the forbidden attributes', () => {
        // Arrange
        // One dropped element a page: happy-dom, unlike browsers, skips the node after one DOMPurify removes.
        const pages = [
            '<p title="Tip">Text<script>window.ran = true</script></p>',
            '<p>Text<style>p { color: red }</style></p>',
        ];

        // Act
        const results = pages.map(html => holder(domPurifySanitizer.sanitize(html, POLICY)).innerHTML);

        // Assert
        expect(results).toEqual(['<p>Text</p>', '<p>Text</p>']);
        expect((window as { ran?: boolean }).ran).toBeUndefined();
    });
});
