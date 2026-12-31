import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { Sale, Expense } from "../types";
import { db } from "../firebase";
import { collection, doc, getDoc, getDocs, setDoc, updateDoc } from "firebase/firestore";
import { apiUrl, isNativeWithoutBackend } from "./apiConfig";

const DEFAULT_TELEGRAM_BOT_TOKEN = "8774875697:AAEfnXAQqUWgY1fGqV12H0DFkGycoM5jEBU";
const DEFAULT_TELEGRAM_GROUP_CHAT_ID = "-1003879283343";

let cachedClientCreds: { botToken: string; chatId: string; fetchedAt: number } | null = null;
const CLIENT_CREDS_TTL_MS = 60 * 1000;

export function invalidateTelegramCredentialsCache(): void {
  cachedClientCreds = null;
}

async function resolveTelegramCredentials(forceRefresh = false): Promise<{ botToken: string; chatId: string }> {
  const now = Date.now();
  if (!forceRefresh && cachedClientCreds && now - cachedClientCreds.fetchedAt < CLIENT_CREDS_TTL_MS) {
    return { botToken: cachedClientCreds.botToken, chatId: cachedClientCreds.chatId };
  }

  let botToken = DEFAULT_TELEGRAM_BOT_TOKEN;
  let chatId = DEFAULT_TELEGRAM_GROUP_CHAT_ID;
  try {
    const settingsSnap = await getDoc(doc(db, "settings", "general"));
    if (settingsSnap.exists()) {
      const data = settingsSnap.data();
      if (typeof data?.telegramBotToken === "string" && data.telegramBotToken.trim()) {
        botToken = data.telegramBotToken.trim();
      }
      if (typeof data?.telegramChatId === "string" && data.telegramChatId.trim()) {
        chatId = data.telegramChatId.trim();
      }
    }
  } catch (err) {
    console.warn("[Telegram] Failed to read credentials from Firestore, using defaults:", err);
  }

  cachedClientCreds = { botToken, chatId, fetchedAt: now };
  return { botToken, chatId };
}

/**
 * Direct Telegram Bot API call using CapacitorHttp on native Android/iOS (bypasses CORS)
 * and standard fetch on web.
 */
async function directTelegramApiCall(
  botToken: string,
  methodName: string,
  body?: Record<string, any>
): Promise<{ ok: boolean; result?: any; description?: string; error_code?: number }> {
  const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/${methodName}`;
  const isPost = Boolean(body);

  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url,
      method: isPost ? "POST" : "GET",
      headers: isPost ? { "Content-Type": "application/json" } : {},
      data: body,
      connectTimeout: 12000,
      readTimeout: 15000,
    });
    const parsed = typeof res.data === "string" ? safeJsonParse(res.data) : res.data;
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
    return {
      ok: false,
      description: `Telegram API HTTP ${res.status}`,
      error_code: res.status,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      method: isPost ? "POST" : "GET",
      headers: isPost ? { "Content-Type": "application/json" } : undefined,
      body: isPost ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    const parsed = safeJsonParse(text);
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
    return {
      ok: false,
      description: `Telegram API HTTP ${response.status}`,
      error_code: response.status,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function safeJsonParse(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Attempts to call the Express backend proxy first when available.
 * Returns null if the backend proxy is not configured or unreachable/returned non-JSON (404/HTML),
 * allowing callers to seamlessly fall back to Direct Telegram Bot API mode.
 */
async function tryBackendProxy<T = any>(
  path: string,
  options?: { method?: "GET" | "POST"; body?: Record<string, any> }
): Promise<T | null> {
  if (isNativeWithoutBackend()) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(apiUrl(path), {
      method: options?.method || "GET",
      headers: options?.body ? { "Content-Type": "application/json" } : undefined,
      body: options?.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      // Likely hit Capacitor local asset server or static SPA fallback (404 / index.html)
      return null;
    }

    const data = await response.json();
    if (!response.ok && (!data || typeof data.success !== "boolean")) {
      return null;
    }
    return data as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function formatTelegramError(desc?: string): string {
  const raw = (desc || "").trim();
  const lower = raw.toLowerCase();
  if (!raw) return "Telegram API cavab vermədi.";
  if (lower.includes("unauthorized") || lower.includes("401")) {
    return "Bot Token yanlışdır və ya ləğv edilib (401 Unauthorized).";
  }
  if (lower.includes("chat not found")) {
    return "Hədəf qrup / Chat ID tapılmadı. Botun qrupa əlavə olunduğunu və Chat ID-nin düzgünlüyünü yoxlayın.";
  }
  if (lower.includes("not enough rights") || lower.includes("forbidden") || lower.includes("kicked")) {
    return "Botun qrupda mesaj yazmaq icazəsi yoxdur. Botu qrupda Admin edin.";
  }
  if (lower.includes("failed to fetch") || lower.includes("network") || lower.includes("abort")) {
    return "İnternet və ya Telegram server bağlantısı alınmadı.";
  }
  return raw;
}

function isUneditableMessageError(desc?: string): boolean {
  const lower = (desc || "").toLowerCase();
  return (
    lower.includes("message to edit not found") ||
    lower.includes("message can't be edited") ||
    lower.includes("message_id_invalid") ||
    lower.includes("message identifier is not specified")
  );
}

function isMessageNotModifiedError(desc?: string): boolean {
  return (desc || "").toLowerCase().includes("message is not modified");
}

async function logTelegramAction(
  action: string,
  status: "success" | "error" | "info",
  orderNumber: string,
  details: string,
  payload: any,
  errorMsg?: string
) {
  try {
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    const logDoc = {
      id: logId,
      timestamp: new Date().toISOString(),
      action,
      status,
      orderNumber: orderNumber || "N/A",
      details,
      payload: JSON.stringify(payload || {}),
      error: errorMsg || ""
    };
    await setDoc(doc(db, "telegram_logs", logId), logDoc);
  } catch (err) {
    console.error("Failed to write telegram diagnostics log to Firestore:", err);
  }
}

/**
 * Reconstructs the original order message format.
 */
function buildOriginalMessageText(sale: Sale): string {
  const displayOrderNum = sale.orderNumber?.startsWith("#")
    ? sale.orderNumber
    : `#${sale.orderNumber || "?"}`;

  const courier =
    sale.deliveryType === "courier"
      ? sale.courierName || "Kuryer təyin edilməyib"
      : sale.cargoCompany || sale.deliveryBranchName || sale.deliveryType || "Kargo";

  const itemLines = (sale.items && sale.items.length > 0)
    ? sale.items.map((it: any, i: number) => {
        const name = it.productName || "Ayvelin 100 ml";
        const qty = it.qty || 1;
        const price = it.unitPrice ?? 40;
        return `${i + 1}. 📦 ${name} — ${qty} ədəd × ${price} AZN`;
      }).join("\n")
    : "1. 📦 Ayvelin 100 ml — 1 ədəd × 40 AZN";

  const deliveryLine = sale.deliveryCost && sale.deliveryCost > 0
    ? `\n🚛 Çatdırılma: ${sale.deliveryCost} AZN`
    : "";

  const noteLine = sale.notes && sale.notes.trim()
    ? `\n📝 Qeyd: ${sale.notes.trim()}`
    : "";

  const customerPhone = sale.customerPhone
    ? sale.customerPhone
    : "Nömrə yoxdur";

  let statusText = "Gözləyir ⏳";
  if (sale.status === "çatdırılıb") {
    statusText = "Çatdırıldı ✅";
  } else if (sale.status === "ləğv edilib") {
    statusText = "Ləğv olundu ❌";
  }

  return `🆕 Yeni Sifariş Qeydə Alındı!

🛍 Sifariş: ${displayOrderNum}
👤 Müştəri: ${sale.customerName || "Adsız Müştəri"}
📱 Telefon: ${customerPhone}
📍 Ünvan: ${sale.address || "Məlumat yoxdur"}

🧾 Məhsullar:
${itemLines}

💰 Cəm: ${sale.totalAmount ?? 0} AZN${deliveryLine}
🚚 Kuryer: ${courier}${noteLine}

⏳ Status: ${statusText}`;
}

/**
 * Helper to send a message via proxy or direct Bot API.
 */
async function sendMessageWithFallback(
  text: string,
  options?: { parseMode?: "HTML"; chatIdOverride?: string }
): Promise<{ success: boolean; messageId?: string; mode: "proxy" | "direct"; error?: string }> {
  // Only use backend proxy for plain-text messages when backend is available
  if (!options?.parseMode) {
    const proxyData = await tryBackendProxy<{ success?: boolean; message_id?: string; error?: string }>(
      "/api/telegram/send",
      {
        method: "POST",
        body: options?.chatIdOverride ? { text, chat_id: options.chatIdOverride } : { text },
      }
    );
    if (proxyData && proxyData.success && proxyData.message_id) {
      return { success: true, messageId: String(proxyData.message_id), mode: "proxy" };
    }
    if (proxyData && proxyData.success === false && proxyData.error) {
      // Proxy responded explicitly; still fall back to direct API in case proxy cache was stale
      console.warn("[Telegram] Proxy send failed, retrying directly:", proxyData.error);
    }
  }

  const { botToken, chatId } = await resolveTelegramCredentials();
  const targetChatId = options?.chatIdOverride || chatId;
  const payload: Record<string, any> = {
    chat_id: targetChatId,
    text,
  };
  if (options?.parseMode) {
    payload.parse_mode = options.parseMode;
  }

  const direct = await directTelegramApiCall(botToken, "sendMessage", payload);
  if (direct.ok && direct.result?.message_id) {
    return { success: true, messageId: String(direct.result.message_id), mode: "direct" };
  }
  return {
    success: false,
    mode: "direct",
    error: formatTelegramError(direct.description),
  };
}

/**
 * Sends a new order notification to the Telegram group.
 * Returns the message_id as a string if successful, otherwise null.
 */
export async function sendTelegramNewOrder(sale: Sale): Promise<string | null> {
  const text = buildOriginalMessageText(sale);
  const payload = { text };

  try {
    const res = await sendMessageWithFallback(text);
    if (res.success && res.messageId) {
      await logTelegramAction(
        "Yeni Sifariş Bildirişi",
        "success",
        sale.orderNumber,
        `Sifariş qrupa göndərildi (${res.mode === "direct" ? "Birbaşa API" : "Server"}). Mesaj ID: ${res.messageId}`,
        payload
      );
      return res.messageId;
    }

    throw new Error(res.error || "Telegram API mesajı qəbul etmədi.");
  } catch (error: any) {
    const friendly = formatTelegramError(error?.message || String(error));
    console.error("Error sending Telegram notification for order:", sale.orderNumber, error);
    await logTelegramAction(
      "Yeni Sifariş Bildirişi",
      "error",
      sale.orderNumber,
      `Göndərmə xətası: ${friendly}`,
      payload,
      friendly
    );
    return null;
  }
}

/**
 * Automatically syncs any order status change to the Telegram bot,
 * updating the existing Telegram message text or seamlessly creating a fresh
 * order message if the old message ID is missing, deleted, or uneditable.
 */
export async function syncOrderStatusToTelegram(
  sale: Sale,
  oldStatus: string,
  newStatus: "gözləyir" | "çatdırılıb" | "ləğv edilib"
): Promise<boolean> {
  const displayOld = oldStatus === "çatdırılıb" ? "Çatdırıldı ✅" : oldStatus === "ləğv edilib" ? "Ləğv olundu ❌" : "Gözləyir ⏳";
  const displayNew = newStatus === "çatdırılıb" ? "Çatdırıldı ✅" : newStatus === "ləğv edilib" ? "Ləğv olundu ❌" : "Gözləyir ⏳";

  try {
    const docRef = doc(db, "sales", sale.id);
    let botMessageId = sale.telegram_message_id || sale.telegramMessageId || "";

    try {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const data = snap.data();
        // Prefer bot-authored message IDs over user's incomingTelegramMessageId (which bots cannot edit)
        botMessageId =
          data.telegram_message_id ||
          data.telegramMessageId ||
          botMessageId ||
          "";
      }
    } catch {
      // Proceed with in-memory sale object if Firestore read fails
    }

    const updatedSale: Sale = { ...sale, status: newStatus };
    const updatedText = buildOriginalMessageText(updatedSale);

    // Helper: send fresh formatted order message and persist its new bot message ID
    const sendFreshAndSaveId = async (reasonNote: string): Promise<boolean> => {
      const sent = await sendMessageWithFallback(updatedText);
      if (sent.success && sent.messageId) {
        try {
          await updateDoc(docRef, {
            telegramMessageId: sent.messageId,
            telegram_message_id: sent.messageId,
          });
        } catch {
          // Non-fatal if doc was concurrently deleted
        }
        await logTelegramAction(
          "Sifariş Status Bildirişi (Yeni Mesaj)",
          "info",
          sale.orderNumber || "N/A",
          `${reasonNote} Yeni mesaj göndərildi (${displayOld} ➡️ ${displayNew}). Mesaj ID: ${sent.messageId}`,
          { orderId: sale.id, oldStatus, newStatus, messageId: sent.messageId }
        );
        return true;
      }
      throw new Error(sent.error || "Telegram-a yeni status mesajı göndərilə bilmədi.");
    };

    if (!botMessageId) {
      return await sendFreshAndSaveId("Əvvəlki bot mesaj ID-si tapılmadı.");
    }

    const editPayload = {
      message_id: Number(botMessageId),
      text: updatedText,
    };

    // 1. Try backend proxy if available
    const proxyRes = await tryBackendProxy<{ success?: boolean; error?: string }>("/api/telegram/edit", {
      method: "POST",
      body: editPayload,
    });

    if (proxyRes) {
      if (proxyRes.success || isMessageNotModifiedError(proxyRes.error)) {
        await logTelegramAction(
          "Sifariş Status Sinxronizasiyası",
          "success",
          sale.orderNumber || "N/A",
          `Mesaj güncəlləndi (${displayOld} ➡️ ${displayNew}). Mesaj ID: ${botMessageId}`,
          editPayload
        );
        return true;
      }
      if (isUneditableMessageError(proxyRes.error)) {
        return await sendFreshAndSaveId("Köhnə Telegram mesajı redaktə oluna bilmədi (silinib və ya başqa istifadəçiyə aiddir).");
      }
      // Fall through to direct API attempt before failing
    }

    // 2. Direct Telegram Bot API editMessageText
    const { botToken, chatId } = await resolveTelegramCredentials();
    const directRes = await directTelegramApiCall(botToken, "editMessageText", {
      chat_id: chatId,
      message_id: Number(botMessageId),
      text: updatedText,
    });

    if (directRes.ok || isMessageNotModifiedError(directRes.description)) {
      await logTelegramAction(
        "Sifariş Status Sinxronizasiyası",
        "success",
        sale.orderNumber || "N/A",
        `Mesaj güncəlləndi (Birbaşa API: ${displayOld} ➡️ ${displayNew}). Mesaj ID: ${botMessageId}`,
        editPayload
      );
      return true;
    }

    if (isUneditableMessageError(directRes.description)) {
      return await sendFreshAndSaveId("Köhnə Telegram mesajı tapılmadı və ya redaktə müddəti bitib.");
    }

    throw new Error(formatTelegramError(directRes.description));
  } catch (error: any) {
    const friendly = formatTelegramError(error?.message || String(error));
    console.error("Error synchronizing status to Telegram:", sale.orderNumber, error);
    await logTelegramAction(
      "Sifariş Status Sinxronizasiyası (Xəta)",
      "error",
      sale.orderNumber || "N/A",
      `Sinxronizasiya xətası: ${friendly}`,
      { orderId: sale.id, oldStatus, newStatus },
      friendly
    );
    return false;
  }
}

/**
 * Updates a Telegram message when the order is delivered.
 */
export async function updateTelegramOrderDelivered(sale: Sale): Promise<boolean> {
  return syncOrderStatusToTelegram(sale, "gözləyir", "çatdırılıb");
}

/**
 * Notifies backend (if connected) to refresh its cached Telegram credentials and clears local cache.
 */
export async function refreshTelegramCredentialsCache(): Promise<void> {
  invalidateTelegramCredentialsCache();
  await tryBackendProxy("/api/telegram/refresh-credentials", { method: "POST", body: {} });
}

/**
 * Verifies active token connection via Telegram getMe (Proxy with Direct Bot API fallback)
 */
export async function verifyTelegramBotConnection(): Promise<{ success: boolean; botName?: string; mode?: "proxy" | "direct"; error?: string }> {
  try {
    const proxyRes = await tryBackendProxy<{ success?: boolean; botName?: string; error?: string }>("/api/telegram/status");
    if (proxyRes && proxyRes.success) {
      return { success: true, botName: proxyRes.botName, mode: "proxy" };
    }

    const { botToken } = await resolveTelegramCredentials(true);
    const direct = await directTelegramApiCall(botToken, "getMe");
    if (direct.ok && direct.result) {
      const botName = direct.result.username || direct.result.first_name;
      return { success: true, botName, mode: "direct" };
    }
    return {
      success: false,
      mode: "direct",
      error: formatTelegramError(direct.description || proxyRes?.error),
    };
  } catch (err: any) {
    return { success: false, error: formatTelegramError(err?.message || String(err)) };
  }
}

/**
 * Sends a test push message to the chat group and logs the result
 */
export async function sendTelegramTestMessage(text: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const payload = { text };

  try {
    // Force fresh credentials before test so newly saved tokens apply immediately
    await resolveTelegramCredentials(true);

    const proxyRes = await tryBackendProxy<{ success?: boolean; messageId?: string; error?: string }>(
      "/api/telegram/test",
      { method: "POST", body: payload }
    );
    if (proxyRes && proxyRes.success) {
      await logTelegramAction(
        "Sınaq Mesajı Göndərilməsi",
        "success",
        "TEST",
        `Sınaq mesajı qrupa göndərildi (Server). Mesaj ID: ${proxyRes.messageId}`,
        payload
      );
      return { success: true, messageId: proxyRes.messageId };
    }

    const directRes = await sendMessageWithFallback(text);
    if (directRes.success) {
      await logTelegramAction(
        "Sınaq Mesajı Göndərilməsi",
        "success",
        "TEST",
        `Sınaq mesajı qrupa göndərildi (Birbaşa API). Mesaj ID: ${directRes.messageId}`,
        payload
      );
      return { success: true, messageId: directRes.messageId };
    }

    throw new Error(directRes.error || proxyRes?.error || "Uğursuz API cavabı.");
  } catch (err: any) {
    const friendly = formatTelegramError(err?.message || String(err));
    console.error("Telegram test message failed:", err);
    await logTelegramAction(
      "Sınaq Mesajı Göndərilməsi",
      "error",
      "TEST",
      `Sınaq mesajı xətası: ${friendly}`,
      payload,
      friendly
    );
    return { success: false, error: friendly };
  }
}

// --- Client-side Daily Report Builder (Direct Fallback for Android / Standalone) ---

function escapeReportHTML(text: any): string {
  if (text === undefined || text === null) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getBakuDateParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Baku",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    displayDate: `${map.day}.${map.month}.${map.year}`,
  };
}

function coerceToISO(val: any): string {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val.toDate === "function") return val.toDate().toISOString();
  if (typeof val.seconds === "number") return new Date(val.seconds * 1000).toISOString();
  return "";
}

function getBakuYMDFromVal(val: any): string {
  const iso = coerceToISO(val);
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso.split("T")[0] || "";
  return getBakuDateParts(d).dateStr;
}

function chunkTelegramHTML(text: string, maxLen = 3900): string[] {
  if (text.length <= maxLen) return [text];
  const lines = text.split("\n");
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    if ((current + "\n" + line).length > maxLen) {
      if (current) chunks.push(current);
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function generateAndSendDailyReportDirectly(): Promise<{ success: boolean; error?: string }> {
  const todayInfo = getBakuDateParts(new Date());
  const todayStr = todayInfo.dateStr;
  const yesterdayDate = new Date(`${todayStr}T12:00:00+04:00`);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayStr = getBakuDateParts(yesterdayDate).dateStr;

  const currentMonth = todayStr.substring(0, 7);
  const [y, m] = todayStr.split("-").map(Number);
  const lastMonth = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`;

  const [salesSnap, expensesSnap] = await Promise.all([
    getDocs(collection(db, "sales")),
    getDocs(collection(db, "expenses")),
  ]);

  const sales: Sale[] = salesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  const expenses: Expense[] = expensesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));

  const getSaleReportDate = (s: Sale) => {
    if (s.status === "çatdırılıb") {
      const del = s.delivery_date || s.deliveredAt;
      if (del) return getBakuYMDFromVal(del);
    }
    return getBakuYMDFromVal(s.createdAt || s.order_created_at);
  };
  const getExpenseDate = (e: Expense) => getBakuYMDFromVal(e.date || (e as any).createdAt);

  const todayCreated = sales.filter((s) => getBakuYMDFromVal(s.createdAt) === todayStr);
  const todayProductCount = todayCreated
    .filter((s) => s.status !== "ləğv edilib")
    .reduce((acc, s) => acc + (s.items || []).reduce((sum, it) => sum + (Number(it.qty) || 0), 0), 0);
  const todayDelivered = sales.filter((s) => s.status === "çatdırılıb" && getSaleReportDate(s) === todayStr);
  const todaySalesAmount = todayDelivered.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);
  const todayExpensesAmount = expenses
    .filter((e) => getExpenseDate(e) === todayStr)
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const todayProfit = todaySalesAmount - todayExpensesAmount;

  const thisMonthCreated = sales.filter((s) => getBakuYMDFromVal(s.createdAt).startsWith(currentMonth));
  const thisMonthProductCount = thisMonthCreated
    .filter((s) => s.status !== "ləğv edilib")
    .reduce((acc, s) => acc + (s.items || []).reduce((sum, it) => sum + (Number(it.qty) || 0), 0), 0);
  const thisMonthDelivered = sales.filter(
    (s) => s.status === "çatdırılıb" && getSaleReportDate(s).startsWith(currentMonth)
  );
  const thisMonthSalesAmount = thisMonthDelivered.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);
  const thisMonthExpensesAmount = expenses
    .filter((e) => getExpenseDate(e).startsWith(currentMonth))
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const thisMonthProfit = thisMonthSalesAmount - thisMonthExpensesAmount;

  const yesterdaySalesAmount = sales
    .filter((s) => s.status === "çatdırılıb" && getSaleReportDate(s) === yesterdayStr)
    .reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);
  const yesterdayExpensesAmount = expenses
    .filter((e) => getExpenseDate(e) === yesterdayStr)
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const yesterdayProfit = yesterdaySalesAmount - yesterdayExpensesAmount;

  const lastMonthSalesAmount = sales
    .filter((s) => s.status === "çatdırılıb" && getSaleReportDate(s).startsWith(lastMonth))
    .reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);
  const lastMonthExpensesAmount = expenses
    .filter((e) => getExpenseDate(e).startsWith(lastMonth))
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const lastMonthProfit = lastMonthSalesAmount - lastMonthExpensesAmount;

  const pct = (cur: number, prev: number) =>
    prev !== 0 ? ((cur - prev) / Math.abs(prev)) * 100 : cur !== 0 ? 100 : 0;
  const formatTrend = (p: number) => {
    const r = Math.round(Math.abs(p) * 10) / 10;
    return p >= 0 ? `📈 +${r}%` : `📉 -${r}%`;
  };

  const formatOrderLines = (list: Sale[]) =>
    list.length === 0
      ? "<i>Siyahı boşdur</i>"
      : list
          .map((o, idx) => {
            const name = escapeReportHTML(o.customerName || "Adsız Müştəri");
            const phone = escapeReportHTML(o.customerPhone || "Nömrə yoxdur");
            const addr = escapeReportHTML(o.address || "Ünvan yoxdur");
            return `${idx + 1}. <b>${name}</b>\n   📱 Nömrə: ${phone}\n   📍 Ünvan: ${addr}`;
          })
          .join("\n");

  const pendingOrders = sales.filter((s) => s.status === "gözləyir");
  const todayCancelledCount = sales.filter((s) => {
    if (s.status !== "ləğv edilib") return false;
    const cancelHist = (s.statusHistory || []).filter((h) => h.status === "ləğv edilib");
    const dt = cancelHist.length > 0 ? cancelHist[cancelHist.length - 1].changedAt : s.createdAt;
    return getBakuYMDFromVal(dt) === todayStr;
  }).length;

  const reportHTML = `📅 <b>Tarix:</b> ${todayInfo.displayDate}

<b><u>Günlük Nəticə</u></b>
📦 <b>Məhsul sayı:</b> ${todayProductCount}
🛒 <b>Sifariş sayı:</b> ${todayCreated.length}
💰 <b>Günlük satış məbləği:</b> ${todaySalesAmount} AZN
💸 <b>Günlük xərc:</b> ${todayExpensesAmount} AZN
📈 <b>Günlük gəlir:</b> ${todayProfit} AZN

<b><u>Aylıq Nəticə</u></b>
📦 <b>Bu ay satılan məhsul sayı:</b> ${thisMonthProductCount}
🛒 <b>Bu ay sifariş sayı:</b> ${thisMonthCreated.length}
💰 <b>Bu ay satış məbləği:</b> ${thisMonthSalesAmount} AZN
💸 <b>Bu ay xərc:</b> ${thisMonthExpensesAmount} AZN
📈 <b>Bu ay gəlir:</b> ${thisMonthProfit} AZN

<b><u>Müqayisəli Analitika</u></b>
Bugünkü satış dünənlə müqayisədə: ${formatTrend(pct(todaySalesAmount, yesterdaySalesAmount))}
Bugünkü gəlir dünənlə müqayisədə: ${formatTrend(pct(todayProfit, yesterdayProfit))}
Bu ayın satışları keçən ayla müqayisədə: ${formatTrend(pct(thisMonthSalesAmount, lastMonthSalesAmount))}
Bu ayın gəliri keçən ayla müqayisədə: ${formatTrend(pct(thisMonthProfit, lastMonthProfit))}

<b><u>Sifariş Statusları</u></b>
<b>Qeydə Alınmış Sifarişlər (${todayCreated.length})</b>
${formatOrderLines(todayCreated)}

<b>Gözləyən Sifarişlər (${pendingOrders.length})</b>
${formatOrderLines(pendingOrders)}

<b>Çatdırılan Sifarişlər:</b> ${todayDelivered.length}
<b>Ləğv Edilmiş Sifarişlər:</b> ${todayCancelledCount}

📅 <i>Ayvel Sistem | Ağıllı Hesabat</i>`;

  const chunks = chunkTelegramHTML(reportHTML);
  for (const chunk of chunks) {
    const res = await sendMessageWithFallback(chunk, { parseMode: "HTML" });
    if (!res.success) {
      return { success: false, error: res.error };
    }
  }
  return { success: true };
}

/**
 * Sends a formatted HTML report (e.g., from Monitoring Agents) to Telegram
 * using safe chunking and direct Bot API support on Android/Web.
 */
export async function sendTelegramFormattedHtml(
  htmlText: string,
  actionLabel = "Agent Hesabatı"
): Promise<{ success: boolean; error?: string }> {
  try {
    await resolveTelegramCredentials(true);
    const chunks = chunkTelegramHTML(htmlText);
    for (const chunk of chunks) {
      const res = await sendMessageWithFallback(chunk, { parseMode: "HTML" });
      if (!res.success) {
        throw new Error(res.error || "Telegram mesajı göndərilə bilmədi.");
      }
    }
    await logTelegramAction(
      actionLabel,
      "success",
      "AGENT",
      `${actionLabel} uğurla Telegram qrupuna göndərildi (${chunks.length} hissə).`,
      { length: htmlText.length }
    );
    return { success: true };
  } catch (err: any) {
    const friendly = formatTelegramError(err?.message || String(err));
    await logTelegramAction(
      actionLabel,
      "error",
      "AGENT",
      `${actionLabel} göndərmə xətası: ${friendly}`,
      {},
      friendly
    );
    return { success: false, error: friendly };
  }
}

/**
 * Sends a real-time test of the full daily report and logs the result.
 * Works via Express backend when connected, or generates & sends directly from Firestore on mobile/standalone.
 */
export async function sendTelegramReportTest(): Promise<{ success: boolean; error?: string }> {
  try {
    await resolveTelegramCredentials(true);
    const proxyRes = await tryBackendProxy<{ success?: boolean; error?: string }>("/api/telegram/report-test", {
      method: "POST",
      body: {},
    });

    if (proxyRes && proxyRes.success) {
      await logTelegramAction(
        "Gün Sonu Hesabat Sınağı",
        "success",
        "REPORT_TEST",
        "Sınaq gün sonu hesabatı uğurla qrupa göndərildi (Server).",
        {}
      );
      return { success: true };
    }

    const directRes = await generateAndSendDailyReportDirectly();
    if (directRes.success) {
      await logTelegramAction(
        "Gün Sonu Hesabat Sınağı",
        "success",
        "REPORT_TEST",
        "Sınaq gün sonu hesabatı uğurla tərtib edilərək qrupa göndərildi (Birbaşa API).",
        {}
      );
      return { success: true };
    }

    throw new Error(directRes.error || proxyRes?.error || "Uğursuz API hesabat cavabı.");
  } catch (err: any) {
    const friendly = formatTelegramError(err?.message || String(err));
    console.error("Telegram report test failed:", err);
    await logTelegramAction(
      "Gün Sonu Hesabat Sınağı",
      "error",
      "REPORT_TEST",
      `Hesabat sınaq xətası: ${friendly}`,
      {},
      friendly
    );
    return { success: false, error: friendly };
  }
}

/**
 * Triggers a manual sync sweep of the Telegram Bot updates to parse manual entries
 */
export async function triggerTelegramManualSync(): Promise<{
  success: boolean;
  processedCount: number;
  duplicatedCount: number;
  info?: string;
  error?: string;
}> {
  try {
    const proxyRes = await tryBackendProxy<{
      success?: boolean;
      processedCount?: number;
      duplicatedCount?: number;
      info?: string;
      error?: string;
    }>("/api/telegram/manual-check", { method: "POST", body: {} });

    if (proxyRes) {
      return {
        success: proxyRes.success !== false,
        processedCount: proxyRes.processedCount || 0,
        duplicatedCount: proxyRes.duplicatedCount || 0,
        info: proxyRes.info,
        error: proxyRes.error,
      };
    }

    // No Express backend connected (e.g., standalone Android APK): check direct Bot API health cleanly
    const botStatus = await verifyTelegramBotConnection();
    if (!botStatus.success) {
      return {
        success: false,
        processedCount: 0,
        duplicatedCount: 0,
        error: botStatus.error || "Telegram bot bağlantısı yoxlanıla bilmədi.",
      };
    }

    return {
      success: true,
      processedCount: 0,
      duplicatedCount: 0,
      info: `Bot (@${botStatus.botName}) birbaşa əlaqədədir. Qrup mesajlarından AI ilə avtomatik sifariş oxumaq üçün Ayarlar > Mobil Server Bağlantısı bölməsində aktiv backend server ünvanı təyin edilməlidir.`,
    };
  } catch (err: any) {
    return {
      success: false,
      processedCount: 0,
      duplicatedCount: 0,
      error: formatTelegramError(err?.message || String(err)),
    };
  }
}
