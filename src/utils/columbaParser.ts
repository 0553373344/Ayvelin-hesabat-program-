export type ColumbaDateFilterMode = "today_created" | "today_all" | "recent";

export interface ColumbaProduct {
  id: string;
  systemCode: string;
  productCode: string;
  name: string;
  category: string;
  price: number;
  stock: number;
}

export interface ColumbaOrderItem {
  systemCode: string;
  productCode: string;
  name: string;
  qty: number;
  subtotal: number;
  unitPrice: number;
  status: string;
}

export interface ColumbaOrderSummary {
  id: string;
  orderNo: string;
  pickupAddress: string;
  buyerAddress: string;
  buyerName: string;
  buyerPhone: string;
  region: string;
  codAmount: number;
  collectedPayment: string;
  orderStatus: string;
  deliveryStatus: string;
  payoutStatus: string;
  deliveryNote: string;
  scheduledDateStr: string;
  scheduledYMD: string;
  completedDateStr: string;
  completedYMD: string;
  detailUrl: string;
}

export interface ColumbaOrderDetail {
  id: string;
  orderNo: string;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: string;
  region: string;
  orderStatus: string;
  deliveryStatus: string;
  mappedStatus: "gözləyir" | "çatdırılıb" | "ləğv edilib";
  totalAmount: number;
  codAmount: number;
  collectedPayment: string;
  paymentStatus: string;
  courierNote: string;
  buyerNote: string;
  deliveryNote: string;
  createdDateStr: string;
  createdYMD: string;
  createdISO: string;
  scheduledDateStr: string;
  scheduledYMD: string;
  deliveredDateStr: string;
  deliveredYMD: string;
  deliveredISO?: string;
  items: ColumbaOrderItem[];
}

export interface ColumbaSnapshot {
  products: ColumbaProduct[];
  orders: ColumbaOrderDetail[];
  totalWarehouseStock: number;
  fetchedAt: string;
  targetYMD: string;
  dateFilter: ColumbaDateFilterMode;
}

const AZ_MONTHS: Record<string, number> = {
  yan: 1,
  yanvar: 1,
  jan: 1,
  fev: 2,
  fevral: 2,
  feb: 2,
  mar: 3,
  mart: 3,
  apr: 4,
  aprel: 4,
  may: 5,
  iyn: 6,
  iyun: 6,
  jun: 6,
  iyl: 7,
  iyul: 7,
  jul: 7,
  avq: 8,
  avqust: 8,
  aug: 8,
  sen: 9,
  sentyabr: 9,
  sep: 9,
  okt: 10,
  oktyabr: 10,
  oct: 10,
  noy: 11,
  noyabr: 11,
  nov: 11,
  dek: 12,
  dekabr: 12,
  dec: 12,
};

export function decodeHtmlEntities(input: string): string {
  if (!input) return "";
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

export function stripHtmlTags(html: string): string {
  if (!html) return "";
  const withNewlines = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd)>/gi, "\n");
  const stripped = decodeHtmlEntities(withNewlines.replace(/<[^>]+>/g, " "));
  return stripped
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .replace(/\s+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function stripHtmlInline(html: string): string {
  return stripHtmlTags(html).replace(/\n+/g, " ").replace(/\s{2,}/g, " ").trim();
}

export function parseNumber(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/\s+/g, "").replace(",", ".");
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

/**
 * Parses Azerbaijani dates rendered by Columba.az (Filament):
 * e.g. "30 dek, 2026 12:08", "29 dek, 2026 23:20", "30 dek, 2026", "2026-12-30 12:08"
 */
export function parseColumbaDate(raw: string): { ymd: string; iso: string } {
  const text = (raw || "").trim();
  if (!text || text === "-" || text.toLowerCase() === "yoxdur") {
    return { ymd: "", iso: "" };
  }

  // ISO-like fallback: YYYY-MM-DD (HH:mm(:ss)?)
  const isoMatch = text.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const [, y, m, d, hh = "12", mm = "00", ss = "00"] = isoMatch;
    const ymd = `${y}-${m}-${d}`;
    return { ymd, iso: `${ymd}T${hh}:${mm}:${ss}+04:00` };
  }

  // DD.MM.YYYY (HH:mm)?
  const dotMatch = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (dotMatch) {
    const [, dRaw, mRaw, y, hh = "12", mm = "00"] = dotMatch;
    const ymd = `${y}-${mRaw.padStart(2, "0")}-${dRaw.padStart(2, "0")}`;
    return { ymd, iso: `${ymd}T${hh.padStart(2, "0")}:${mm}:00+04:00` };
  }

  // Filament Azerbaijani format: "30 dek, 2026 12:08" or "30 dek, 2026"
  const azMatch = text
    .toLowerCase()
    .match(/(\d{1,2})\s+([a-zəğıöüşç]+),?\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i);
  if (azMatch) {
    const [, dRaw, monRaw, y, hh = "12", mm = "00", ss = "00"] = azMatch;
    const monthNum = AZ_MONTHS[monRaw.slice(0, 3)] || AZ_MONTHS[monRaw];
    if (monthNum) {
      const mStr = String(monthNum).padStart(2, "0");
      const dStr = dRaw.padStart(2, "0");
      const ymd = `${y}-${mStr}-${dStr}`;
      return {
        ymd,
        iso: `${ymd}T${hh.padStart(2, "0")}:${mm}:${ss}+04:00`,
      };
    }
  }

  return { ymd: "", iso: "" };
}

export function getBakuTodayYMDString(): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Baku",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function mapColumbaOrderStatus(
  orderStatus: string,
  deliveryStatus: string
): "gözləyir" | "çatdırılıb" | "ləğv edilib" {
  const combined = `${orderStatus || ""} ${deliveryStatus || ""}`.toLowerCase();
  if (
    combined.includes("ləğv") ||
    combined.includes("legv") ||
    combined.includes("imtina") ||
    combined.includes("cancel")
  ) {
    return "ləğv edilib";
  }
  if (
    combined.includes("tamamlan") ||
    combined.includes("çatdırıld") ||
    combined.includes("catdirild") ||
    combined.includes("təhvil") ||
    combined.includes("tehvil")
  ) {
    return "çatdırılıb";
  }
  return "gözləyir";
}

export function mapColumbaPaymentStatus(
  collectedPayment: string,
  mappedStatus: "gözləyir" | "çatdırılıb" | "ləğv edilib"
): string {
  const low = (collectedPayment || "").toLowerCase();
  if (low.includes("kart") || low.includes("card")) {
    return "Ödənilib (Kart)";
  }
  if (low.includes("nağd") || low.includes("nagd") || low.includes("cash")) {
    return "Ödənilib (Nağd)";
  }
  if (mappedStatus === "çatdırılıb") {
    return "Ödənilib";
  }
  if (mappedStatus === "ləğv edilib") {
    return "Ləğv edilib";
  }
  return "Ödənilməyib";
}

/**
 * Extracts CSRF token and Filament Livewire login snapshot from GET /sifarisci/login HTML.
 */
export function extractCsrfAndLoginSnapshot(loginHtml: string): {
  csrfToken: string;
  snapshot: string;
} {
  const csrfMatch =
    loginHtml.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i) ||
    loginHtml.match(/<meta\s+content=["']([^"']+)["']\s+name=["']csrf-token["']/i) ||
    loginHtml.match(/name=["']_token["']\s+value=["']([^"']+)["']/i);
  const csrfToken = csrfMatch ? decodeHtmlEntities(csrfMatch[1]) : "";

  const snapshotRegex = /wire:snapshot=["']([^"']+)["']/gi;
  let snapshot = "";
  let firstSnapshot = "";
  let match: RegExpExecArray | null;
  while ((match = snapshotRegex.exec(loginHtml)) !== null) {
    const decoded = decodeHtmlEntities(match[1]);
    if (!firstSnapshot) firstSnapshot = decoded;
    if (decoded.includes("auth.login") || decoded.includes("authenticate") || decoded.includes('"email"')) {
      snapshot = decoded;
      break;
    }
  }
  if (!snapshot) snapshot = firstSnapshot;

  return { csrfToken, snapshot };
}

function extractTableRowsHtml(html: string): string[] {
  const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  const scope = tbodyMatch ? tbodyMatch[1] : html;
  const rows: string[] = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let m: RegExpExecArray | null;
  while ((m = trRegex.exec(scope)) !== null) {
    if (/<td\b/i.test(m[1])) {
      rows.push(m[1]);
    }
  }
  return rows;
}

function extractCellsHtml(rowHtml: string): string[] {
  const cells: string[] = [];
  const tdRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  let m: RegExpExecArray | null;
  while ((m = tdRegex.exec(rowHtml)) !== null) {
    cells.push(m[1]);
  }
  return cells;
}

/**
 * Parses GET /sifarisci/products table into ColumbaProduct[]
 * Columns: [Sistem kodu, Məhsulun kodu, Məhsulun adı, Kateqoriya, Qiymət, Stok sayı, Actions]
 */
export function parseColumbaProductsHtml(html: string): ColumbaProduct[] {
  const rows = extractTableRowsHtml(html);
  const products: ColumbaProduct[] = [];

  for (const rowHtml of rows) {
    const cells = extractCellsHtml(rowHtml);
    if (cells.length < 6) continue;

    // Some Filament tables prepend a checkbox column
    const hasCheckboxFirst = /type=["']checkbox["']/i.test(cells[0]);
    const offset = hasCheckboxFirst ? 1 : 0;
    if (cells.length < offset + 6) continue;

    const systemCode = stripHtmlInline(cells[offset]);
    const productCode = stripHtmlInline(cells[offset + 1]);
    const name = stripHtmlInline(cells[offset + 2]);
    const category = stripHtmlInline(cells[offset + 3]);
    const priceText = stripHtmlInline(cells[offset + 4]);
    const stockText = stripHtmlInline(cells[offset + 5]);

    if (!name && !systemCode) continue;

    const idMatch = rowHtml.match(/\/sifarisci\/products\/(\d+)/i);
    const id = idMatch ? idMatch[1] : systemCode || productCode || String(products.length + 1);

    products.push({
      id,
      systemCode,
      productCode,
      name,
      category: category || "Digər",
      price: parseNumber(priceText),
      stock: Math.max(0, Math.round(parseNumber(stockText))),
    });
  }

  return products;
}

/**
 * Parses GET /sifarisci/orders?activeTab=all table into ColumbaOrderSummary[]
 */
export function parseColumbaOrdersListHtml(html: string): ColumbaOrderSummary[] {
  const rows = extractTableRowsHtml(html);
  const orders: ColumbaOrderSummary[] = [];

  for (const rowHtml of rows) {
    const cells = extractCellsHtml(rowHtml);
    if (cells.length < 10) continue;

    const hasCheckboxFirst = /type=["']checkbox["']/i.test(cells[0]);
    const o = hasCheckboxFirst ? 1 : 0;
    if (cells.length < o + 14) continue;

    const orderNoRaw = stripHtmlInline(cells[o]);
    const idMatch =
      rowHtml.match(/\/sifarisci\/orders\/(\d+)/i) || orderNoRaw.match(/#?(\d{3,})/);
    if (!idMatch) continue;

    const id = idMatch[1];
    const orderNo = orderNoRaw.startsWith("#") ? orderNoRaw : `#${id}`;
    const pickupAddress = stripHtmlInline(cells[o + 1]);
    const buyerAddress = stripHtmlInline(cells[o + 2]);
    const buyerName = stripHtmlInline(cells[o + 3]);
    const buyerPhone = stripHtmlInline(cells[o + 4]);
    const region = stripHtmlInline(cells[o + 5]);
    const codAmount = parseNumber(stripHtmlInline(cells[o + 6]));
    const collectedPayment = stripHtmlInline(cells[o + 7]);
    const orderStatus = stripHtmlInline(cells[o + 8]);
    const deliveryStatus = stripHtmlInline(cells[o + 9]);
    const payoutStatus = stripHtmlInline(cells[o + 10]);
    const deliveryNote = stripHtmlInline(cells[o + 11]);
    const scheduledDateStr = stripHtmlInline(cells[o + 12]);
    const completedDateStr = stripHtmlInline(cells[o + 13]);

    const scheduledParsed = parseColumbaDate(scheduledDateStr);
    const completedParsed = parseColumbaDate(completedDateStr);

    orders.push({
      id,
      orderNo,
      pickupAddress,
      buyerAddress,
      buyerName,
      buyerPhone,
      region,
      codAmount,
      collectedPayment,
      orderStatus,
      deliveryStatus,
      payoutStatus,
      deliveryNote,
      scheduledDateStr,
      scheduledYMD: scheduledParsed.ymd,
      completedDateStr,
      completedYMD: completedParsed.ymd,
      detailUrl: `https://columba.az/sifarisci/orders/${id}`,
    });
  }

  return orders;
}

/**
 * Extracts Filament Infolist label -> value pairs from /sifarisci/orders/{id} HTML.
 */
function extractLabelValueFromDetail(html: string, labelPattern: RegExp): string {
  // Strategy 1: Filament infolist <dt>Label</dt> ... <dd>Value</dd>
  const dtddRegex = /<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
  let m: RegExpExecArray | null;
  while ((m = dtddRegex.exec(html)) !== null) {
    const label = stripHtmlInline(m[1]);
    if (labelPattern.test(label)) {
      const val = stripHtmlTags(m[2]);
      if (val) return val;
    }
  }

  // Strategy 2: Plain stripped line sequence "Label\nValue"
  const plainLines = stripHtmlTags(html)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = 0; i < plainLines.length - 1; i++) {
    if (labelPattern.test(plainLines[i])) {
      return plainLines[i + 1];
    }
  }

  return "";
}

function parseDetailItems(html: string): ColumbaOrderItem[] {
  const items: ColumbaOrderItem[] = [];

  // Look for item repeater cards or table rows inside "Məhsullar" section
  const productsSectionIdx = html.search(/Məhsullar|Mehsullar/i);
  const scope = productsSectionIdx >= 0 ? html.slice(productsSectionIdx) : html;

  // Filament Infolist RepeatableEntry renders items containing "Sistem kodu", "Məhsulun kodu", "Məhsul", "Miqdar", "Subtotal"
  const plain = stripHtmlTags(scope);
  const lines = plain
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  let current: Partial<ColumbaOrderItem> | null = null;
  const flushCurrent = () => {
    if (current && (current.name || current.systemCode || current.qty)) {
      const qty = Math.max(1, current.qty || 1);
      const subtotal = current.subtotal || 0;
      items.push({
        systemCode: current.systemCode || "",
        productCode: current.productCode || "",
        name: current.name || "Ayvelin Məhsul",
        qty,
        subtotal,
        unitPrice: qty > 0 && subtotal > 0 ? Number((subtotal / qty).toFixed(2)) : 0,
        status: current.status || "",
      });
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1] || "";

    if (/^Sistem kodu$/i.test(line)) {
      flushCurrent();
      current = { systemCode: next };
      i++;
      continue;
    }

    if (!current) continue;

    if (/^Məhsulun kodu$/i.test(line)) {
      current.productCode = next;
      i++;
    } else if (/^Məhsul$/i.test(line) || /^Məhsulun adı$/i.test(line)) {
      current.name = next;
      i++;
    } else if (/^Miqdar$/i.test(line) || /^Say$/i.test(line)) {
      current.qty = Math.max(1, Math.round(parseNumber(next)));
      i++;
    } else if (/^Subtotal$/i.test(line) || /^Cəm$/i.test(line) || /^Məbləğ$/i.test(line)) {
      current.subtotal = parseNumber(next);
      i++;
    } else if (/^Məhsul statusu$/i.test(line)) {
      current.status = next;
      i++;
    } else if (/^(Shipping|Ünvanlar|Çatdırılma ünvanı|Götürmə ünvanı|Tarixçə)$/i.test(line)) {
      flushCurrent();
      break;
    }
  }
  flushCurrent();

  return items;
}

/**
 * Parses GET /sifarisci/orders/{id} detail HTML merged with summary row data.
 */
export function parseColumbaOrderDetailHtml(
  html: string,
  summary: ColumbaOrderSummary
): ColumbaOrderDetail {
  const detailOrderStatus =
    extractLabelValueFromDetail(html, /^Sifarişin statusu$/i) || summary.orderStatus;
  const detailDeliveryStatus =
    extractLabelValueFromDetail(html, /^Çatdırılma statusu$/i) || summary.deliveryStatus;
  const createdDateStr = extractLabelValueFromDetail(html, /^Sifariş tarixi$/i);
  const deliveredDateStr =
    extractLabelValueFromDetail(html, /^Çatdırılma tarixi$/i) || summary.completedDateStr;
  const scheduledDateStr =
    extractLabelValueFromDetail(html, /^Göndəriş üçün uyğun vaxt$/i) || summary.scheduledDateStr;

  const totalAmountStr = extractLabelValueFromDetail(html, /^Yekun məbləğ$/i);
  const buyerName = extractLabelValueFromDetail(html, /^Alıcı$/i) || summary.buyerName;
  const buyerPhone = extractLabelValueFromDetail(html, /^Alıcı əlaqə$/i) || summary.buyerPhone;
  const region =
    extractLabelValueFromDetail(html, /^Çatdırılacaq bölgə$/i) || summary.region;
  const courierNoteRaw = extractLabelValueFromDetail(html, /^Kuryer üçün əlavə qeyd$/i);
  const buyerNoteRaw = extractLabelValueFromDetail(html, /^Kuryer \/ Alıcı qeydi$/i);
  const shippingFromDetail = extractLabelValueFromDetail(html, /^Shipping$/i);

  const cleanNote = (v: string) => {
    const t = (v || "").trim();
    if (!t || t === "-" || t.toLowerCase() === "yoxdur") return "";
    return t;
  };

  const courierNote = cleanNote(courierNoteRaw);
  const buyerNote = cleanNote(buyerNoteRaw);
  const shippingAddress =
    cleanNote(shippingFromDetail) ||
    cleanNote(summary.buyerAddress) ||
    region ||
    "Ünvan qeyd olunmayıb";

  const items = parseDetailItems(html);
  const itemsSum = items.reduce((acc, it) => acc + (it.subtotal || 0), 0);
  const parsedTotal = parseNumber(totalAmountStr);
  const totalAmount = parsedTotal > 0 ? parsedTotal : itemsSum > 0 ? itemsSum : summary.codAmount;

  const createdParsed = parseColumbaDate(createdDateStr);
  const scheduledParsed = parseColumbaDate(scheduledDateStr);
  const deliveredParsed = parseColumbaDate(deliveredDateStr);

  const fallbackYMD = createdParsed.ymd || scheduledParsed.ymd || deliveredParsed.ymd || getBakuTodayYMDString();
  const createdISO = createdParsed.iso || scheduledParsed.iso || `${fallbackYMD}T12:00:00+04:00`;

  const mappedStatus = mapColumbaOrderStatus(detailOrderStatus, detailDeliveryStatus);
  const paymentStatus = mapColumbaPaymentStatus(summary.collectedPayment, mappedStatus);

  return {
    id: summary.id,
    orderNo: summary.orderNo,
    buyerName: buyerName || "Naməlum Alıcı",
    buyerPhone,
    shippingAddress,
    region,
    orderStatus: detailOrderStatus,
    deliveryStatus: detailDeliveryStatus,
    mappedStatus,
    totalAmount,
    codAmount: summary.codAmount,
    collectedPayment: summary.collectedPayment,
    paymentStatus,
    courierNote,
    buyerNote,
    deliveryNote: cleanNote(summary.deliveryNote),
    createdDateStr,
    createdYMD: createdParsed.ymd || fallbackYMD,
    createdISO,
    scheduledDateStr,
    scheduledYMD: scheduledParsed.ymd || summary.scheduledYMD,
    deliveredDateStr,
    deliveredYMD: deliveredParsed.ymd || summary.completedYMD,
    deliveredISO: deliveredParsed.iso || undefined,
    items,
  };
}

/**
 * Checks whether an order detail matches the requested date filter mode.
 */
export function doesColumbaOrderMatchFilter(
  order: ColumbaOrderDetail,
  dateFilter: ColumbaDateFilterMode,
  targetYMD: string
): boolean {
  if (dateFilter === "recent") return true;
  if (dateFilter === "today_created") {
    return order.createdYMD === targetYMD;
  }
  // today_all: created today OR scheduled for today OR delivered today
  return (
    order.createdYMD === targetYMD ||
    order.scheduledYMD === targetYMD ||
    order.deliveredYMD === targetYMD
  );
}
