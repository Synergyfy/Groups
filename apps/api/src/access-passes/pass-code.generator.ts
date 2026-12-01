import { randomInt } from "node:crypto";

/** Unambiguous alphabet: no 0/O or 1/I. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function block(length = 4): string {
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += ALPHABET[randomInt(0, ALPHABET.length)];
  }
  return value;
}

/** Generate a human-readable code in the MCOM-XXXX-XXXX format. */
export function generatePassCode(): string {
  return `MCOM-${block()}-${block()}`;
}

/** Normalise user input before lookup. */
export function normalizePassCode(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}
