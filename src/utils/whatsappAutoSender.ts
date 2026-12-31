import { Capacitor, PluginListenerHandle, registerPlugin } from "@capacitor/core";

export interface WhatsAppAutoItem {
  id: string;
  name: string;
  phone: string;
  message: string;
}

export interface WhatsAppAutoStatus {
  available: boolean;
  accessibilityEnabled: boolean;
  serviceBound: boolean;
  whatsappInstalled: boolean;
  businessInstalled: boolean;
  running: boolean;
  currentIndex: number;
  total: number;
  sentCount: number;
  failedCount: number;
}

export interface WhatsAppAutoEvent {
  eventType: "started" | "opening" | "itemSent" | "itemFailed" | "completed" | "stopped";
  index: number;
  total: number;
  sentCount: number;
  failedCount: number;
  detail: string;
  itemId?: string;
  itemName?: string;
  itemPhone?: string;
}

export type WhatsAppTargetApp = "auto" | "whatsapp" | "business";

interface WhatsAppAutoSenderPluginInterface {
  checkStatus(): Promise<WhatsAppAutoStatus>;
  openAccessibilitySettings(): Promise<void>;
  openAppInfoSettings(): Promise<void>;
  startBulkSend(options: {
    items: WhatsAppAutoItem[];
    minDelaySec?: number;
    maxDelaySec?: number;
    targetApp?: WhatsAppTargetApp;
  }): Promise<{ started: boolean; total: number; targetPackage: string }>;
  stopBulkSend(): Promise<{ stopped: boolean }>;
  addListener(
    eventName: "whatsappAutoStatus",
    listenerFunc: (event: WhatsAppAutoEvent) => void
  ): Promise<PluginListenerHandle>;
}

const NativeWhatsAppAutoSender = registerPlugin<WhatsAppAutoSenderPluginInterface>(
  "WhatsAppAutoSender"
);

export function isAndroidAutoSenderSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function getWhatsAppAutoSenderStatus(): Promise<WhatsAppAutoStatus> {
  if (!isAndroidAutoSenderSupported()) {
    return {
      available: false,
      accessibilityEnabled: false,
      serviceBound: false,
      whatsappInstalled: false,
      businessInstalled: false,
      running: false,
      currentIndex: 0,
      total: 0,
      sentCount: 0,
      failedCount: 0,
    };
  }
  try {
    return await NativeWhatsAppAutoSender.checkStatus();
  } catch {
    return {
      available: false,
      accessibilityEnabled: false,
      serviceBound: false,
      whatsappInstalled: false,
      businessInstalled: false,
      running: false,
      currentIndex: 0,
      total: 0,
      sentCount: 0,
      failedCount: 0,
    };
  }
}

export async function openAndroidAccessibilitySettings(): Promise<void> {
  if (!isAndroidAutoSenderSupported()) return;
  await NativeWhatsAppAutoSender.openAccessibilitySettings();
}

export async function openAndroidAppInfoSettings(): Promise<void> {
  if (!isAndroidAutoSenderSupported()) return;
  await NativeWhatsAppAutoSender.openAppInfoSettings();
}

export async function startWhatsAppAutoBulkSend(options: {
  items: WhatsAppAutoItem[];
  minDelaySec: number;
  maxDelaySec: number;
  targetApp: WhatsAppTargetApp;
}): Promise<{ started: boolean; total: number; targetPackage: string }> {
  return NativeWhatsAppAutoSender.startBulkSend(options);
}

export async function stopWhatsAppAutoBulkSend(): Promise<void> {
  if (!isAndroidAutoSenderSupported()) return;
  await NativeWhatsAppAutoSender.stopBulkSend();
}

export async function subscribeWhatsAppAutoStatus(
  listener: (event: WhatsAppAutoEvent) => void
): Promise<PluginListenerHandle | null> {
  if (!isAndroidAutoSenderSupported()) return null;
  try {
    return await NativeWhatsAppAutoSender.addListener("whatsappAutoStatus", listener);
  } catch {
    return null;
  }
}
