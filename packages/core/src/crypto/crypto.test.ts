import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSecretBox, CryptoError } from "./index";

const key = () => randomBytes(32).toString("base64");

describe("M5-U-5 encryption", () => {
  const box = createSecretBox(key());
  const aad = "bank_connections:secret_encrypted:row-1";

  it("round trips and uses the v1 format", () => {
    const s = box.encryptSecret("bank-token", aad, "access-sandbox-123");
    expect(s).toMatch(/^v1\.[0-9a-f]{8}\./);
    expect(s).not.toContain("access-sandbox-123");
    expect(box.decryptSecret("bank-token", aad, s)).toBe("access-sandbox-123");
  });
  it("a fresh IV each time", () => {
    expect(box.encryptSecret("bank-token", aad, "x")).not.toBe(
      box.encryptSecret("bank-token", aad, "x"),
    );
  });
  it("wrong purpose fails", () => {
    const s = box.encryptSecret("bank-token", aad, "x");
    expect(() => box.decryptSecret("ai-key", aad, s)).toThrow(CryptoError);
  });
  it("wrong AAD fails", () => {
    const s = box.encryptSecret("bank-token", aad, "x");
    expect(() => box.decryptSecret("bank-token", "other:row", s)).toThrow(
      CryptoError,
    );
  });
  it("tampered ciphertext fails", () => {
    const parts = box.encryptSecret("bank-token", aad, "hello").split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => box.decryptSecret("bank-token", aad, parts.join("."))).toThrow(
      CryptoError,
    );
  });
  it("decrypts with the previous key and reports it as not current", () => {
    const old = key();
    const s = createSecretBox(old).encryptSecret("bank-token", aad, "x");
    const rotated = createSecretBox(key(), old);
    expect(rotated.decryptSecret("bank-token", aad, s)).toBe("x");
    expect(rotated.isCurrent(s)).toBe(false);
    expect(() =>
      createSecretBox(key()).decryptSecret("bank-token", aad, s),
    ).toThrow(CryptoError);
  });
  it("rejects a key of the wrong length", () => {
    expect(() => createSecretBox(randomBytes(16).toString("base64"))).toThrow(
      /32 bytes/,
    );
  });
  it("errors never contain the secret", () => {
    const s = box.encryptSecret("bank-token", aad, "super-secret-value");
    try {
      box.decryptSecret("ai-key", aad, s);
    } catch (e) {
      expect(String(e)).not.toContain("super-secret-value");
    }
  });
});
