// The pair secret: 32 random bytes two devices agree on over their encrypted connection (client/connection.ts)
// and keep with their session. Nearby discovery seals presence with it for "Visible to: Paired devices", so only
// that one device can read it. A device ID would not do: every device it ever paired with knows it.
// The secret never goes to a log; core/redact.ts hides every key that names one.

const PAIR_SECRET_BYTES = 32;
// Base64url of 32 bytes is 43 characters.
const PAIR_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isPairSecret(value: unknown): value is string {
    return typeof value === 'string' && PAIR_SECRET_PATTERN.test(value);
}

export function createPairSecret(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(PAIR_SECRET_BYTES));
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
