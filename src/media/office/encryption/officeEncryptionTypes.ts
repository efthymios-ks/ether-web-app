// A file Office encrypted with a password, and how to open it.
export interface PasswordEncryption {
    readonly kind: 'password';
    // How the file is encrypted, such as "Agile encryption, AES-256 with SHA-512".
    readonly scheme: string;
    // The plain file, or undefined when the password is wrong. The password serves this call and is kept nowhere.
    unlockAsync(password: string): Promise<Uint8Array | undefined>;
}

// A file encrypted in a way that can't be opened here, such as with rights management.
export interface UnsupportedEncryption {
    readonly kind: 'unsupported';
    readonly scheme: string;
    // Why it can't be opened, as whole sentences.
    readonly reason: string;
}

export type OfficeEncryption = PasswordEncryption | UnsupportedEncryption;

export function unsupportedEncryption(scheme: string, reason: string): UnsupportedEncryption {
    return { kind: 'unsupported', scheme, reason };
}
