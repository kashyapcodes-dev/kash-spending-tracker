/**
 * Encryption at rest for secrets (ADR-0005). The only module that uses ciphers.
 *
 * Stored format: `v1.<keyId>.<iv>.<ciphertext>.<tag>`, each part base64url. The key for a
 * purpose is HKDF-SHA256 of the environment key with the purpose as info; the AAD is
 * `<table>:<column>:<row id>`, so a value copied to another row or purpose fails to decrypt.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";

export type SecretPurpose = "bank-token" | "ai-key";

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoError";
  }
}

const decodeKey = (b64: string, name: string): Buffer => {
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32)
    throw new CryptoError(`${name} must be 32 bytes, base64-encoded`);
  return key;
};
const keyId = (key: Buffer) =>
  createHash("sha256").update(key).digest("hex").slice(0, 8);
const derive = (key: Buffer, purpose: SecretPurpose): Buffer =>
  Buffer.from(
    hkdfSync("sha256", key, Buffer.alloc(0), Buffer.from(purpose), 32),
  );

export interface SecretBox {
  encryptSecret(purpose: SecretPurpose, aad: string, plaintext: string): string;
  decryptSecret(purpose: SecretPurpose, aad: string, stored: string): string;
  /** True when `stored` was encrypted with the current key. */
  isCurrent(stored: string): boolean;
}

export function createSecretBox(
  currentB64: string,
  previousB64?: string,
): SecretBox {
  const current = decodeKey(currentB64, "APP_ENCRYPTION_KEY");
  const keys = new Map<string, Buffer>([[keyId(current), current]]);
  if (previousB64) {
    const prev = decodeKey(previousB64, "APP_ENCRYPTION_KEY_PREVIOUS");
    keys.set(keyId(prev), prev);
  }
  const currentId = keyId(current);
  const b64 = (b: Buffer) => b.toString("base64url");
  return {
    encryptSecret(purpose, aad, plaintext) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", derive(current, purpose), iv);
      c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
      return ["v1", currentId, b64(iv), b64(ct), b64(c.getAuthTag())].join(".");
    },
    decryptSecret(purpose, aad, stored) {
      const [v, id, iv, ct, tag] = stored.split(".");
      if (v !== "v1" || !id || !iv || !ct || !tag)
        throw new CryptoError("Unrecognised secret format");
      const key = keys.get(id);
      if (!key) throw new CryptoError("No key available for this secret");
      try {
        const d = createDecipheriv(
          "aes-256-gcm",
          derive(key, purpose),
          Buffer.from(iv, "base64url"),
        );
        d.setAAD(Buffer.from(aad));
        d.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([
          d.update(Buffer.from(ct, "base64url")),
          d.final(),
        ]).toString("utf8");
      } catch {
        // Never include the value or the library message.
        throw new CryptoError("Could not decrypt the secret");
      }
    },
    isCurrent: stored => stored.split(".")[1] === currentId,
  };
}
