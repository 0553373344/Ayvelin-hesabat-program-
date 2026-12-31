import { Sale } from "../types";

/**
 * Formats an Azerbaijani phone number into international WhatsApp digits (e.g., 994501234567).
 */
export function toWhatsAppPhone(phone?: string): string {
  if (!phone) return "";
  let digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (digits.startsWith("0") && digits.length === 10) {
    digits = `994${digits.slice(1)}`;
  } else if (digits.length === 9) {
    digits = `994${digits}`;
  }
  return digits;
}

/**
 * Builds a clean, polite Azerbaijani WhatsApp order summary message for a customer.
 */
export function buildWhatsAppOrderMessage(sale: Sale, businessName = "Ayvelin"): string {
  const orderNum = sale.orderNumber?.startsWith("#") ? sale.orderNumber : `#${sale.orderNumber || ""}`;
  const itemsText = (sale.items || [])
    .map((it, idx) => `${idx + 1}. ${it.productName} — ${it.qty} ədəd × ${it.unitPrice} AZN`)
    .join("\n");

  const statusLabel =
    sale.status === "çatdırılıb"
      ? "Çatdırıldı ✅"
      : sale.status === "ləğv edilib"
      ? "Ləğv edilib ❌"
      : "Hazırlanır / Çatdırılmada 🚚";

  return [
    `Salam ${sale.customerName || "hörmətli müştəri"}!`,
    `${businessName} sifarişinizin məlumatları:`,
    "",
    `🛍 Sifariş: ${orderNum}`,
    itemsText ? `📦 Məhsullar:\n${itemsText}` : "",
    sale.address ? `📍 Ünvan: ${sale.address}` : "",
    `💰 Məbləğ: ${sale.totalAmount} AZN`,
    `📌 Status: ${statusLabel}`,
    "",
    `Təşəkkür edirik! 🌟`,
  ]
    .filter((line) => line !== undefined)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

export function openWhatsAppOrder(sale: Sale, businessName = "Ayvelin"): boolean {
  const phone = toWhatsAppPhone(sale.customerPhone);
  if (!phone) return false;
  const text = buildWhatsAppOrderMessage(sale, businessName);
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

/**
 * Builds a standalone printable HTML receipt for Android Share / Print export.
 */
export function buildOrderReceiptHtml(sale: Sale, businessName = "Ayvelin"): string {
  const esc = (v: any) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const rows = (sale.items || [])
    .map(
      (it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${esc(it.productName)}</td>
        <td style="text-align:center">${it.qty}</td>
        <td style="text-align:right">${it.unitPrice} AZN</td>
        <td style="text-align:right"><b>${it.total ?? it.qty * it.unitPrice} AZN</b></td>
      </tr>`
    )
    .join("");

  const courier =
    sale.deliveryType === "courier"
      ? sale.courierName || "Kuryer"
      : sale.cargoCompany || sale.deliveryBranchName || sale.deliveryType;

  return `<!DOCTYPE html>
<html lang="az">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Qaimə #${esc(sale.orderNumber)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111; max-width: 680px; margin: 24px auto; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
    .brand { font-size: 22px; font-weight: 800; }
    .meta { font-size: 12px; color: #555; text-align: right; }
    .info { background: #f6f8fa; border-radius: 10px; padding: 12px 14px; font-size: 13px; line-height: 1.6; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 16px; }
    th, td { border-bottom: 1px solid #e5e7eb; padding: 8px 6px; text-align: left; }
    th { background: #f3f4f6; font-size: 11px; text-transform: uppercase; color: #4b5563; }
    .summary { display: flex; justify-content: flex-end; }
    .summary-box { min-width: 220px; font-size: 14px; }
    .summary-row { display: flex; justify-content: space-between; padding: 4px 0; }
    .summary-total { font-size: 17px; font-weight: 800; border-top: 2px solid #111; padding-top: 8px; margin-top: 6px; }
    .footer { margin-top: 28px; text-align: center; font-size: 11px; color: #6b7280; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">${esc(businessName)}</div>
      <div style="font-size:12px;color:#555;">Sifariş Qaiməsi</div>
    </div>
    <div class="meta">
      <div><b>Sifariş:</b> #${esc(sale.orderNumber)}</div>
      <div><b>Tarix:</b> ${esc(new Date(sale.createdAt).toLocaleString("az-AZ"))}</div>
      <div><b>Status:</b> ${esc(sale.status)}</div>
    </div>
  </div>
  <div class="info">
    <div><b>Müştəri:</b> ${esc(sale.customerName)}</div>
    <div><b>Telefon:</b> ${esc(sale.customerPhone || "Yoxdur")}</div>
    <div><b>Ünvan:</b> ${esc(sale.address || "Yoxdur")}</div>
    <div><b>Çatdırılma:</b> ${esc(courier)}</div>
    ${sale.notes ? `<div><b>Qeyd:</b> ${esc(sale.notes)}</div>` : ""}
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Məhsul</th>
        <th style="text-align:center">Say</th>
        <th style="text-align:right">Qiymət</th>
        <th style="text-align:right">Cəm</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="summary">
    <div class="summary-box">
      ${sale.discountAmount ? `<div class="summary-row"><span>Endirim:</span><span>-${sale.discountAmount} AZN</span></div>` : ""}
      ${sale.deliveryCost ? `<div class="summary-row"><span>Çatdırılma:</span><span>${sale.deliveryCost} AZN</span></div>` : ""}
      <div class="summary-row summary-total"><span>Yekun Məbləğ:</span><span>${sale.totalAmount} AZN</span></div>
    </div>
  </div>
  <div class="footer">${esc(businessName)} Hesabat Sistemi</div>
</body>
</html>`;
}
