import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { WhatsAppGatewayConfig } from "../types";

export interface GatewaySendResult {
  ok: boolean;
  messageId?: string;
  detail: string;
}

export interface GatewayTestResult {
  ok: boolean;
  statusLabel: string;
  detail: string;
}

export const DEFAULT_WHATSAPP_GATEWAY: WhatsAppGatewayConfig = {
  provider: "green_api",
  greenApiUrl: "https://api.green-api.com",
  greenIdInstance: "",
  greenApiToken: "",
  ultramsgInstanceId: "",
  ultramsgToken: "",
  evolutionBaseUrl: "",
  evolutionInstance: "",
  evolutionApiKey: "",
  metaPhoneNumberId: "",
  metaAccessToken: "",
  metaMode: "template",
  metaTemplateName: "hello_world",
  metaLanguageCode: "az",
};

export function getProviderDisplayName(provider: WhatsAppGatewayConfig["provider"]): string {
  switch (provider) {
    case "green_api":
      return "Green-API (Şəxsi WhatsApp QR)";
    case "ultramsg":
      return "UltraMsg (Şəxsi WhatsApp QR)";
    case "evolution":
      return "Evolution API (Öz QR Serveri)";
    case "meta_cloud":
      return "Meta WhatsApp Cloud API";
  }
}

export function isGatewayConfigured(cfg?: WhatsAppGatewayConfig | null): boolean {
  if (!cfg) return false;
  switch (cfg.provider) {
    case "green_api":
      return Boolean(cfg.greenIdInstance?.trim() && cfg.greenApiToken?.trim());
    case "ultramsg":
      return Boolean(cfg.ultramsgInstanceId?.trim() && cfg.ultramsgToken?.trim());
    case "evolution":
      return Boolean(
        cfg.evolutionBaseUrl?.trim() &&
          cfg.evolutionInstance?.trim() &&
          cfg.evolutionApiKey?.trim()
      );
    case "meta_cloud":
      return Boolean(cfg.metaPhoneNumberId?.trim() && cfg.metaAccessToken?.trim());
    default:
      return false;
  }
}

function safeParseJson(raw: any): any {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return null;
}

async function httpRequestJson(params: {
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: Record<string, any>;
}): Promise<{ status: number; data: any; rawText: string }> {
  const { url, method, headers = {}, body } = params;

  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: method === "POST" ? body : undefined,
      connectTimeout: 15000,
      readTimeout: 20000,
    });
    const parsed = safeParseJson(res.data);
    return {
      status: res.status,
      data: parsed,
      rawText: typeof res.data === "string" ? res.data : JSON.stringify(res.data || ""),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: method === "POST" && body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const rawText = await res.text();
    return {
      status: res.status,
      data: safeParseJson(rawText),
      rawText,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies that the configured WhatsApp Gateway is connected and authorized.
 */
export async function testWhatsAppGateway(cfg: WhatsAppGatewayConfig): Promise<GatewayTestResult> {
  if (!isGatewayConfigured(cfg)) {
    return {
      ok: false,
      statusLabel: "Parametrlər boşdur",
      detail: "Zəhmət olmasa tələb olunan API / Instance məlumatlarını daxil edin.",
    };
  }

  try {
    if (cfg.provider === "green_api") {
      const base = (cfg.greenApiUrl || "https://api.green-api.com").trim().replace(/\/+$/, "");
      const id = cfg.greenIdInstance!.trim();
      const token = cfg.greenApiToken!.trim();
      const url = `${base}/waInstance${encodeURIComponent(id)}/getStateInstance/${encodeURIComponent(token)}`;
      const res = await httpRequestJson({ url, method: "GET" });
      const state = res.data?.stateInstance;
      if (res.status >= 200 && res.status < 300 && state) {
        if (state === "authorized") {
          return {
            ok: true,
            statusLabel: "WhatsApp Qoşuludur (Authorized)",
            detail: "Şəxsi WhatsApp nömrəniz hazırdır! 1 kliklə avtomatik toplu göndəriş edə bilərsiniz.",
          };
        }
        return {
          ok: false,
          statusLabel: `Status: ${state}`,
          detail: "Green-API panelində WhatsApp QR kodunu skan edib bağlantını aktivləşdirin.",
        };
      }
      return {
        ok: false,
        statusLabel: `HTTP ${res.status}`,
        detail: res.data?.message || res.rawText.slice(0, 140) || "Green-API cavab vermədi.",
      };
    }

    if (cfg.provider === "ultramsg") {
      const inst = cfg.ultramsgInstanceId!.trim();
      const token = cfg.ultramsgToken!.trim();
      const url = `https://api.ultramsg.com/${encodeURIComponent(inst)}/instance/status?token=${encodeURIComponent(token)}`;
      const res = await httpRequestJson({ url, method: "GET" });
      const st = res.data?.status?.accountStatus?.status || res.data?.status;
      if (res.status >= 200 && res.status < 300 && String(st).toLowerCase() === "authenticated") {
        return {
          ok: true,
          statusLabel: "UltraMsg Qoşuludur",
          detail: "WhatsApp bağlantısı aktivdir və avtomatik göndərişə hazırdır.",
        };
      }
      return {
        ok: false,
        statusLabel: `Status: ${st || res.status}`,
        detail: res.data?.error || "UltraMsg panelində QR kodun aktiv olduğunu yoxlayın.",
      };
    }

    if (cfg.provider === "evolution") {
      const base = cfg.evolutionBaseUrl!.trim().replace(/\/+$/, "");
      const inst = cfg.evolutionInstance!.trim();
      const key = cfg.evolutionApiKey!.trim();
      const url = `${base}/instance/connectionState/${encodeURIComponent(inst)}`;
      const res = await httpRequestJson({
        url,
        method: "GET",
        headers: { apikey: key },
      });
      const state = res.data?.instance?.state || res.data?.state;
      if (res.status >= 200 && res.status < 300 && (state === "open" || state === "connected")) {
        return {
          ok: true,
          statusLabel: "Evolution API Açıqdır",
          detail: "WhatsApp sessiyası aktivdir və 1 kliklə avtomatik göndərişə hazırdır.",
        };
      }
      return {
        ok: false,
        statusLabel: `Status: ${state || res.status}`,
        detail: res.data?.message || "Evolution API bağlantısı aktiv deyil.",
      };
    }

    // Meta Cloud API
    const phoneId = cfg.metaPhoneNumberId!.trim();
    const token = cfg.metaAccessToken!.trim();
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name`;
    const res = await httpRequestJson({
      url,
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status >= 200 && res.status < 300 && res.data?.id) {
      return {
        ok: true,
        statusLabel: "Meta Cloud API Aktivdir",
        detail: `${res.data.verified_name || "WhatsApp Business"} (${res.data.display_phone_number || phoneId}) qoşuludur.`,
      };
    }
    return {
      ok: false,
      statusLabel: `HTTP ${res.status}`,
      detail: res.data?.error?.message || "Meta Access Token və ya Phone Number ID yanlışdır.",
    };
  } catch (err: any) {
    return {
      ok: false,
      statusLabel: "Bağlantı Xətası",
      detail: err?.message || "Serverlə əlaqə qurulmadı.",
    };
  }
}

/**
 * Sends a single WhatsApp message automatically (zero clicks, background HTTPS call).
 */
export async function sendWhatsAppViaGateway(
  cfg: WhatsAppGatewayConfig,
  params: { phone: string; text: string }
): Promise<GatewaySendResult> {
  const digits = (params.phone || "").replace(/\D/g, "");
  if (!digits) {
    return { ok: false, detail: "Telefon nömrəsi yanlışdır" };
  }

  try {
    if (cfg.provider === "green_api") {
      const base = (cfg.greenApiUrl || "https://api.green-api.com").trim().replace(/\/+$/, "");
      const id = (cfg.greenIdInstance || "").trim();
      const token = (cfg.greenApiToken || "").trim();
      const url = `${base}/waInstance${encodeURIComponent(id)}/sendMessage/${encodeURIComponent(token)}`;
      const res = await httpRequestJson({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: {
          chatId: `${digits}@c.us`,
          message: params.text,
        },
      });
      if (res.status >= 200 && res.status < 300 && res.data?.idMessage) {
        return {
          ok: true,
          messageId: String(res.data.idMessage),
          detail: "Göndərildi ✓",
        };
      }
      return {
        ok: false,
        detail: res.data?.message || res.data?.error || `HTTP ${res.status}`,
      };
    }

    if (cfg.provider === "ultramsg") {
      const inst = (cfg.ultramsgInstanceId || "").trim();
      const token = (cfg.ultramsgToken || "").trim();
      const url = `https://api.ultramsg.com/${encodeURIComponent(inst)}/messages/chat`;
      const res = await httpRequestJson({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: {
          token,
          to: `+${digits}`,
          body: params.text,
        },
      });
      if (res.status >= 200 && res.status < 300 && (res.data?.sent === "true" || res.data?.sent === true || res.data?.id)) {
        return {
          ok: true,
          messageId: String(res.data?.id || ""),
          detail: "Göndərildi ✓",
        };
      }
      return {
        ok: false,
        detail: res.data?.error || res.data?.message || `HTTP ${res.status}`,
      };
    }

    if (cfg.provider === "evolution") {
      const base = (cfg.evolutionBaseUrl || "").trim().replace(/\/+$/, "");
      const inst = (cfg.evolutionInstance || "").trim();
      const key = (cfg.evolutionApiKey || "").trim();
      const url = `${base}/message/sendText/${encodeURIComponent(inst)}`;
      const res = await httpRequestJson({
        url,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: key,
        },
        body: {
          number: digits,
          text: params.text,
        },
      });
      if (res.status >= 200 && res.status < 300 && (res.data?.key?.id || res.data?.status)) {
        return {
          ok: true,
          messageId: String(res.data?.key?.id || ""),
          detail: "Göndərildi ✓",
        };
      }
      return {
        ok: false,
        detail: res.data?.message || res.data?.error || `HTTP ${res.status}`,
      };
    }

    // Meta WhatsApp Cloud API
    const phoneId = (cfg.metaPhoneNumberId || "").trim();
    const token = (cfg.metaAccessToken || "").trim();
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`;
    const isTextMode = cfg.metaMode === "text";
    const body = isTextMode
      ? {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: digits,
          type: "text",
          text: { preview_url: false, body: params.text },
        }
      : {
          messaging_product: "whatsapp",
          to: digits,
          type: "template",
          template: {
            name: (cfg.metaTemplateName || "hello_world").trim(),
            language: { code: (cfg.metaLanguageCode || "az").trim() },
          },
        };

    const res = await httpRequestJson({
      url,
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body,
    });
    if (res.status >= 200 && res.status < 300 && res.data?.messages?.[0]?.id) {
      return {
        ok: true,
        messageId: String(res.data.messages[0].id),
        detail: "Göndərildi ✓",
      };
    }
    return {
      ok: false,
      detail: res.data?.error?.message || `HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      detail: err?.message || "Şəbəkə xətası",
    };
  }
}
