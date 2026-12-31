import { Capacitor, registerPlugin } from "@capacitor/core";

export type LocalWhatsAppTarget = "auto" | "whatsapp" | "business";

export interface WhatsAppMacroEnv {
  available: boolean;
  whatsappInstalled: boolean;
  businessInstalled: boolean;
  macroDroidInstalled: boolean;
  broadcastAction: string;
}

interface WhatsAppMacroPluginInterface {
  getEnvironment(): Promise<WhatsAppMacroEnv>;
  openMacroDroid(): Promise<void>;
  sendBroadcastTest(): Promise<{ sent: boolean; action: string }>;
  openWhatsAppAndTrigger(options: {
    phone: string;
    message: string;
    name?: string;
    targetApp?: LocalWhatsAppTarget;
    index?: number;
    total?: number;
    triggerMacro?: boolean;
  }): Promise<{ opened: boolean; targetPackage: string; macroTriggered: boolean }>;
}

const NativeWhatsAppMacro = registerPlugin<WhatsAppMacroPluginInterface>("WhatsAppMacro");

export const MACRODROID_BROADCAST_ACTION = "com.ayvelin.hesabat.WHATSAPP_SEND";
export const WHATSAPP_SEND_VIEW_ID = "com.whatsapp:id/send";
export const WHATSAPP_BUSINESS_SEND_VIEW_ID = "com.whatsapp.w4b:id/send";

export function isAndroidNativeApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function getWhatsAppMacroEnv(): Promise<WhatsAppMacroEnv> {
  if (!isAndroidNativeApp()) {
    return {
      available: false,
      whatsappInstalled: false,
      businessInstalled: false,
      macroDroidInstalled: false,
      broadcastAction: MACRODROID_BROADCAST_ACTION,
    };
  }
  try {
    return await NativeWhatsAppMacro.getEnvironment();
  } catch {
    return {
      available: false,
      whatsappInstalled: false,
      businessInstalled: false,
      macroDroidInstalled: false,
      broadcastAction: MACRODROID_BROADCAST_ACTION,
    };
  }
}

export async function openMacroDroidOrPlayStore(): Promise<void> {
  if (!isAndroidNativeApp()) {
    window.open(
      "https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid",
      "_blank",
      "noopener,noreferrer"
    );
    return;
  }
  await NativeWhatsAppMacro.openMacroDroid();
}

export async function sendMacroTestSignal(): Promise<{ sent: boolean; action: string }> {
  if (!isAndroidNativeApp()) {
    return { sent: false, action: MACRODROID_BROADCAST_ACTION };
  }
  return NativeWhatsAppMacro.sendBroadcastTest();
}

export async function openWhatsAppAndTriggerMacro(options: {
  phone: string;
  message: string;
  name?: string;
  targetApp?: LocalWhatsAppTarget;
  index?: number;
  total?: number;
  triggerMacro?: boolean;
}): Promise<{ opened: boolean; targetPackage: string; macroTriggered: boolean }> {
  return NativeWhatsAppMacro.openWhatsAppAndTrigger(options);
}
