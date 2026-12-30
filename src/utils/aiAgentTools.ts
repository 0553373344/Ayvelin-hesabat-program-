import {
  doc,
  updateDoc,
  deleteDoc,
  setDoc,
  runTransaction,
} from "firebase/firestore";
import { db } from "../firebase";
import { Sale, Expense, Customer, Product, Courier, Settings, StockHistoryItem } from "../types";
import { AgentId } from "./agentEngine";
import { sendTelegramNewOrder } from "./telegramService";
import { formatDisplayOrderNumber, formatToBakuYMD } from "./orderFormatter";

export type AgentToolName =
  | "sync_unsynced_telegram_orders"
  | "fix_zero_amount_orders"
  | "assign_unassigned_courier_orders"
  | "remove_duplicate_expenses"
  | "reconcile_delivery_expenses"
  | "merge_duplicate_customers"
  | "recalculate_customer_stats"
  | "restock_critical_products"
  | "fix_negative_margin_prices"
  | "optimize_low_stock_thresholds"
  | "transfer_stock_to_low_depot"
  | "recalculate_courier_stats";

export interface AgentActionProposal {
  id: string;
  tool: AgentToolName;
  agentId: AgentId;
  title: string;
  description: string;
  impactLabel: string;
  risk: "low" | "medium";
  affectedCount: number;
  params?: Record<string, any>;
}

export interface AgentActionExecutionResult {
  success: boolean;
  tool: AgentToolName;
  title: string;
  summary: string;
  changedCount: number;
  executedAt: string;
}

export interface AgentToolContext {
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  products: Product[];
  couriers: Courier[];
  settings: Settings;
}

function getExpenseYMD(e: Expense): string {
  if (e.date && /^\d{4}-\d{2}-\d{2}/.test(e.date)) return e.date.slice(0, 10);
  return formatToBakuYMD(e.date || (e as any).createdAt || "");
}

function normalizePhoneTail(phone?: string): string {
  const digits = (phone || "").replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

/**
 * Automatically detects all concrete, solvable problems in the live Firestore data
 * and converts them into safe, executable AI Agent actions.
 */
export function detectExecutableAgentActions(ctx: AgentToolContext, agentFilter?: AgentId): AgentActionProposal[] {
  const { sales, expenses, customers, products, couriers, settings } = ctx;
  const actions: AgentActionProposal[] = [];

  // 1. Unsynced Telegram orders (active recent orders missing telegramMessageId)
  const unsyncedTg = sales
    .filter((s) => s.status !== "ləğv edilib" && !s.telegramMessageId && !s.telegram_message_id)
    .slice(0, 15);
  if (unsyncedTg.length > 0) {
    actions.push({
      id: "act_sync_tg",
      tool: "sync_unsynced_telegram_orders",
      agentId: "sales",
      title: `${unsyncedTg.length} sifarişi Telegram qrupuna sinxronlaşdır`,
      description: `Telegram mesaj ID-si olmayan son ${unsyncedTg.length} aktiv sifariş qrupa göndəriləcək və ID-ləri bazaya yazılacaq.`,
      impactLabel: `${unsyncedTg.length} sifariş`,
      risk: "low",
      affectedCount: unsyncedTg.length,
    });
  }

  // 2. Active orders with 0 AZN totalAmount that have priced items
  const zeroAmountOrders = sales.filter((s) => {
    if (s.status === "ləğv edilib" || (Number(s.totalAmount) || 0) > 0) return false;
    const calc = (s.items || []).reduce((acc, it) => acc + (Number(it.qty) || 1) * (Number(it.unitPrice) || 0), 0);
    return calc > 0;
  });
  if (zeroAmountOrders.length > 0) {
    actions.push({
      id: "act_fix_zero_orders",
      tool: "fix_zero_amount_orders",
      agentId: "sales",
      title: `${zeroAmountOrders.length} sifarişin 0 AZN məbləğini yenidən hesabla`,
      description: `Məhsul qiymətləri əsasında totalAmount və netRevenue sahələri bərpa ediləcək.`,
      impactLabel: `${zeroAmountOrders.length} sifariş`,
      risk: "low",
      affectedCount: zeroAmountOrders.length,
    });
  }

  // 3. Pending courier orders without assigned courier
  const activeCouriers = couriers.filter((c) => c.status === "active");
  const unassignedOrders = sales.filter(
    (s) => s.status === "gözləyir" && s.deliveryType === "courier" && !s.courierId && !s.courierName
  );
  if (unassignedOrders.length > 0 && activeCouriers.length > 0) {
    const defaultCourier =
      activeCouriers.find((c) => c.name.toLowerCase().includes("columba")) || activeCouriers[0];
    actions.push({
      id: "act_assign_courier",
      tool: "assign_unassigned_courier_orders",
      agentId: "couriers",
      title: `${unassignedOrders.length} gözləyən sifarişə "${defaultCourier.name}" təyin et`,
      description: `Kuryersiz qalan gözləyən sifarişlər avtomatik aktiv kuryerə bağlanacaq.`,
      impactLabel: `${unassignedOrders.length} sifariş`,
      risk: "low",
      affectedCount: unassignedOrders.length,
      params: { courierId: defaultCourier.id, courierName: defaultCourier.name },
    });
  }

  // 4. Duplicate manual expenses (same date + same amount + same category)
  const dupExpMap = new Map<string, Expense[]>();
  for (const e of expenses) {
    if (e.source === "auto_delivery") continue;
    const key = `${getExpenseYMD(e)}|${Number(e.amount)}|${(e.category || "").toLowerCase()}`;
    const arr = dupExpMap.get(key) || [];
    arr.push(e);
    dupExpMap.set(key, arr);
  }
  const duplicateExpExtras = Array.from(dupExpMap.values()).reduce(
    (sum, grp) => sum + Math.max(0, grp.length - 1),
    0
  );
  if (duplicateExpExtras > 0) {
    actions.push({
      id: "act_remove_dup_expenses",
      tool: "remove_duplicate_expenses",
      agentId: "expenses",
      title: `${duplicateExpExtras} dublikat xərc qeydini təmizlə`,
      description: `Eyni tarix, məbləğ və kateqoriyada təkrarlanan əllə xərc nüsxələri silinəcək (hər qrupda 1 orijinal saxlanılır).`,
      impactLabel: `${duplicateExpExtras} dublikat`,
      risk: "medium",
      affectedCount: duplicateExpExtras,
    });
  }

  // 5. Reconcile auto-delivery expenses (missing on delivered sales or orphaned on cancelled/deleted sales)
  const salesById = new Map<string, Sale>(sales.map((s) => [s.id, s]));
  const autoExpById = new Map<string, Expense>(
    expenses.filter((e) => e.id.startsWith("expense_auto_delivery_")).map((e) => [e.id, e])
  );
  let missingDeliveryExp = 0;
  for (const s of sales) {
    if (s.status === "çatdırılıb" && (Number(s.deliveryCost) || 0) > 0) {
      if (!autoExpById.has(`expense_auto_delivery_${s.id}`)) {
        missingDeliveryExp++;
      }
    }
  }
  let orphanDeliveryExp = 0;
  for (const e of autoExpById.values()) {
    const saleId = e.linkedOrderId || e.id.replace("expense_auto_delivery_", "");
    const linked = salesById.get(saleId);
    if (!linked || linked.status !== "çatdırılıb" || (Number(linked.deliveryCost) || 0) <= 0) {
      orphanDeliveryExp++;
    }
  }
  if (missingDeliveryExp + orphanDeliveryExp > 0) {
    actions.push({
      id: "act_reconcile_delivery_exp",
      tool: "reconcile_delivery_expenses",
      agentId: "expenses",
      title: `Çatdırılma xərclərini uzlaşdır (${missingDeliveryExp} əlavə, ${orphanDeliveryExp} təmizləmə)`,
      description: `Çatdırılmış sifarişlərdə çatışmayan çatdırılma xərcləri əlavə ediləcək, ləğv/silinmiş sifarişlərin yetim xərcləri silinəcək.`,
      impactLabel: `${missingDeliveryExp + orphanDeliveryExp} düzəliş`,
      risk: "low",
      affectedCount: missingDeliveryExp + orphanDeliveryExp,
    });
  }

  // 6. Duplicate customer profiles by phone number
  const custByPhone = new Map<string, Customer[]>();
  for (const c of customers) {
    const tail = normalizePhoneTail(c.phone);
    if (tail.length < 9) continue;
    const arr = custByPhone.get(tail) || [];
    arr.push(c);
    custByPhone.set(tail, arr);
  }
  const dupCustExtras = Array.from(custByPhone.values()).reduce(
    (sum, grp) => sum + Math.max(0, grp.length - 1),
    0
  );
  if (dupCustExtras > 0) {
    actions.push({
      id: "act_merge_dup_customers",
      tool: "merge_duplicate_customers",
      agentId: "customers",
      title: `${dupCustExtras} dublikat müştəri profilini birləşdir`,
      description: `Eyni telefon nömrəli profillər vahid kartda birləşdiriləcək, bütün sifarişlər və ünvanlar əsas profilə köçürüləcək.`,
      impactLabel: `${dupCustExtras} profil`,
      risk: "medium",
      affectedCount: dupCustExtras,
    });
  }

  // 7. Customer stats desync check
  let desyncedCustCount = 0;
  const realStatsByCust = new Map<string, { count: number; spent: number }>();
  for (const s of sales) {
    if (s.status !== "çatdırılıb" || !s.customerId) continue;
    const cur = realStatsByCust.get(s.customerId) || { count: 0, spent: 0 };
    cur.count += 1;
    cur.spent += Number(s.totalAmount) || 0;
    realStatsByCust.set(s.customerId, cur);
  }
  for (const c of customers) {
    const real = realStatsByCust.get(c.id) || { count: 0, spent: 0 };
    if ((c.orderCount || 0) !== real.count || Math.abs((c.totalSpent || 0) - real.spent) > 0.5) {
      desyncedCustCount++;
    }
  }
  if (desyncedCustCount > 0) {
    actions.push({
      id: "act_recalc_customers",
      tool: "recalculate_customer_stats",
      agentId: "customers",
      title: `${desyncedCustCount} müştərinin sifariş/VIP statistikasını yenilə`,
      description: `Müştərilərin orderCount, totalSpent və VIP statusları real çatdırılmış sifarişlərlə sinxronlaşdırılacaq.`,
      impactLabel: `${desyncedCustCount} müştəri`,
      risk: "low",
      affectedCount: desyncedCustCount,
    });
  }

  // 8. Out-of-stock / low-stock products restock proposal
  const defaultLow = settings.lowStockThreshold || 5;
  const lowProducts = products.filter((p) => {
    const lim = p.lowStockThreshold > 0 ? p.lowStockThreshold : defaultLow;
    return (p.stock || 0) <= lim;
  });
  if (lowProducts.length > 0) {
    actions.push({
      id: "act_restock_low",
      tool: "restock_critical_products",
      agentId: "inventory",
      title: `${lowProducts.length} kritik/tükənmiş məhsula təcili stok (+30 ədəd) əlavə et`,
      description: `${lowProducts.slice(0, 3).map((p) => p.name).join(", ")} üçün anbar qalığı bərpa ediləcək və stok tarixçəsinə qeyd yazılacaq.`,
      impactLabel: `${lowProducts.length} məhsul`,
      risk: "medium",
      affectedCount: lowProducts.length,
      params: { addQty: 30 },
    });
  }

  // 9. Negative or zero margin products
  const badMarginProducts = products.filter((p) => (p.costPrice || 0) > 0 && (p.price || 0) <= p.costPrice);
  if (badMarginProducts.length > 0) {
    actions.push({
      id: "act_fix_margins",
      tool: "fix_negative_margin_prices",
      agentId: "inventory",
      title: `${badMarginProducts.length} məhsulun zərərli satış qiymətini düzəlt (+35% marja)`,
      description: `Maya dəyərindən aşağı/bərabər qiymətli məhsulların satış qiyməti təhlükəsiz marjaya qaldırılacaq.`,
      impactLabel: `${badMarginProducts.length} məhsul`,
      risk: "medium",
      affectedCount: badMarginProducts.length,
    });
  }

  // 10. Low depot stock courier replenishment
  const lowDepotCouriers = couriers.filter(
    (c) => (c.isDepotBased || c.name.toLowerCase().includes("columba")) && (c.stock_quantity || 0) < 10
  );
  const mainProduct = products.find((p) => (p.stock || 0) >= 20);
  if (lowDepotCouriers.length > 0 && mainProduct) {
    actions.push({
      id: "act_transfer_depot",
      tool: "transfer_stock_to_low_depot",
      agentId: "couriers",
      title: `${lowDepotCouriers[0].name} deposuna anbardan 20 ədəd "${mainProduct.name}" köçür`,
      description: `Depo qalığı 10-dan aşağı olan kuryerə avtomatik stok transferi ediləcək.`,
      impactLabel: `+20 ədəd depo`,
      risk: "medium",
      affectedCount: lowDepotCouriers.length,
      params: { courierId: lowDepotCouriers[0].id, productId: mainProduct.id, qty: 20 },
    });
  }

  // 11. Courier stats desync check
  let desyncedCouriers = 0;
  for (const c of couriers) {
    const cDelivered = sales.filter((s) => s.courierId === c.id && s.status === "çatdırılıb");
    const realDel = cDelivered.length;
    const realEarn = cDelivered.reduce((a, s) => a + (Number(s.deliveryCost) || 0), 0);
    if ((c.totalDeliveries || 0) !== realDel || Math.abs((c.totalEarnings || 0) - realEarn) > 0.5) {
      desyncedCouriers++;
    }
  }
  if (desyncedCouriers > 0) {
    actions.push({
      id: "act_recalc_couriers",
      tool: "recalculate_courier_stats",
      agentId: "couriers",
      title: `${desyncedCouriers} kuryerin çatdırılma və qazanc statistikasını sinxronlaşdır`,
      description: `Kuryerlərin çatdırılma sayı və qazanc rəqəmləri real sifarişlərdən yenidən hesablanacaq.`,
      impactLabel: `${desyncedCouriers} kuryer`,
      risk: "low",
      affectedCount: desyncedCouriers,
    });
  }

  if (!agentFilter || agentFilter === "executive") {
    return actions;
  }
  // Allow sales agent to also see unassigned courier orders
  if (agentFilter === "sales") {
    return actions.filter((a) => a.agentId === "sales" || a.tool === "assign_unassigned_courier_orders");
  }
  return actions.filter((a) => a.agentId === agentFilter);
}

/**
 * Executes a concrete AI Agent problem-solving tool directly against Firestore.
 */
export async function executeAgentTool(
  proposal: AgentActionProposal,
  ctx: AgentToolContext
): Promise<AgentActionExecutionResult> {
  const { sales, expenses, customers, products, couriers, settings } = ctx;
  const nowISO = new Date().toISOString();

  try {
    switch (proposal.tool) {
      case "sync_unsynced_telegram_orders": {
        const targets = sales
          .filter((s) => s.status !== "ləğv edilib" && !s.telegramMessageId && !s.telegram_message_id)
          .slice(0, 15);
        let synced = 0;
        for (const s of targets) {
          const msgId = await sendTelegramNewOrder(s);
          if (msgId) {
            await updateDoc(doc(db, "sales", s.id), {
              telegramMessageId: msgId,
              telegram_message_id: msgId,
            });
            synced++;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
        return {
          success: synced > 0 || targets.length === 0,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${synced}/${targets.length} sifariş Telegram qrupuna göndərildi və mesaj ID-ləri yadda saxlanıldı.`,
          changedCount: synced,
          executedAt: nowISO,
        };
      }

      case "fix_zero_amount_orders": {
        const targets = sales.filter((s) => {
          if (s.status === "ləğv edilib" || (Number(s.totalAmount) || 0) > 0) return false;
          const calc = (s.items || []).reduce((acc, it) => acc + (Number(it.qty) || 1) * (Number(it.unitPrice) || 0), 0);
          return calc > 0;
        });
        let fixed = 0;
        for (const s of targets) {
          const subtotal = (s.items || []).reduce((acc, it) => acc + (Number(it.qty) || 1) * (Number(it.unitPrice) || 0), 0);
          const discount = Number(s.discountAmount) || 0;
          const totalAmount = Math.max(0, subtotal - discount);
          const netRevenue = Math.max(0, totalAmount - (Number(s.deliveryCost) || 0));
          await updateDoc(doc(db, "sales", s.id), {
            totalProductPrice: subtotal,
            totalAmount,
            netRevenue,
          });
          fixed++;
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${fixed} sifarişin məbləği məhsulların qiymət cəmindən düzgün bərpa edildi.`,
          changedCount: fixed,
          executedAt: nowISO,
        };
      }

      case "assign_unassigned_courier_orders": {
        const activeCouriers = couriers.filter((c) => c.status === "active");
        const chosen =
          activeCouriers.find((c) => c.id === proposal.params?.courierId) ||
          activeCouriers.find((c) => c.name.toLowerCase().includes("columba")) ||
          activeCouriers[0];
        if (!chosen) {
          return {
            success: false,
            tool: proposal.tool,
            title: proposal.title,
            summary: "Sistemdə aktiv kuryer tapılmadı.",
            changedCount: 0,
            executedAt: nowISO,
          };
        }
        const targets = sales.filter(
          (s) => s.status === "gözləyir" && s.deliveryType === "courier" && !s.courierId && !s.courierName
        );
        let assigned = 0;
        for (const s of targets) {
          await updateDoc(doc(db, "sales", s.id), {
            courierId: chosen.id,
            courierName: chosen.name,
            deliveryCost: s.deliveryCost > 0 ? s.deliveryCost : chosen.standardDeliveryFee || 0,
          });
          assigned++;
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${assigned} gözləyən sifariş "${chosen.name}" kuryerinə təyin edildi.`,
          changedCount: assigned,
          executedAt: nowISO,
        };
      }

      case "remove_duplicate_expenses": {
        const dupExpMap = new Map<string, Expense[]>();
        for (const e of expenses) {
          if (e.source === "auto_delivery") continue;
          const key = `${getExpenseYMD(e)}|${Number(e.amount)}|${(e.category || "").toLowerCase()}`;
          const arr = dupExpMap.get(key) || [];
          arr.push(e);
          dupExpMap.set(key, arr);
        }
        let removed = 0;
        for (const grp of dupExpMap.values()) {
          if (grp.length <= 1) continue;
          // Keep the first record, delete extra duplicates
          const extras = grp.slice(1);
          for (const dup of extras) {
            await deleteDoc(doc(db, "expenses", dup.id));
            removed++;
          }
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${removed} dublikat xərc qeydi silindi, orijinal qeydlər qorundu.`,
          changedCount: removed,
          executedAt: nowISO,
        };
      }

      case "reconcile_delivery_expenses": {
        const salesById = new Map<string, Sale>(sales.map((s) => [s.id, s]));
        const autoExpById = new Map<string, Expense>(
          expenses.filter((e) => e.id.startsWith("expense_auto_delivery_")).map((e) => [e.id, e])
        );
        let created = 0;
        let cleaned = 0;

        for (const s of sales) {
          if (s.status === "çatdırılıb" && (Number(s.deliveryCost) || 0) > 0) {
            const expId = `expense_auto_delivery_${s.id}`;
            if (!autoExpById.has(expId)) {
              const displayNum = formatDisplayOrderNumber(s.orderNumber);
              const carrier = s.deliveryType === "courier" ? s.courierName || "Kuryer" : s.cargoCompany || s.deliveryType;
              const autoExp: Expense = {
                id: expId,
                name: `Sifariş ${displayNum} (${s.customerName}) — ${carrier}`,
                amount: Number(s.deliveryCost),
                category: "Çatdırılma",
                paymentMethod: s.deliveryType === "courier" ? "Kuryer Balansı" : "Kargo Ödənişi",
                date: formatToBakuYMD(s.deliveredAt || s.createdAt || nowISO),
                notes: "AI Agent tərəfindən avtomatik uzlaşdırıldı",
                source: "auto_delivery",
                linkedOrderId: s.id,
                linkedOrderNumber: displayNum,
              };
              await setDoc(doc(db, "expenses", expId), autoExp);
              created++;
            }
          }
        }

        for (const e of autoExpById.values()) {
          const saleId = e.linkedOrderId || e.id.replace("expense_auto_delivery_", "");
          const linked = salesById.get(saleId);
          if (!linked || linked.status !== "çatdırılıb" || (Number(linked.deliveryCost) || 0) <= 0) {
            await deleteDoc(doc(db, "expenses", e.id));
            cleaned++;
          }
        }

        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${created} çatışmayan çatdırılma xərci yaradıldı, ${cleaned} yetim xərc təmizləndi.`,
          changedCount: created + cleaned,
          executedAt: nowISO,
        };
      }

      case "merge_duplicate_customers": {
        const custByPhone = new Map<string, Customer[]>();
        for (const c of customers) {
          const tail = normalizePhoneTail(c.phone);
          if (tail.length < 9) continue;
          const arr = custByPhone.get(tail) || [];
          arr.push(c);
          custByPhone.set(tail, arr);
        }
        let merged = 0;
        for (const grp of custByPhone.values()) {
          if (grp.length <= 1) continue;
          // Choose primary profile with highest spent / orderCount
          grp.sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0) || (b.orderCount || 0) - (a.orderCount || 0));
          const primary = grp[0];
          const duplicates = grp.slice(1);
          const mergedAddresses = new Set<string>(primary.addresses || []);

          for (const dup of duplicates) {
            (dup.addresses || []).forEach((addr) => {
              if (addr && addr.trim()) mergedAddresses.add(addr.trim());
            });
            // Re-link sales pointing to dup
            const dupSales = sales.filter((s) => s.customerId === dup.id);
            for (const ds of dupSales) {
              await updateDoc(doc(db, "sales", ds.id), {
                customerId: primary.id,
                customerName: primary.name || ds.customerName,
              });
            }
            await deleteDoc(doc(db, "customers", dup.id));
            merged++;
          }

          await updateDoc(doc(db, "customers", primary.id), {
            addresses: Array.from(mergedAddresses),
          });
        }

        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${merged} dublikat müştəri profili uğurla əsas profillərə birləşdirildi.`,
          changedCount: merged,
          executedAt: nowISO,
        };
      }

      case "recalculate_customer_stats": {
        const vipThreshold = settings.vipThreshold || 5;
        const realMap = new Map<string, { count: number; spent: number; lastDate?: string }>();
        for (const s of sales) {
          if (s.status !== "çatdırılıb" || !s.customerId) continue;
          const cur = realMap.get(s.customerId) || { count: 0, spent: 0 };
          cur.count += 1;
          cur.spent += Number(s.totalAmount) || 0;
          if (!cur.lastDate || (s.createdAt && s.createdAt > cur.lastDate)) {
            cur.lastDate = s.createdAt;
          }
          realMap.set(s.customerId, cur);
        }

        let updated = 0;
        for (const c of customers) {
          const real = realMap.get(c.id) || { count: 0, spent: 0 };
          const shouldBeVip = real.count >= vipThreshold;
          if (
            (c.orderCount || 0) !== real.count ||
            Math.abs((c.totalSpent || 0) - real.spent) > 0.5 ||
            Boolean(c.isVIP) !== shouldBeVip
          ) {
            await updateDoc(doc(db, "customers", c.id), {
              orderCount: real.count,
              totalSpent: Math.round(real.spent * 100) / 100,
              isVIP: shouldBeVip,
              ...(real.lastDate ? { lastOrderDate: real.lastDate } : {}),
            });
            updated++;
          }
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${updated} müştərinin sifariş sayı, xərcləməsi və VIP statusu yeniləndi.`,
          changedCount: updated,
          executedAt: nowISO,
        };
      }

      case "restock_critical_products": {
        const addQty = Math.max(1, Number(proposal.params?.addQty) || 30);
        const defaultLow = settings.lowStockThreshold || 5;
        const targets = products.filter((p) => {
          const lim = p.lowStockThreshold > 0 ? p.lowStockThreshold : defaultLow;
          return (p.stock || 0) <= lim;
        });
        let restocked = 0;
        for (const p of targets) {
          const prodRef = doc(db, "products", p.id);
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(prodRef);
            if (!snap.exists()) return;
            const cur = snap.data() as Product;
            const entry: StockHistoryItem = {
              date: nowISO,
              change: addQty,
              reason: "Alış",
              note: "Anbar AI Agenti tərəfindən kritik stok bərpası",
            };
            tx.update(prodRef, {
              stock: (cur.stock || 0) + addQty,
              stockHistory: [entry, ...(cur.stockHistory || [])],
            });
          });
          restocked++;
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${restocked} məhsulun anbar qalığına +${addQty} ədəd əlavə edildi.`,
          changedCount: restocked,
          executedAt: nowISO,
        };
      }

      case "fix_negative_margin_prices": {
        const targets = products.filter((p) => (p.costPrice || 0) > 0 && (p.price || 0) <= p.costPrice);
        let fixed = 0;
        for (const p of targets) {
          const safePrice = Math.ceil(p.costPrice * 1.35);
          await updateDoc(doc(db, "products", p.id), { price: safePrice });
          fixed++;
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${fixed} məhsulun satış qiyməti maya dəyərindən +35% yuxarı təhlükəsiz səviyyəyə düzəldildi.`,
          changedCount: fixed,
          executedAt: nowISO,
        };
      }

      case "optimize_low_stock_thresholds": {
        const nowMs = Date.now();
        const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
        const sold30d = new Map<string, number>();
        for (const s of sales) {
          if (s.status === "ləğv edilib") continue;
          const t = new Date(s.createdAt).getTime();
          if (isNaN(t) || nowMs - t > THIRTY_DAYS) continue;
          for (const it of s.items || []) {
            sold30d.set(it.productId, (sold30d.get(it.productId) || 0) + (Number(it.qty) || 0));
          }
        }
        let updated = 0;
        for (const p of products) {
          const s30 = sold30d.get(p.id) || 0;
          const recommended = Math.max(5, Math.ceil((s30 / 30) * 7));
          if (p.lowStockThreshold !== recommended) {
            await updateDoc(doc(db, "products", p.id), { lowStockThreshold: recommended });
            updated++;
          }
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${updated} məhsulun minimum stok həddi 7 günlük satış sürətinə uyğunlaşdırıldı.`,
          changedCount: updated,
          executedAt: nowISO,
        };
      }

      case "transfer_stock_to_low_depot": {
        const qty = Math.max(1, Number(proposal.params?.qty) || 20);
        const courier =
          couriers.find((c) => c.id === proposal.params?.courierId) ||
          couriers.find((c) => (c.isDepotBased || c.name.toLowerCase().includes("columba")) && (c.stock_quantity || 0) < 10);
        const product =
          products.find((p) => p.id === proposal.params?.productId) ||
          products.find((p) => (p.stock || 0) >= qty);

        if (!courier || !product || (product.stock || 0) < qty) {
          return {
            success: false,
            tool: proposal.tool,
            title: proposal.title,
            summary: "Köçürmə üçün uyğun kuryer və ya kifayət qədər anbar qalığı tapılmadı.",
            changedCount: 0,
            executedAt: nowISO,
          };
        }

        const prodRef = doc(db, "products", product.id);
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(prodRef);
          if (!snap.exists()) return;
          const cur = snap.data() as Product;
          const entry: StockHistoryItem = {
            date: nowISO,
            change: -qty,
            reason: "Depoya Köçürmə",
            note: `Kuryer AI Agenti tərəfindən ${courier.name} deposuna köçürmə`,
          };
          tx.update(prodRef, {
            stock: Math.max(0, (cur.stock || 0) - qty),
            stockHistory: [entry, ...(cur.stockHistory || [])],
          });
        });

        await updateDoc(doc(db, "couriers", courier.id), {
          stock_quantity: (courier.stock_quantity || 0) + qty,
        });

        const transferId = `transfer_${Date.now()}`;
        await setDoc(doc(db, "stockTransfers", transferId), {
          id: transferId,
          date: nowISO,
          productId: product.id,
          productName: product.name,
          quantity: qty,
        });

        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${qty} ədəd "${product.name}" anbardan ${courier.name} deposuna köçürüldü.`,
          changedCount: 1,
          executedAt: nowISO,
        };
      }

      case "recalculate_courier_stats": {
        let updated = 0;
        for (const c of couriers) {
          const delivered = sales.filter((s) => s.courierId === c.id && s.status === "çatdırılıb");
          const realDel = delivered.length;
          const realEarn = delivered.reduce((a, s) => a + (Number(s.deliveryCost) || 0), 0);
          if ((c.totalDeliveries || 0) !== realDel || Math.abs((c.totalEarnings || 0) - realEarn) > 0.5) {
            await updateDoc(doc(db, "couriers", c.id), {
              totalDeliveries: realDel,
              totalEarnings: Math.round(realEarn * 100) / 100,
            });
            updated++;
          }
        }
        return {
          success: true,
          tool: proposal.tool,
          title: proposal.title,
          summary: `${updated} kuryerin çatdırılma sayı və qazanc göstəriciləri yeniləndi.`,
          changedCount: updated,
          executedAt: nowISO,
        };
      }

      default:
        return {
          success: false,
          tool: proposal.tool,
          title: proposal.title,
          summary: "Naməlum əməliyyat növü.",
          changedCount: 0,
          executedAt: nowISO,
        };
    }
  } catch (err: any) {
    return {
      success: false,
      tool: proposal.tool,
      title: proposal.title,
      summary: `İcra zamanı xəta: ${err?.message || String(err)}`,
      changedCount: 0,
      executedAt: nowISO,
    };
  }
}
