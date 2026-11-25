// CRC-32 (IEEE 802.3) for store-only ZIP entries, updated page by page as data arrives (SV-04).
// Slice-by-8: eight tables let each step take 8 bytes at once, several times faster than a byte at a time, with the
// same result. A receiver runs it for every page, so on a phone it matters.

const POLYNOMIAL = 0xedb88320;
const TABLE_SIZE = 256;
const SLICES = 8;

const TABLES = (() => {
    const tables = new Uint32Array(TABLE_SIZE * SLICES);
    for (let index = 0; index < TABLE_SIZE; index++) {
        let value = index;
        for (let bit = 0; bit < 8; bit++) {
            value = value & 1 ? POLYNOMIAL ^ (value >>> 1) : value >>> 1;
        }

        tables[index] = value >>> 0;
    }

    // Table k gives the CRC of a byte followed by k zero bytes.
    for (let slice = 1; slice < SLICES; slice++) {
        for (let index = 0; index < TABLE_SIZE; index++) {
            const previous = tables[(slice - 1) * TABLE_SIZE + index] as number;
            tables[slice * TABLE_SIZE + index] = (tables[previous & 0xff] as number) ^ (previous >>> 8);
        }
    }

    return tables;
})();

export const CRC32_INITIAL = 0;

// Continues a running CRC; start from CRC32_INITIAL and feed every byte range in order.
export function crc32Update(crc: number, bytes: Uint8Array): number {
    const tables = TABLES;
    let value = ~crc >>> 0;
    let index = 0;
    const end = bytes.length;
    const wholeEnd = end - (end % SLICES);
    while (index < wholeEnd) {
        const low = value ^ ((bytes[index] as number)
            | ((bytes[index + 1] as number) << 8)
            | ((bytes[index + 2] as number) << 16)
            | ((bytes[index + 3] as number) << 24));
        value = (tables[7 * TABLE_SIZE + (low & 0xff)] as number)
            ^ (tables[6 * TABLE_SIZE + ((low >>> 8) & 0xff)] as number)
            ^ (tables[5 * TABLE_SIZE + ((low >>> 16) & 0xff)] as number)
            ^ (tables[4 * TABLE_SIZE + (low >>> 24)] as number)
            ^ (tables[3 * TABLE_SIZE + (bytes[index + 4] as number)] as number)
            ^ (tables[2 * TABLE_SIZE + (bytes[index + 5] as number)] as number)
            ^ (tables[TABLE_SIZE + (bytes[index + 6] as number)] as number)
            ^ (tables[bytes[index + 7] as number] as number);
        index += SLICES;
    }

    while (index < end) {
        value = (tables[(value ^ (bytes[index] as number)) & 0xff] as number) ^ (value >>> 8);
        index++;
    }

    return ~value >>> 0;
}

export function crc32(bytes: Uint8Array): number {
    return crc32Update(CRC32_INITIAL, bytes);
}
