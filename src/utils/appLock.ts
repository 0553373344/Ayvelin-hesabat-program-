const PIN_HASH_KEY = "ayvelin_pin_hash_v1";
const PIN_ENABLED_KEY = "ayvelin_pin_enabled_v1";
const PIN_SALT = "ayvelin_salt_2026_v1";

function fallbackHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

export async function hashPin(pin: string): Promise<string> {
  const text = `${PIN_SALT}:${pin}`;
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fall back to deterministic hash on non-secure contexts
  }
  return fallbackHash(text);
}

export function isAppPinEnabled(): boolean {
  try {
    return (
      localStorage.getItem(PIN_ENABLED_KEY) === "true" &&
      Boolean(localStorage.getItem(PIN_HASH_KEY))
    );
  } catch {
    return false;
  }
}

export async function setAppPin(pin: string): Promise<void> {
  if (!/^\d{4}$/.test(pin)) {
    throw new Error("PIN kod 4 rəqəmdən ibarət olmalıdır.");
  }
  const hashed = await hashPin(pin);
  localStorage.setItem(PIN_HASH_KEY, hashed);
  localStorage.setItem(PIN_ENABLED_KEY, "true");
}

export function disableAppPin(): void {
  try {
    localStorage.removeItem(PIN_HASH_KEY);
    localStorage.removeItem(PIN_ENABLED_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function verifyAppPin(pin: string): Promise<boolean> {
  try {
    const stored = localStorage.getItem(PIN_HASH_KEY);
    if (!stored) return true;
    const candidate = await hashPin(pin);
    return candidate === stored;
  } catch {
    return false;
  }
}
