import { Capacitor } from "@capacitor/core";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase";

const STORAGE_KEY = "ayvelin_api_base_url";
const AUTO_STORAGE_KEY = "ayvelin_auto_api_base_url";

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function safeStorageGet(key: string): string {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) || "" : "";
  } catch {
    return "";
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      if (value) {
        localStorage.setItem(key, value);
      } else {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage quota/access errors
  }
}

export function getManualApiBaseUrl(): string {
  return normalizeBaseUrl(safeStorageGet(STORAGE_KEY));
}

export function setManualApiBaseUrl(url: string): string {
  const normalized = normalizeBaseUrl(url);
  safeStorageSet(STORAGE_KEY, normalized);
  return normalized;
}

export function clearManualApiBaseUrl(): void {
  safeStorageSet(STORAGE_KEY, "");
}

export function getAutoDiscoveredApiBaseUrl(): string {
  return normalizeBaseUrl(safeStorageGet(AUTO_STORAGE_KEY));
}

export function getEnvApiBaseUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
  return typeof envUrl === "string" ? normalizeBaseUrl(envUrl) : "";
}

/**
 * Returns the active remote server base URL for Express API / WebSocket routes.
 * Priority:
 * 1. Manual user setting in localStorage
 * 2. Build-time VITE_API_BASE_URL
 * 3. Auto-discovered Firestore settings/telegram_polling.appUrl
 */
export function getApiBaseUrl(): string {
  return getManualApiBaseUrl() || getEnvApiBaseUrl() || getAutoDiscoveredApiBaseUrl() || "";
}

export function getApiBaseUrlSource(): "manual" | "env" | "firestore" | "none" {
  if (getManualApiBaseUrl()) return "manual";
  if (getEnvApiBaseUrl()) return "env";
  if (getAutoDiscoveredApiBaseUrl()) return "firestore";
  return "none";
}

export function isNativeWithoutBackend(): boolean {
  return Capacitor.isNativePlatform() && !getApiBaseUrl();
}

export async function discoverBackendUrlFromFirestore(): Promise<string> {
  try {
    const snap = await getDoc(doc(db, "settings", "telegram_polling"));
    if (snap.exists()) {
      const rawUrl = snap.data()?.appUrl;
      if (typeof rawUrl === "string" && rawUrl.trim()) {
        const normalized = normalizeBaseUrl(rawUrl);
        if (
          normalized &&
          !normalized.includes("localhost") &&
          !normalized.includes("127.0.0.1") &&
          !normalized.includes("0.0.0.0")
        ) {
          safeStorageSet(AUTO_STORAGE_KEY, normalized);
          return normalized;
        }
      }
    }
  } catch (err) {
    console.debug("[apiConfig] Backend URL auto-discovery skipped:", err);
  }
  return getAutoDiscoveredApiBaseUrl();
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const base = getApiBaseUrl();
  if (base) {
    return `${base}${normalizedPath}`;
  }
  if (typeof window !== "undefined") {
    return normalizedPath;
  }
  return `http://localhost:3000${normalizedPath}`;
}

export function wsUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const base = getApiBaseUrl();
  if (base) {
    if (base.startsWith("https://")) {
      return `wss://${base.slice("https://".length)}${normalizedPath}`;
    }
    if (base.startsWith("http://")) {
      return `ws://${base.slice("http://".length)}${normalizedPath}`;
    }
  }
  if (typeof window !== "undefined") {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}${normalizedPath}`;
  }
  return `ws://localhost:3000${normalizedPath}`;
}
