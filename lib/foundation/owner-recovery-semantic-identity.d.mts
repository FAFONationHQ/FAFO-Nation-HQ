export function semanticCredentialIdentity(
    raw: Uint8Array
): string;

export function assertDistinctCredentialKeys(
    historical: Uint8Array,
    replacement: Uint8Array
): void;