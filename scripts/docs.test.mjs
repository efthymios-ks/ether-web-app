// Rules for the Markdown docs that GitHub would otherwise break silently.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIRECTORY = join(ROOT_DIRECTORY, 'docs');
const MERMAID_BLOCK = /```mermaid\r?\n([\s\S]*?)```/g;
const DIAGRAM_TYPE = /^\s*(sequenceDiagram|flowchart|graph|stateDiagram(-v2)?|classDiagram|erDiagram)\b/;
// A message or note in a sequence diagram: the text after its colon.
const SEQUENCE_TEXT = /^\s*(?:\S+\s*-{1,2}[>x)]{1,2}[+-]?\s*\S+|Note\s+(?:left of|right of|over)\s+[^:]+)\s*:(.*)$/;

async function listMarkdownFilesAsync() {
    const docs = (await readdir(DOCS_DIRECTORY)).filter(name => name.endsWith('.md')).map(name => join('docs', name));

    return ['README.md', ...docs];
}

async function mermaidBlocksAsync() {
    const blocks = [];
    for (const path of await listMarkdownFilesAsync()) {
        const text = await readFile(join(ROOT_DIRECTORY, path), 'utf-8');
        for (const match of text.matchAll(MERMAID_BLOCK)) {
            const line = text.slice(0, match.index).split('\n').length;
            blocks.push({ path, line, body: match[1] });
        }
    }

    return blocks;
}

describe('docs', () => {
    it('keeps semicolons out of sequence diagram messages, where Mermaid ends the statement', async () => {
        // Arrange
        const blocks = (await mermaidBlocksAsync()).filter(block => /^\s*sequenceDiagram\b/.test(block.body));
        const offenders = [];

        // Act
        for (const block of blocks) {
            block.body.split(/\r?\n/).forEach((text, index) => {
                const message = SEQUENCE_TEXT.exec(text)?.[1];
                if (message?.includes(';')) {
                    offenders.push(`${block.path}:${block.line + 1 + index} ${text.trim()}`);
                }
            });
        }

        // Assert
        expect(blocks.length).toBeGreaterThan(0);
        expect(offenders).toEqual([]);
    });

    it('starts every Mermaid diagram with its type', async () => {
        // Arrange
        const blocks = await mermaidBlocksAsync();

        // Act
        const offenders = blocks
            .filter(block => !DIAGRAM_TYPE.test(block.body))
            .map(block => `${block.path}:${block.line}`);

        // Assert
        expect(blocks.length).toBeGreaterThan(0);
        expect(offenders).toEqual([]);
    });
});
