import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { doc, setDoc, updateDoc, deleteDoc, Timestamp } from "firebase/firestore";
import { db } from "../firebase";
import { Courier, Customer, Expense, Product, Sale, SaleItem, Settings, StockHistoryItem } from "../types";
import { apiUrl, isNativeWithoutBackend } from "./apiConfig";
import { formatPhoneNumber } from "./phoneFormatter";
import { formatDisplayOrderNumber, formatToBakuYMD, generateDateTimeOrderNumber } from "./orderFormatter";
import {
  ColumbaDateFilterMode,
  ColumbaOrderDetail,
  ColumbaProduct,
  ColumbaSnapshot,
  doesColumbaOrderMatchFilter,
  extractCsrfAndLoginSnapshot,
  getBakuTodayYMDString,
  parseColumbaOrderDetailHtml,
  parseColumbaOrdersListHtml,
  parseColumbaProductsHtml,
} from "./columbaParser";

const COLUMBA_BASE = "https://columba.az";
const COLUMBA_LOGIN_URL = `${COLUMBA_BASE}/sifarisci/login`;
const COLUMBA_LIVEWIRE_URL = `${COLUMBA_BASE}/livewire/update`;
const COLUMBA_PRODUCTS_URL = `${COLUMBA_BASE}/sifarisci/products`;
const COLUMBA_ORDERS_URL = `${COLUMBA_BASE}/sifarisci/orders?activeTab=all`;

export interface ColumbaFetchResult {
  ok: boolean;
  snapshot?: ColumbaSnapshot;
  mode: "backend" | "direct";
  error?: string;
}

export interface ColumbaSyncReport {
  ok: boolean;
  mode: "backend" | "direct";
  fetchedAt: string;
  targetYMD: string;
  dateFilter: ColumbaDateFilterMode;
  products: ColumbaProduct[];
  totalWarehouseStock: number;
  ordersFound: number;
  ordersAdded: number;
  ordersUpdated: number;
  ordersSkipped: number;
  syncedProductCount: number;
  courierStockSynced: number;
  addedOrderNumbers: string[];
  updatedOrderNumbers: string[];
  details: ColumbaOrderDetail[];
  error?: string;
}

/**
 * Splits a combined HTTP Set-Cookie header string safely without breaking
 * comma-containing Expires dates like "Expires=Wed, 30 Dec 2026 12:00:00 GMT".
 */
function splitSetCookieHeader(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => splitSetCookieHeader(entry));
  }
  return raw
    .split(/,\s*(?=[A-Za-z0-9_.-]+=)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function updateCookieJar(jar: Map<string, string>, headers: Record<string, any> | undefined): void {
  if (!headers) return;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === "set-cookie") {
      const entries = splitSetCookieHeader(headers[key]);
      for (const entry of entries) {
        const pair = entry.split(";")[0]?.trim();
        if (!pair) continue;
        const eqIdx = pair.indexOf("=");
        if (eqIdx > 0) {
          const name = pair.slice(0, eqIdx).trim();
          const val = pair.slice(eqIdx + 1).trim();
          if (name) jar.set(name, val);
        }
      }
    }
  }
}

function buildCookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function cleanUndefinedDeep<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") return obj;
  if (obj instanceof Timestamp || obj instanceof Date) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => cleanUndefinedDeep(item)) as unknown as T;
  }
  const out: Record<string, any> = {};
  for (const k of Object.keys(obj as Record<string, any>)) {
    const v = (obj as Record<string, any>)[k];
    if (v !== undefined) {
      out[k] = cleanUndefinedDeep(v);
    }
  }
  return out as T;
}

/**
 * Direct native Android/iOS client for Columba.az using CapacitorHttp (no CORS, no backend required).
 */
async function fetchColumbaDirectNative(params: {
  email: string;
  password: string;
  dateFilter: ColumbaDateFilterMode;
  targetYMD: string;
  maxOrders?: number;
}): Promise<ColumbaFetchResult> {
  const { email, password, dateFilter, targetYMD, maxOrders = 15 } = params;
  const jar = new Map<string, string>();

  const nativeGet = async (url: string): Promise<{ status: number; text: string }> => {
    const headers: Record<string, string> = {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36",
    };
    const cookieStr = buildCookieHeader(jar);
    if (cookieStr) headers["Cookie"] = cookieStr;

    const res = await CapacitorHttp.request({
      url,
      method: "GET",
      headers,
      responseType: "text",
      connectTimeout: 15000,
      readTimeout: 20000,
    });
    updateCookieJar(jar, res.headers);
    const text = typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");
    return { status: res.status, text };
  };

  try {
    // 1. Load login page to obtain CSRF token, Livewire snapshot, and session cookie
    const loginPage = await nativeGet(COLUMBA_LOGIN_URL);
    if (loginPage.status >= 400) {
      return {
        ok: false,
        mode: "direct",
        error: `Columba.az giriş səhifəsi açılmadı (HTTP ${loginPage.status}).`,
      };
    }

    const { csrfToken, snapshot } = extractCsrfAndLoginSnapshot(loginPage.text);
    if (!csrfToken || !snapshot) {
      return {
        ok: false,
        mode: "direct",
        error: "Columba.az giriş forması (CSRF/Livewire) oxuna bilmədi.",
      };
    }

    // 2. Submit Livewire login request
    const loginHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Livewire": "true",
      "X-CSRF-TOKEN": csrfToken,
      Origin: COLUMBA_BASE,
      Referer: COLUMBA_LOGIN_URL,
      "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36",
    };
    const xsrf = jar.get("XSRF-TOKEN");
    if (xsrf) {
      try {
        loginHeaders["X-XSRF-TOKEN"] = decodeURIComponent(xsrf);
      } catch {
        loginHeaders["X-XSRF-TOKEN"] = xsrf;
      }
    }
    const loginCookie = buildCookieHeader(jar);
    if (loginCookie) loginHeaders["Cookie"] = loginCookie;

    const authRes = await CapacitorHttp.request({
      url: COLUMBA_LIVEWIRE_URL,
      method: "POST",
      headers: loginHeaders,
      data: {
        _token: csrfToken,
        components: [
          {
            snapshot,
            updates: {
              "data.email": email.trim(),
              "data.password": password,
              "data.remember": true,
            },
            calls: [{ path: "", method: "authenticate", params: [] }],
          },
        ],
      },
      connectTimeout: 15000,
      readTimeout: 20000,
    });
    updateCookieJar(jar, authRes.headers);

    const authData =
      typeof authRes.data === "string"
        ? (() => {
            try {
              return JSON.parse(authRes.data);
            } catch {
              return null;
            }
          })()
        : authRes.data;

    const redirectTarget = authData?.components?.[0]?.effects?.redirect;
    const authErrors = authData?.components?.[0]?.memo?.errors;
    if (!redirectTarget || !String(redirectTarget).includes("/sifarisci")) {
      const firstErr =
        authErrors && typeof authErrors === "object"
          ? Object.values(authErrors).flat().join(" ")
          : "";
      return {
        ok: false,
        mode: "direct",
        error: firstErr || "Columba.az giriş uğursuz oldu. Email və ya şifrə yanlışdır.",
      };
    }

    // 3. Fetch warehouse products + orders list (page 1, plus page 2 if dateFilter needs more)
    const [productsRes, ordersPage1Res] = await Promise.all([
      nativeGet(COLUMBA_PRODUCTS_URL),
      nativeGet(COLUMBA_ORDERS_URL),
    ]);

    const products = parseColumbaProductsHtml(productsRes.text);
    let summaries = parseColumbaOrdersListHtml(ordersPage1Res.text);

    // If all 10 orders on page 1 might still be from today, fetch page 2 too
    if (summaries.length >= 10 && dateFilter !== "recent") {
      const lastSummary = summaries[summaries.length - 1];
      if (
        !lastSummary.scheduledYMD ||
        lastSummary.scheduledYMD >= targetYMD ||
        lastSummary.completedYMD >= targetYMD
      ) {
        try {
          const ordersPage2Res = await nativeGet(`${COLUMBA_ORDERS_URL}&page=2`);
          const page2 = parseColumbaOrdersListHtml(ordersPage2Res.text);
          const seenIds = new Set(summaries.map((s) => s.id));
          for (const item of page2) {
            if (!seenIds.has(item.id)) summaries.push(item);
          }
        } catch {
          // Optional page 2
        }
      }
    }

    // 4. Fetch detail pages for candidate orders (limited to avoid hammering server)
    const candidates = summaries.slice(0, maxOrders);
    const details: ColumbaOrderDetail[] = [];

    const batchSize = 3;
    for (let i = 0; i < candidates.length; i += batchSize) {
      const batch = candidates.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async (summary) => {
          try {
            const detailRes = await nativeGet(summary.detailUrl);
            return parseColumbaOrderDetailHtml(detailRes.text, summary);
          } catch {
            return parseColumbaOrderDetailHtml("", summary);
          }
        })
      );
      details.push(...batchResults);
    }

    const filteredOrders = details.filter((o) =>
      doesColumbaOrderMatchFilter(o, dateFilter, targetYMD)
    );
    const totalWarehouseStock = products.reduce((acc, p) => acc + (p.stock || 0), 0);

    return {
      ok: true,
      mode: "direct",
      snapshot: {
        products,
        orders: filteredOrders,
        totalWarehouseStock,
        fetchedAt: new Date().toISOString(),
        targetYMD,
        dateFilter,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      mode: "direct",
      error: `Columba.az bağlantı xətası: ${err?.message || String(err)}`,
    };
  }
}

/**
 * Fetches live Columba.az warehouse products and orders.
 * Uses Express backend proxy when available, or native CapacitorHttp directly on Android APK.
 */
export async function fetchColumbaSnapshot(params: {
  email: string;
  password: string;
  dateFilter?: ColumbaDateFilterMode;
  targetYMD?: string;
}): Promise<ColumbaFetchResult> {
  const email = (params.email || "").trim();
  const password = params.password || "";
  const dateFilter: ColumbaDateFilterMode = params.dateFilter || "today_all";
  const targetYMD = params.targetYMD || getBakuTodayYMDString();

  if (!email || !password) {
    return {
      ok: false,
      mode: Capacitor.isNativePlatform() ? "direct" : "backend",
      error: "Columba.az giriş email və şifrəsini daxil edin.",
    };
  }

  // On native Android without a configured backend, go straight to CapacitorHttp
  if (isNativeWithoutBackend()) {
    return fetchColumbaDirectNative({ email, password, dateFilter, targetYMD });
  }

  // Try Express backend proxy first
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 35000);
    const res = await fetch(apiUrl("/api/columba/fetch"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, dateFilter, targetYMD }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await res.json();
      if (data?.success && data?.snapshot) {
        return {
          ok: true,
          mode: "backend",
          snapshot: data.snapshot as ColumbaSnapshot,
        };
      }
      return {
        ok: false,
        mode: "backend",
        error: data?.error || `Columba.az server xətası (HTTP ${res.status})`,
      };
    }
  } catch (err: any) {
    if (!Capacitor.isNativePlatform()) {
      return {
        ok: false,
        mode: "backend",
        error: `Backend serverə qoşulmaq mümkün olmadı: ${err?.message || String(err)}`,
      };
    }
    // On native platform, seamlessly fall back to direct CapacitorHttp
  }

  if (Capacitor.isNativePlatform()) {
    return fetchColumbaDirectNative({ email, password, dateFilter, targetYMD });
  }

  return {
    ok: false,
    mode: "backend",
    error: "Columba.az bağlantısı alınmadı. Brauzerdə backend server işlək olmalıdır.",
  };
}

/**
 * Matches a Columba product to an Ayvelin Firestore Product.
 */
export function matchColumbaProduct(
  cp: { id?: string; systemCode?: string; productCode?: string; name?: string },
  products: Product[],
  totalColumbaProductsCount: number
): Product | undefined {
  if (products.length === 0) return undefined;

  const sysLower = (cp.systemCode || "").trim().toLowerCase();
  const codeLower = (cp.productCode || "").trim().toLowerCase();
  const nameLower = (cp.name || "").trim().toLowerCase();

  // 1. Exact Columba ID or SKU link
  const byLink = products.find(
    (p) =>
      (cp.id && p.columbaProductId === cp.id) ||
      (sysLower && (p.columbaSku || "").toLowerCase() === sysLower) ||
      (sysLower && (p.SKU || "").toLowerCase() === sysLower) ||
      (codeLower && (p.SKU || "").toLowerCase() === codeLower)
  );
  if (byLink) return byLink;

  // 2. Name / volume similarity (e.g. "Hair oil mask 100ml" <-> "Ayvelin 100 ml")
  if (nameLower) {
    const byName = products.find((p) => {
      const pn = (p.name || "").toLowerCase();
      if (pn === nameLower || pn.includes(nameLower) || nameLower.includes(pn)) return true;
      const cpVol = nameLower.match(/(\d+)\s*ml/);
      const pVol = pn.match(/(\d+)\s*ml/);
      if (cpVol && pVol && cpVol[1] === pVol[1]) return true;
      return false;
    });
    if (byName) return byName;
  }

  // 3. Single-product fallback
  if (products.length === 1 || totalColumbaProductsCount === 1) {
    return products[0];
  }

  return undefined;
}

function buildColumbaNotes(order: ColumbaOrderDetail): string {
  const parts: string[] = [`Columba #${order.id}`];
  if (order.region) parts.push(`Bölgə: ${order.region}`);
  if (order.scheduledDateStr) parts.push(`Uyğun vaxt: ${order.scheduledDateStr}`);
  if (order.courierNote) parts.push(`Kuryer qeydi: ${order.courierNote.replace(/\n+/g, " ")}`);
  if (order.buyerNote) parts.push(`Alıcı qeydi: ${order.buyerNote.replace(/\n+/g, " ")}`);
  if (order.deliveryNote && order.deliveryNote !== order.courierNote) {
    parts.push(`Çatdırılma qeydi: ${order.deliveryNote}`);
  }
  return parts.join(" | ");
}

/**
 * Full end-to-end synchronization of Columba.az orders AND warehouse stock into Firestore.
 */
export async function syncColumbaToFirestore(params: {
  email: string;
  password: string;
  dateFilter?: ColumbaDateFilterMode;
  targetYMD?: string;
  syncOrders?: boolean;
  syncStock?: boolean;
  syncStockToProducts?: boolean;
  sales: Sale[];
  products: Product[];
  customers: Customer[];
  couriers: Courier[];
  settings: Settings;
  updateSaleStatus?: (saleId: string, newStatus: "gözləyir" | "çatdırılıb" | "ləğv edilib") => Promise<void>;
}): Promise<ColumbaSyncReport> {
  const {
    email,
    password,
    dateFilter = params.settings.columbaDateFilter || "today_all",
    targetYMD = getBakuTodayYMDString(),
    syncOrders = true,
    syncStock = true,
    syncStockToProducts = Boolean(params.settings.columbaSyncStockToProducts),
    sales,
    products,
    customers,
    couriers,
    settings,
    updateSaleStatus,
  } = params;

  const fetched = await fetchColumbaSnapshot({ email, password, dateFilter, targetYMD });
  if (!fetched.ok || !fetched.snapshot) {
    return {
      ok: false,
      mode: fetched.mode,
      fetchedAt: new Date().toISOString(),
      targetYMD,
      dateFilter,
      products: [],
      totalWarehouseStock: 0,
      ordersFound: 0,
      ordersAdded: 0,
      ordersUpdated: 0,
      ordersSkipped: 0,
      syncedProductCount: 0,
      courierStockSynced: 0,
      addedOrderNumbers: [],
      updatedOrderNumbers: [],
      details: [],
      error: fetched.error || "Columba.az məlumatları oxunmadı.",
    };
  }

  const snapshot = fetched.snapshot;

  // 1. Ensure Columba.az courier exists in Firestore
  let columbaCourier = couriers.find(
    (c) => c.id === "columba_az" || c.isDepotBased === true || c.name.toLowerCase().includes("columba")
  );
  if (!columbaCourier) {
    columbaCourier = {
      id: "columba_az",
      name: "Columba.az",
      phone: "+994 50 000 00 00",
      status: "active",
      standardDeliveryFee: 3,
      stockBalance: 0,
      totalDeliveries: 0,
      totalEarnings: 0,
      stock_quantity: snapshot.totalWarehouseStock,
      isDepotBased: true,
    };
    await setDoc(doc(db, "couriers", columbaCourier.id), cleanUndefinedDeep(columbaCourier));
  }

  // 2. Sync Orders (with strict deduplication + status sync)
  let ordersAdded = 0;
  let ordersUpdated = 0;
  let ordersSkipped = 0;
  const addedOrderNumbers: string[] = [];
  const updatedOrderNumbers: string[] = [];
  const workingSales: Sale[] = [...sales];
  const workingCustomers: Customer[] = [...customers];

  if (syncOrders) {
    for (const order of snapshot.orders) {
      const deterministicId = `sale_columba_${order.id}`;
      const columbaTagRegex = new RegExp(`columba\\s*#?${order.id}\\b`, "i");

      const existing = workingSales.find(
        (s) =>
          s.id === deterministicId ||
          s.columbaOrderId === order.id ||
          columbaTagRegex.test(s.notes || "")
      );

      if (existing) {
        const statusChanged = existing.status !== order.mappedStatus;
        const metaChanged =
          existing.columbaStatus !== order.orderStatus ||
          existing.columbaDeliveryStatus !== order.deliveryStatus ||
          existing.paymentStatus !== order.paymentStatus ||
          !existing.columbaOrderId;

        if (statusChanged && updateSaleStatus) {
          await updateSaleStatus(existing.id, order.mappedStatus);
        }

        if (statusChanged || metaChanged) {
          const patch: Record<string, any> = {
            columbaOrderId: order.id,
            columbaStatus: order.orderStatus,
            columbaDeliveryStatus: order.deliveryStatus,
            columbaRegion: order.region || existing.columbaRegion || "",
            columbaScheduledDate: order.scheduledYMD || existing.columbaScheduledDate || "",
            paymentStatus: order.paymentStatus,
          };
          if (statusChanged && !updateSaleStatus) {
            patch.status = order.mappedStatus;
            patch.isRevenueCalculated = order.mappedStatus === "çatdırılıb";
            if (order.mappedStatus === "çatdırılıb") {
              const delIso = order.deliveredISO || new Date().toISOString();
              patch.deliveredAt = delIso;
              patch.delivery_date = Timestamp.fromDate(new Date(delIso));
            }
          }
          await updateDoc(doc(db, "sales", existing.id), cleanUndefinedDeep(patch));
          ordersUpdated++;
          updatedOrderNumbers.push(existing.orderNumber || order.orderNo);
        } else {
          ordersSkipped++;
        }
        continue;
      }

      // Match or create Customer
      const formattedPhone = formatPhoneNumber(order.buyerPhone || "");
      const digits = formattedPhone.replace(/\D/g, "");
      const tail9 = digits.length >= 9 ? digits.slice(-9) : digits;

      let matchedCustomer = workingCustomers.find((c) => {
        const cd = (c.phone || "").replace(/\D/g, "");
        if (tail9 && cd.length >= 9 && cd.slice(-9) === tail9) return true;
        if (formattedPhone && c.phone === formattedPhone) return true;
        return false;
      });

      const finalAddress = order.shippingAddress || order.region || "Ünvan qeyd olunmayıb";
      if (!matchedCustomer) {
        const newCustId = tail9 ? `customer_columba_${tail9}` : `customer_columba_${Date.now()}_${order.id}`;
        const newCustomer: Customer = {
          id: newCustId,
          name: order.buyerName || "Columba Müştərisi",
          phone: formattedPhone || order.buyerPhone || "",
          addresses: finalAddress ? [finalAddress] : [],
          region: order.region || undefined,
          notes: `Columba.az sifarişi #${order.id} əsasında yaradıldı.`,
          createdAt: order.createdISO || new Date().toISOString(),
          isVIP: false,
          orderCount: order.mappedStatus === "çatdırılıb" ? 1 : 0,
          totalSpent: order.mappedStatus === "çatdırılıb" ? order.totalAmount : 0,
          firstOrderDate: order.createdISO || new Date().toISOString(),
          lastOrderDate: order.createdISO || new Date().toISOString(),
        };
        await setDoc(doc(db, "customers", newCustId), cleanUndefinedDeep(newCustomer));
        workingCustomers.push(newCustomer);
        matchedCustomer = newCustomer;
      } else if (finalAddress && !(matchedCustomer.addresses || []).includes(finalAddress)) {
        const updatedAddresses = [...(matchedCustomer.addresses || []), finalAddress];
        await updateDoc(doc(db, "customers", matchedCustomer.id), {
          addresses: updatedAddresses,
        });
        matchedCustomer = { ...matchedCustomer, addresses: updatedAddresses };
      }

      // Map Columba items to Ayvelin SaleItem[]
      const mappedItems: SaleItem[] =
        order.items.length > 0
          ? order.items.map((it) => {
              const matchedProd = matchColumbaProduct(
                { systemCode: it.systemCode, productCode: it.productCode, name: it.name },
                products,
                snapshot.products.length
              );
              const qty = Math.max(1, it.qty || 1);
              const total =
                it.subtotal > 0
                  ? it.subtotal
                  : matchedProd
                  ? matchedProd.price * qty
                  : order.totalAmount;
              const unitPrice =
                it.unitPrice > 0 ? it.unitPrice : Number((total / qty).toFixed(2));
              return {
                productId: matchedProd?.id || it.systemCode || "columba_item",
                productName: matchedProd?.name || it.name || "Ayvelin Məhsul",
                qty,
                unitPrice,
                total,
              };
            })
          : (() => {
              const fallbackProd = products[0];
              return [
                {
                  productId: fallbackProd?.id || "columba_item",
                  productName: fallbackProd?.name || "Ayvelin 100 ml",
                  qty: 1,
                  unitPrice: order.totalAmount || fallbackProd?.price || 40,
                  total: order.totalAmount || fallbackProd?.price || 40,
                },
              ];
            })();

      const totalProductPrice = mappedItems.reduce((sum, item) => sum + (item.total || 0), 0);
      const totalAmount = order.totalAmount > 0 ? order.totalAmount : totalProductPrice;
      const deliveryCost =
        order.mappedStatus === "ləğv edilib"
          ? 0
          : columbaCourier.standardDeliveryFee !== undefined
          ? columbaCourier.standardDeliveryFee
          : 3;
      const netRevenue = totalProductPrice - deliveryCost;

      const createdAtVal = order.createdISO || new Date().toISOString();
      const orderNumber = generateDateTimeOrderNumber(createdAtVal, workingSales);
      const createdTs = Timestamp.fromDate(new Date(createdAtVal));
      const isDelivered = order.mappedStatus === "çatdırılıb";
      const deliveredAtVal = isDelivered ? order.deliveredISO || createdAtVal : undefined;

      const newSale: Sale = {
        id: deterministicId,
        orderNumber,
        customerId: matchedCustomer.id,
        customerName: order.buyerName || matchedCustomer.name,
        customerPhone: formattedPhone || matchedCustomer.phone || "",
        address: finalAddress,
        items: mappedItems,
        deliveryType: "courier",
        courierId: columbaCourier.id,
        courierName: columbaCourier.name || "Columba.az",
        deliveryZone: order.region || undefined,
        deliveryCost,
        totalProductPrice,
        totalAmount,
        netRevenue,
        status: order.mappedStatus,
        paymentStatus: order.paymentStatus,
        notes: buildColumbaNotes(order),
        createdAt: createdAtVal,
        deliveredAt: deliveredAtVal,
        order_created_at: createdAtVal,
        order_date: createdTs,
        delivery_date: isDelivered && deliveredAtVal ? Timestamp.fromDate(new Date(deliveredAtVal)) : null,
        isRevenueCalculated: isDelivered,
        statusHistory: [
          {
            status: order.mappedStatus,
            changedAt: deliveredAtVal || createdAtVal,
          },
        ],
        source: "import",
        columbaOrderId: order.id,
        columbaStatus: order.orderStatus,
        columbaDeliveryStatus: order.deliveryStatus,
        columbaRegion: order.region || undefined,
        columbaScheduledDate: order.scheduledYMD || undefined,
      };

      await setDoc(doc(db, "sales", deterministicId), cleanUndefinedDeep(newSale));
      workingSales.unshift(newSale);

      // If already delivered in Columba.az, create linked auto-delivery expense
      const expId = `expense_auto_delivery_${deterministicId}`;
      if (isDelivered && deliveryCost > 0) {
        const displayNum = formatDisplayOrderNumber(orderNumber);
        const autoExpense: Expense = {
          id: expId,
          name: `Sifariş ${displayNum} (${newSale.customerName}) -Columba.az`,
          amount: deliveryCost,
          category: "Çatdırılma",
          paymentMethod: "Kuryer Balansı",
          date: formatToBakuYMD(deliveredAtVal || createdAtVal),
          notes: `Columba #${order.id}`,
          source: "auto_delivery",
          linkedOrderId: deterministicId,
          linkedOrderNumber: displayNum,
        };
        await setDoc(doc(db, "expenses", expId), cleanUndefinedDeep(autoExpense));
      } else if (!isDelivered) {
        await deleteDoc(doc(db, "expenses", expId)).catch(() => {});
      }

      // Sync customer totals if existing customer got a delivered order
      if (isDelivered && matchedCustomer.id) {
        const custDelivered = workingSales.filter(
          (s) => s.customerId === matchedCustomer!.id && s.status === "çatdırılıb"
        );
        const count = custDelivered.length;
        const spent = custDelivered.reduce((sum, s) => sum + (s.totalAmount || 0), 0);
        await updateDoc(doc(db, "customers", matchedCustomer.id), {
          orderCount: count,
          totalSpent: spent,
          isVIP: count >= (settings.vipThreshold || 5),
          lastOrderDate: createdAtVal,
        }).catch(() => {});
      }

      ordersAdded++;
      addedOrderNumbers.push(`${orderNumber} (${order.orderNo})`);
    }
  }

  // 3. Sync Warehouse Stock AFTER order imports so Columba.az warehouse count is always exact source of truth
  let syncedProductCount = 0;
  let courierStockSynced = columbaCourier.stock_quantity || 0;

  if (syncStock && snapshot.products.length > 0) {
    const nowISO = new Date().toISOString();
    courierStockSynced = snapshot.totalWarehouseStock;

    // Always update Columba.az courier depot stock_quantity
    const deliveredColumbaSales = workingSales.filter(
      (s) =>
        s.status === "çatdırılıb" &&
        (s.courierId === columbaCourier!.id ||
          (s.courierName || "").toLowerCase().includes("columba"))
    );
    await updateDoc(doc(db, "couriers", columbaCourier.id), {
      stock_quantity: snapshot.totalWarehouseStock,
      isDepotBased: true,
      totalDeliveries: deliveredColumbaSales.length,
      totalEarnings: deliveredColumbaSales.reduce((acc, s) => acc + (s.deliveryCost || 0), 0),
    });

    // Update matched products with live Columba warehouse stock metadata (+ optionally main product stock)
    for (const cp of snapshot.products) {
      const matchedProd = matchColumbaProduct(cp, products, snapshot.products.length);
      if (!matchedProd) continue;

      const patch: Record<string, any> = {
        columbaProductId: cp.id,
        columbaSku: cp.systemCode,
        columbaProductName: cp.name,
        columbaStock: cp.stock,
        columbaSyncedAt: nowISO,
      };

      if (syncStockToProducts && matchedProd.stock !== cp.stock) {
        const diff = cp.stock - (matchedProd.stock || 0);
        const historyItem: StockHistoryItem = {
          date: nowISO,
          change: diff,
          reason: "Columba.az Anbar Sinxronizasiyası",
          note: `${cp.name} (${cp.systemCode}): ${matchedProd.stock} → ${cp.stock} ədəd`,
        };
        patch.stock = cp.stock;
        patch.stockHistory = [historyItem, ...(matchedProd.stockHistory || [])].slice(0, 100);
      }

      await updateDoc(doc(db, "products", matchedProd.id), cleanUndefinedDeep(patch));
      syncedProductCount++;
    }
  }

  // 4. Record last sync timestamp on settings
  try {
    await updateDoc(doc(db, "settings", "general"), {
      columbaLastSyncAt: snapshot.fetchedAt,
    });
  } catch {
    // Non-fatal
  }

  return {
    ok: true,
    mode: fetched.mode,
    fetchedAt: snapshot.fetchedAt,
    targetYMD,
    dateFilter,
    products: snapshot.products,
    totalWarehouseStock: snapshot.totalWarehouseStock,
    ordersFound: snapshot.orders.length,
    ordersAdded,
    ordersUpdated,
    ordersSkipped,
    syncedProductCount,
    courierStockSynced,
    addedOrderNumbers,
    updatedOrderNumbers,
    details: snapshot.orders,
  };
}
