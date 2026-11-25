import { h } from './dom.js';
import type { Translation } from './localization/translationTypes.js';

// MD-07: "Open in Maps" beside a file's coordinates. It always opens Google Maps, on every platform, in a new tab,
// and only on a tap: until then nothing about the place leaves the device.

export const MAPS_LINK_TEXT: Translation = Object.freeze({ key: 'details.openInMaps' });

export function googleMapsUrl(latitude: number, longitude: number): string {
    return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
}

// The new tab gets no handle on this page (noopener) and no word of where the tap came from (noreferrer).
export function createMapsLink(latitude: number, longitude: number, className: string): HTMLAnchorElement {
    return h('a', {
        class: className,
        translation: MAPS_LINK_TEXT,
        attrs: { href: googleMapsUrl(latitude, longitude), target: '_blank', rel: 'noopener noreferrer' },
    });
}
