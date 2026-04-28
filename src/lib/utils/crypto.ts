import { createDecipheriv, createHash } from "node:crypto";

export function decryptFeishuEnvelope(encrypted: string, encryptKey: string) {
  const key = createHash("sha256").update(encryptKey).digest();
  const decoded = Buffer.from(encrypted, "base64");
  const iv = decoded.subarray(0, 16);
  const payload = decoded.subarray(16);
  const decipher = createDecipheriv("aes-256-cbc", key, iv);

  const decrypted = Buffer.concat([decipher.update(payload), decipher.final()]);
  return decrypted.toString("utf8");
}
