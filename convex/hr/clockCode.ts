/**
 * Rotating clock-in codes. A code is derived from a server key, so nothing
 * that could forge one is stored; without the key QR places are unavailable.
 */
import { qrMessage, qrWindow } from "../model/hr/clockPlace";

export const clockCodeKey = (): string | null => {
  const key = process.env.HR_CLOCK_CODE_KEY;
  return key !== undefined && key.length >= 32 ? key : null;
};

async function sign(message: string, key: string): Promise<string> {
  const encoder = new TextEncoder();
  const imported = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    imported,
    encoder.encode(message),
  );
  return Array.from(new Uint8Array(signed), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

interface QrPlace {
  readonly orgId: string;
  readonly _id: string;
  readonly qrGeneration: number;
}

/** The code a place shows now. */
export const placeCode = async (place: QrPlace, now: number, key: string) =>
  `${place._id}.${await sign(
    qrMessage(place.orgId, place._id, place.qrGeneration, qrWindow(now)),
    key,
  )}`;

/** Accepts the code of this window or the one just before it. */
export async function placeCodeValid(
  place: QrPlace,
  signature: string,
  now: number,
  key: string,
): Promise<boolean> {
  let valid = false;
  for (const window of [qrWindow(now), qrWindow(now) - 1]) {
    const expected = await sign(
      qrMessage(place.orgId, place._id, place.qrGeneration, window),
      key,
    );
    let difference = expected.length ^ signature.length;
    for (let index = 0; index < expected.length; index += 1)
      difference |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
    if (difference === 0) valid = true;
  }
  return valid;
}
