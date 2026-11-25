import { describe, expect, it } from 'vitest';
import { createTestPlatform } from './testing/appHarness.js';
import { createMapsLink, googleMapsUrl } from './mapsLink.js';

describe('Open in Maps', () => {
    it('points at Google Maps with the coordinates as the query', () => {
        // Act
        const url = googleMapsUrl(37.97153, -23.72575);

        // Assert
        expect(url).toBe('https://www.google.com/maps/search/?api=1&query=37.97153,-23.72575');
    });

    it('opens in a new tab that gets no handle on the page and no referrer', () => {
        // Act
        const link = createMapsLink(40.6401, 22.9444, 'files-map-link');

        // Assert
        expect(link.textContent).toBe('Open in Maps');
        expect(link.className).toBe('files-map-link');
        expect(link.getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=40.6401,22.9444');
        expect(link.target).toBe('_blank');
        expect(link.rel.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
    });

    it('is the same link on every platform', () => {
        // Act
        const platforms = (['desktop', 'android', 'ios'] as const).map(kind => createTestPlatform(kind));

        // Assert
        for (const platform of platforms) {
            expect('mapsUrl' in platform).toBe(false);
        }

        expect(createMapsLink(1, 2, 'a').href).toBe(googleMapsUrl(1, 2));
    });
});
