import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM, stored as base64(iv 12 bytes + auth tag 16 bytes + data).
function key(): Buffer {
  const secret = process.env.BILLING_KEY_SECRET ?? "";
  if (!/^[0-9a-f]{64}$/i.test(secret)) {
    throw new Error("BILLING_KEY_SECRET must be 64 hex characters. Make one with: openssl rand -hex 32");
  }
  return Buffer.from(secret, "hex");
}

export function encrypt(text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function decrypt(value: string): string {
  const raw = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
