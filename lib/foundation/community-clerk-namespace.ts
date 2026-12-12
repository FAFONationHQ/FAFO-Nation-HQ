import { createHash } from "node:crypto";

/** Exact issuer namespace for trusted production composition. */
export function productionClerkProvider(issuer: string): string {
  const url = new URL(issuer);
  if (url.protocol !== "https:" || url.origin !== issuer ||
      url.username || url.password || url.port ||
      url.hostname.endsWith(".")) {
    throw new Error("Invalid canonical Clerk issuer");
  }
  return "clerk.issuer." +
    createHash("sha256").update(issuer, "utf8").digest("hex");
}
