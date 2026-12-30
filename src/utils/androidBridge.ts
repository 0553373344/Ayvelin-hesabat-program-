import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { SplashScreen } from "@capacitor/splash-screen";

export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

export function isAndroidNative(): boolean {
  return Capacitor.getPlatform() === "android";
}

export async function syncSystemBarsTheme(theme: "light" | "dark"): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await SystemBars.setStyle({
      style: theme === "dark" ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    });
  } catch (err) {
    console.debug("[androidBridge] Failed to update SystemBars style:", err);
  }
}

export async function hideSplashScreen(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await SplashScreen.hide();
  } catch (err) {
    console.debug("[androidBridge] Failed to hide SplashScreen:", err);
  }
}

/**
 * Registers Android hardware/gesture back button handling.
 * Returns a cleanup function that removes the listener.
 */
export function registerAndroidBackHandler(
  onBack: () => boolean,
  onExitPrompt: () => void
): () => void {
  if (!isNativePlatform()) {
    return () => {};
  }

  let lastBackPress = 0;
  let removed = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  CapApp.addListener("backButton", () => {
    const handled = onBack();
    if (handled) {
      return;
    }

    const now = Date.now();
    if (now - lastBackPress < 2000) {
      CapApp.exitApp().catch(() => {});
    } else {
      lastBackPress = now;
      onExitPrompt();
    }
  })
    .then((handle) => {
      if (removed) {
        handle.remove().catch(() => {});
      } else {
        listenerHandle = handle;
      }
    })
    .catch((err) => {
      console.debug("[androidBridge] Failed to register backButton listener:", err);
    });

  return () => {
    removed = true;
    listenerHandle?.remove().catch(() => {});
  };
}
