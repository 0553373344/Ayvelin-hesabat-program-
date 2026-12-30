const admin = require("firebase-admin");
const DEFAULT_TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "8774875697:AAEfnXAQqUWgY1fGqV12H0DFkGycoM5jEBU";
const DEFAULT_TELEGRAM_GROUP_CHAT_ID = process.env.TELEGRAM_GROUP_CHAT_ID || "-1003879283343";

async function resolveTelegramConfig() {
  let botToken = DEFAULT_TELEGRAM_BOT_TOKEN;
  let chatId = DEFAULT_TELEGRAM_GROUP_CHAT_ID;
  try {
    const db = admin.firestore();
    const snap = await db.collection("settings").doc("general").get();
    if (snap.exists) {
      const data = snap.data() || {};
      if (typeof data.telegramBotToken === "string" && data.telegramBotToken.trim()) {
        botToken = data.telegramBotToken.trim();
      }
      if (typeof data.telegramChatId === "string" && data.telegramChatId.trim()) {
        chatId = data.telegramChatId.trim();
      }
    }
  } catch (err) {
    console.warn("[functions/telegramService] Failed reading settings/general, using fallback config:", err.message || err);
  }
  return { botToken, chatId };
}

/**
 * Send a new order notification to the Telegram group.
 * @param {object} order - The order document data from Firestore 
 * @returns {Promise<number|null>} - The message_id or null on error
 */
async function sendNewOrderToTelegram(order) {
  try {
    const { botToken, chatId } = await resolveTelegramConfig();
    const rawOrderNumber = order.orderNumber || "Məlum deyil";
    const orderNumber = rawOrderNumber.startsWith("#") ? rawOrderNumber : `#${rawOrderNumber}`;
    const customerName = order.customerName || "Adsız Müştəri";
    const phone = order.phone || order.customerPhone || "Məlumat yoxdur";
    const address = order.address || "Məlumat yoxdur";
    const totalAmount = order.totalAmount !== undefined ? order.totalAmount : 40;
    const courierName = order.deliveryType === "courier"
      ? (order.courierName || "Təyin edilməyib")
      : (order.cargoCompany || order.deliveryType || "Təyin edilməyib");
    const items = order.items || [];
    const itemsText = items.map(it => `📦 Məhsul: ${it.productName}\n🔢 Sayı: ${it.qty} dənə (${it.unitPrice} AZN-dən)`).join("\n");

    const text = `🆕 Yeni Sifariş!
🔢 Sifariş: ${orderNumber}
👤 Müştəri: ${customerName}
📱 Telefon: ${phone}
📍 Ünvan: ${address}
${itemsText}
💰 Məbləğ: ${totalAmount} AZN
🚚 Kuryer: ${courierName}
⏳ Status: Gözləyir`;

    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Telegram API Error: ${errText}`);
    }

    const resJson = await response.json();
    if (resJson.ok && resJson.result) {
      return resJson.result.message_id;
    }
    return null;
  } catch (error) {
    console.error("[sendNewOrderToTelegram] Error:", error);
    return null;
  }
}

/**
 * Update/Edit a Telegram order status to Delivered
 * @param {number|string} telegramMessageId - The Telegram message ID to edit
 * @param {object} orderData - The order details to reconstruct the message
 */
async function markOrderDelivered(telegramMessageId, orderData) {
  if (!telegramMessageId) {
    console.error("[markOrderDelivered] Cannot update message: telegramMessageId is missing.");
    return;
  }

  try {
    const { botToken, chatId } = await resolveTelegramConfig();
    const rawOrderNumber = orderData.orderNumber || "Məlum deyil";
    const orderNumber = rawOrderNumber.startsWith("#") ? rawOrderNumber : `#${rawOrderNumber}`;
    const customerName = orderData.customerName || "Adsız Müştəri";
    const phone = orderData.phone || orderData.customerPhone || "Məlumat yoxdur";
    const address = orderData.address || "Məlumat yoxdur";
    const totalAmount = orderData.totalAmount !== undefined ? orderData.totalAmount : 40;
    const courierName = orderData.deliveryType === "courier"
      ? (orderData.courierName || "Təyin edilməyib")
      : (orderData.cargoCompany || orderData.deliveryType || "Təyin edilməyib");
    const items = orderData.items || [];
    const itemsText = items.map(it => `📦 Məhsul: ${it.productName}\n🔢 Sayı: ${it.qty} dənə (${it.unitPrice} AZN-dən)`).join("\n");

    let statusText = "Gözləyir ⏳";
    if (orderData.status === "çatdırılıb") {
      statusText = "Çatdırıldı ✅";
    } else if (orderData.status === "ləğv edilib") {
      statusText = "Ləğv olundu ❌";
    }

    const updatedText = `🆕 Yeni Sifariş!
🔢 Sifariş: ${orderNumber}
👤 Müştəri: ${customerName}
📱 Telefon: ${phone}
📍 Ünvan: ${address}
${itemsText}
💰 Məbləğ: ${totalAmount} AZN
🚚 Kuryer: ${courierName}
⏳ Status: ${statusText}`;

    const response = await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: Number(telegramMessageId),
        text: updatedText
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      if (errText.toLowerCase().includes("message is not modified")) {
        console.log(`[markOrderDelivered] Telegram message already updated.`);
      } else {
        console.error(`[markOrderDelivered] Telegram edit failed: ${errText}`);
      }
    }
  } catch (error) {
    console.error("[markOrderDelivered] Error:", error);
  }
}

module.exports = {
  sendNewOrderToTelegram,
  markOrderDelivered
};
