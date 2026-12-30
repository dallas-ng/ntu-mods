/** WebCrypto helpers shared by the admin session and index swap sign-in. */

const encoder = new TextEncoder()

export const utf8 = (value: string) => encoder.encode(value)

export const hmacKey = (secret: string, usage: KeyUsage) =>
  crypto.subtle.importKey(
    "raw",
    utf8(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage]
  )

export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

export function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null
  const padded =
    value.replaceAll("-", "+").replaceAll("_", "/") +
    "=".repeat((4 - (value.length % 4)) % 4)
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

/** Compares without stopping at the first different byte. */
export const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length &&
  a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0

export async function hmac(secret: string, value: string): Promise<string> {
  const key = await hmacKey(secret, "sign")
  return toBase64Url(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(value)))
  )
}

export async function sha256(value: string): Promise<string> {
  return toBase64Url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(value)))
  )
}
