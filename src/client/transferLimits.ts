import type { DevicePlatform } from '../core/deviceInfo.js';

const KIB = 1024;
const MIB = 1024 * KIB;

// What a device starts a transfer with, by platform (TR-13). WebKit on iPhone and iPad has the least memory and the
// slowest storage to spare, Android more, computers the most. In a pair the lower limit wins: the receiver answers
// accept with its page size and pages in flight, and the sender takes the smaller of each.
export interface TransferLimits {
    // Pages sent ahead of their ack.
    readonly pagesInFlight: number;
    // The page size Auto picks; while its setting is Auto, a receiver accepts no larger page.
    readonly pageSize: number;
    // The most files at once Auto allows.
    readonly maxAutoFiles: number;
}

// A receiver that doesn't say how many pages it takes ahead (an older build) gets this many.
export const LEGACY_PAGES_IN_FLIGHT = 2;
// The most pages in flight a receiver may ask for.
export const MAX_PAGES_IN_FLIGHT = 16;
// The chunk size Auto picks; the connection's own message limit (sctp.maxMessageSize) caps it.
export const AUTO_CHUNK_SIZE = 256 * KIB;

const APPLE_MOBILE_LIMITS: TransferLimits = Object.freeze({ pagesInFlight: 4, pageSize: MIB, maxAutoFiles: 2 });
const MOBILE_LIMITS: TransferLimits = Object.freeze({ pagesInFlight: 6, pageSize: 2 * MIB, maxAutoFiles: 4 });
const COMPUTER_LIMITS: TransferLimits = Object.freeze({ pagesInFlight: 8, pageSize: 4 * MIB, maxAutoFiles: 4 });

// A phone or tablet whose system isn't known counts as Android; anything else as a computer.
export function transferLimitsFor(platform: DevicePlatform | undefined): TransferLimits {
    switch (platform) {
        case 'iPhone':
        case 'iPad':
            return APPLE_MOBILE_LIMITS;
        case 'Android':
        case 'Phone':
        case 'Tablet':
            return MOBILE_LIMITS;
        default:
            return COMPUTER_LIMITS;
    }
}

// A page or chunk size setting of 0 is Auto.
export function resolvePageSize(setting: number, limits: TransferLimits): number {
    return setting > 0 ? setting : limits.pageSize;
}

export function resolveChunkSize(setting: number): number {
    return setting > 0 ? setting : AUTO_CHUNK_SIZE;
}
