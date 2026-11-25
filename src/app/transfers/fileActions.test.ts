import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, settleAsync } from '../testing/appHarness.js';
import type { TestApp } from '../testing/appHarness.js';
import { createFileRecord, createSession } from '../testing/fakeClient.js';
import { createFileActions } from './fileActions.js';

let harness: TestApp | undefined;

afterEach(() => {
    harness?.dispose();
    harness = undefined;
});

describe('createFileActions details', () => {
    it('opens the viewer on the file alone from the preview of Details opened outside the list', async () => {
        // Arrange
        const photo = createFileRecord({
            fileId: 'photo-1',
            direction: 'in',
            state: 'done',
            hasData: true,
            name: 'image.jpg',
            mime: 'image/jpeg',
            kind: 'image',
        });
        harness = createTestApp({ client: { sessions: [createSession()], files: [photo] } });
        await harness.app.startAsync();
        const actions = createFileActions(harness.app.context);
        actions.details(photo);
        await settleAsync();

        // Act
        document.querySelector<HTMLButtonElement>('.files-details [data-action="view"]')?.click();
        await settleAsync();

        // Assert
        expect(document.querySelector('.files-details')).toBeNull();
        expect(document.querySelector('.viewer-stage')).not.toBeNull();
    });
});
