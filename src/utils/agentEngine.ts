import { Sale, Expense, Customer, Product, Courier, Settings, StockTransfer } from "../types";
import { formatToBakuYMD, getBakuTodayYMD } from "./orderFormatter";

export type AgentId = "executive" | "sales" | "expenses" | "customers" | "inventory" | "couriers";
export type AgentPeriod = "today" | "7d" | "month" | "prev_month" | "all";
export type AlertSeverity = "critical" | "warning" | "ok" | "info";

export interface AgentFinding {
  id: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
  recommendation?: string;
  route?: string;
}

export interface AgentMetric {
  label: string;
  value: string;
  subtext?: string;
  tone?: "default" | "positive" | "warning" | "danger";
}

export interface AgentBreakdownRow {
  label: string;
  secondary?: string;
  value: string;
  badge?: string;
  tone?: "default" | "positive" | "warning" | "danger";
}

export interface AgentReport {
  id: AgentId;
  name: string;
  shortName: string;
  role: string;
  route: string;
  score: number; // 0 - 100
  status: "healthy" | "attention" | "critical";
  summary: string;
  metrics: AgentMetric[];
  findings: AgentFinding[];
  breakdownTitle?: string;
  breakdownRows?: AgentBreakdownRow[];
  generatedAt: string;
  periodLabel: string;
}

export interface AgentEngineInput {
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  products: Product[];
  couriers: Courier[];
  stockTransfers?: StockTransfer[];
  settings: Settings;
  period: AgentPeriod;
}

const PERIOD_LABELS: Record<AgentPeriod, string> = {
  today: "Bu gün",
  "7d": "Son 7 gün",
  month: "Bu ay",
  prev_month: "Ötən ay",
  all: "Bütün dövr",
};

export function getPeriodLabel(period: AgentPeriod): string {
  return PERIOD_LABELS[period] || "Bu ay";
}

function getDateWindow(period: AgentPeriod): { start: string; end: string; prevStart: string; prevEnd: string } {
  const todayStr = getBakuTodayYMD(); // YYYY-MM-DD
  const todayDate = new Date(`${todayStr}T12:00:00+04:00`);

  const shiftDays = (d: Date, delta: number): string => {
    const c = new Date(d.getTime());
    c.setDate(c.getDate() + delta);
    return formatToBakuYMD(c.toISOString());
  };

  if (period === "today") {
    const yest = shiftDays(todayDate, -1);
    return { start: todayStr, end: todayStr, prevStart: yest, prevEnd: yest };
  }

  if (period === "7d") {
    return {
      start: shiftDays(todayDate, -6),
      end: todayStr,
      prevStart: shiftDays(todayDate, -13),
      prevEnd: shiftDays(todayDate, -7),
    };
  }

  const [y, m] = todayStr.split("-").map(Number);
  if (period === "month") {
    const start = `${y}-${String(m).padStart(2, "0")}-01`;
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    const prevStart = `${prevY}-${String(prevM).padStart(2, "0")}-01`;
    const lastDayPrev = new Date(y, m - 1, 0).getDate();
    const prevEnd = `${prevY}-${String(prevM).padStart(2, "0")}-${String(lastDayPrev).padStart(2, "0")}`;
    return { start, end: todayStr, prevStart, prevEnd };
  }

  if (period === "prev_month") {
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    const lastDayPrev = new Date(y, m - 1, 0).getDate();
    const start = `${prevY}-${String(prevM).padStart(2, "0")}-01`;
    const end = `${prevY}-${String(prevM).padStart(2, "0")}-${String(lastDayPrev).padStart(2, "0")}`;

    const prev2Y = prevM === 1 ? prevY - 1 : prevY;
    const prev2M = prevM === 1 ? 12 : prevM - 1;
    const lastDayPrev2 = new Date(prevY, prevM - 1, 0).getDate();
    return {
      start,
      end,
      prevStart: `${prev2Y}-${String(prev2M).padStart(2, "0")}-01`,
      prevEnd: `${prev2Y}-${String(prev2M).padStart(2, "0")}-${String(lastDayPrev2).padStart(2, "0")}`,
    };
  }

  return { start: "1970-01-01", end: "2999-12-31", prevStart: "", prevEnd: "" };
}

function inRange(ymd: string, start: string, end: string): boolean {
  if (!ymd || !start || !end) return false;
  return ymd >= start && ymd <= end;
}

function getSaleCreatedYMD(s: Sale): string {
  return formatToBakuYMD(s.createdAt || s.order_created_at || "");
}

function getSaleRevenueYMD(s: Sale): string {
  if (s.status === "çatdırılıb") {
    const del = s.deliveredAt || s.delivery_date;
    if (del) {
      if (typeof del === "string") return formatToBakuYMD(del);
      if (typeof del.toDate === "function") return formatToBakuYMD(del.toDate().toISOString());
      if (typeof del.seconds === "number") return formatToBakuYMD(new Date(del.seconds * 1000).toISOString());
    }
  }
  return getSaleCreatedYMD(s);
}

function getExpenseYMD(e: Expense): string {
  if (e.date && /^\d{4}-\d{2}-\d{2}/.test(e.date)) {
    return e.date.slice(0, 10);
  }
  return formatToBakuYMD(e.date || (e as any).createdAt || "");
}

function fmtMoney(n: number, currency = "₼"): string {
  const val = Number.isFinite(n) ? n : 0;
  return `${val.toLocaleString("az-AZ", { maximumFractionDigits: 2 })} ${currency}`;
}

function scoreToStatus(score: number): "healthy" | "attention" | "critical" {
  if (score >= 80) return "healthy";
  if (score >= 55) return "attention";
  return "critical";
}

function clampScore(n: number): number {
  return Math.max(5, Math.min(100, Math.round(n)));
}

function escapeHtml(text: any): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * 1. SATIŞ NƏZARƏT AGENTİ (Sales Watchdog)
 */
function runSalesAgent(input: AgentEngineInput): AgentReport {
  const { sales, settings, period } = input;
  const currency = settings.currency || "₼";
  const win = getDateWindow(period);
  const nowMs = Date.now();

  const periodCreated = sales.filter((s) => inRange(getSaleCreatedYMD(s), win.start, win.end));
  const periodDelivered = sales.filter((s) => s.status === "çatdırılıb" && inRange(getSaleRevenueYMD(s), win.start, win.end));
  const periodCancelled = periodCreated.filter((s) => s.status === "ləğv edilib");

  const prevDelivered = win.prevStart
    ? sales.filter((s) => s.status === "çatdırılıb" && inRange(getSaleRevenueYMD(s), win.prevStart, win.prevEnd))
    : [];

  const grossRevenue = periodDelivered.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0);
  const netRevenue = periodDelivered.reduce((acc, s) => acc + (Number(s.netRevenue ?? s.totalAmount) || 0), 0);
  const prevRevenue = prevDelivered.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0);
  const aov = periodDelivered.length > 0 ? grossRevenue / periodDelivered.length : 0;

  const allPending = sales.filter((s) => s.status === "gözləyir");
  const overdue24h = allPending.filter((s) => {
    const t = new Date(s.createdAt).getTime();
    return !isNaN(t) && nowMs - t > 24 * 60 * 60 * 1000;
  });
  const overdue48h = allPending.filter((s) => {
    const t = new Date(s.createdAt).getTime();
    return !isNaN(t) && nowMs - t > 48 * 60 * 60 * 1000;
  });

  const cancelRate = periodCreated.length > 0 ? (periodCancelled.length / periodCreated.length) * 100 : 0;
  const revGrowth = prevRevenue > 0 ? ((grossRevenue - prevRevenue) / prevRevenue) * 100 : grossRevenue > 0 ? 100 : 0;

  const unsyncedTelegram = periodCreated.filter(
    (s) => s.status !== "ləğv edilib" && !s.telegramMessageId && !s.telegram_message_id
  );
  const zeroAmountActive = periodCreated.filter((s) => s.status !== "ləğv edilib" && (Number(s.totalAmount) || 0) <= 0);
  const totalDiscounts = periodDelivered.reduce((acc, s) => acc + (Number(s.discountAmount) || 0), 0);

  let score = 100;
  const findings: AgentFinding[] = [];

  if (overdue48h.length > 0) {
    score -= Math.min(30, 12 + overdue48h.length * 4);
    findings.push({
      id: "sales_overdue_48h",
      severity: "critical",
      title: `${overdue48h.length} sifariş 48 saatdan çoxdur gözləyir`,
      detail: `Ümumi məbləği ${fmtMoney(overdue48h.reduce((a, s) => a + (Number(s.totalAmount) || 0), 0), currency)} olan sifarişlər uzun müddətdir tamamlanmayıb.`,
      recommendation: "Satışlar bölməsində bu sifarişlərin kuryer və müştəri əlaqəsini dərhal yoxlayın.",
      route: "/sales",
    });
  } else if (overdue24h.length > 0) {
    score -= Math.min(18, 8 + overdue24h.length * 2);
    findings.push({
      id: "sales_overdue_24h",
      severity: "warning",
      title: `${overdue24h.length} sifariş 24 saatdan çoxdur gözləyir`,
      detail: `Gözləyən potensial dövriyyə: ${fmtMoney(overdue24h.reduce((a, s) => a + (Number(s.totalAmount) || 0), 0), currency)}.`,
      recommendation: "Müştərilərə WhatsApp vasitəsilə çatdırılma statusunu göndərin.",
      route: "/sales",
    });
  }

  if (cancelRate >= 20 && periodCreated.length >= 3) {
    score -= 22;
    findings.push({
      id: "sales_high_cancel",
      severity: "critical",
      title: `Yüksək ləğv faizi: ${cancelRate.toFixed(1)}%`,
      detail: `${periodCreated.length} sifarişdən ${periodCancelled.length}-i ləğv edilib.`,
      recommendation: "Sifariş təsdiqi prosesini və ləğv səbəblərini Sifariş Auditi bölməsində araşdırın.",
      route: "/sales-audit",
    });
  } else if (cancelRate >= 10 && periodCreated.length >= 3) {
    score -= 10;
    findings.push({
      id: "sales_med_cancel",
      severity: "warning",
      title: `Ləğv faizi diqqət tələb edir: ${cancelRate.toFixed(1)}%`,
      detail: `${periodCancelled.length} sifariş ləğv olunub.`,
      recommendation: "Çatdırılmadan əvvəl WhatsApp təsdiq mesajı göndərmək imtinanı azaldır.",
      route: "/sales",
    });
  }

  if (prevRevenue > 0 && revGrowth <= -25) {
    score -= 15;
    findings.push({
      id: "sales_drop",
      severity: "warning",
      title: `Satışlarda əvvəlki dövrə nisbətən ${Math.abs(revGrowth).toFixed(1)}% azalma`,
      detail: `Cari dövr: ${fmtMoney(grossRevenue, currency)} vs Əvvəlki dövr: ${fmtMoney(prevRevenue, currency)}.`,
      recommendation: "Reklam kampaniyalarını və yatmış VIP müştərilərə təkrar təklifləri aktivləşdirin.",
      route: "/statistics",
    });
  }

  if (zeroAmountActive.length > 0) {
    score -= 8;
    findings.push({
      id: "sales_zero_amount",
      severity: "warning",
      title: `${zeroAmountActive.length} aktiv sifarişin məbləği 0 ${currency} göstərilir`,
      detail: `Sifariş №: ${zeroAmountActive.slice(0, 4).map((s) => `#${s.orderNumber}`).join(", ")}`,
      recommendation: "Qiymət məlumatlarını yoxlayıb düzəliş edin.",
      route: "/sales",
    });
  }

  if (unsyncedTelegram.length > 0) {
    findings.push({
      id: "sales_unsynced_tg",
      severity: "info",
      title: `${unsyncedTelegram.length} sifariş Telegram qrupuna göndərilməyib`,
      detail: "Bu sifarişlərdə Telegram mesaj ID-si qeydə alınmayıb.",
      recommendation: "Ayarlar bölməsində avtomatik Telegram göndərişini aktiv edə bilərsiniz.",
      route: "/settings",
    });
  }

  if (period === "today") {
    const goal = settings.dailySalesGoal && settings.dailySalesGoal > 0 ? settings.dailySalesGoal : 500;
    const goalPct = Math.round((grossRevenue / goal) * 100);
    if (goalPct >= 100) {
      findings.push({
        id: "sales_goal_hit",
        severity: "ok",
        title: `Gündəlik satış hədəfi tamamlandı (${goalPct}%)`,
        detail: `Hədəf ${fmtMoney(goal, currency)} idi, çatdırılan satış ${fmtMoney(grossRevenue, currency)} oldu.`,
      });
    }
  }

  if (findings.length === 0) {
    findings.push({
      id: "sales_all_ok",
      severity: "ok",
      title: "Satış axını stabil və nəzarət altındadır",
      detail: "Gecikən sifariş və yüksək ləğv riski aşkarlanmadı.",
    });
  }

  // Breakdown by delivery type
  const channelMap = new Map<string, { count: number; total: number }>();
  for (const s of periodDelivered) {
    const key = s.deliveryType === "courier" ? "Kuryer" : s.deliveryType || "Digər";
    const cur = channelMap.get(key) || { count: 0, total: 0 };
    cur.count += 1;
    cur.total += Number(s.totalAmount) || 0;
    channelMap.set(key, cur);
  }
  const breakdownRows: AgentBreakdownRow[] = Array.from(channelMap.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .map(([ch, st]) => ({
      label: ch,
      secondary: `${st.count} çatdırılmış sifariş`,
      value: fmtMoney(st.total, currency),
      badge: grossRevenue > 0 ? `${Math.round((st.total / grossRevenue) * 100)}%` : "0%",
    }));

  const finalScore = clampScore(score);
  return {
    id: "sales",
    name: "Satış Nəzarət Agenti",
    shortName: "Satışlar",
    role: "Sifariş axını, ləğv riski, gecikmələr və satış trendlərinə nəzarət",
    route: "/sales",
    score: finalScore,
    status: scoreToStatus(finalScore),
    summary: `${getPeriodLabel(period)} üzrə ${periodDelivered.length} çatdırılmış sifarişdən ${fmtMoney(grossRevenue, currency)} dövriyyə qeydə alınıb. Gözləyən ${allPending.length} sifariş mövcuddur.${totalDiscounts > 0 ? ` Endirimlər: ${fmtMoney(totalDiscounts, currency)}.` : ""}`,
    metrics: [
      {
        label: "Çatdırılan Satış",
        value: fmtMoney(grossRevenue, currency),
        subtext: win.prevStart ? `Əvvəlki dövrə görə ${revGrowth >= 0 ? "+" : ""}${revGrowth.toFixed(1)}%` : `${periodDelivered.length} sifariş`,
        tone: revGrowth >= 0 ? "positive" : "warning",
      },
      {
        label: "Xalis Satış Gəliri",
        value: fmtMoney(netRevenue, currency),
        subtext: `Orta çek (AOV): ${fmtMoney(aov, currency)}`,
      },
      {
        label: "Gözləyən Sifariş",
        value: `${allPending.length} ədəd`,
        subtext: overdue24h.length > 0 ? `${overdue24h.length}-i 24s+ gecikir` : "Hamısı vaxtındadır",
        tone: overdue48h.length > 0 ? "danger" : overdue24h.length > 0 ? "warning" : "positive",
      },
      {
        label: "Ləğv Faizi",
        value: `${cancelRate.toFixed(1)}%`,
        subtext: `${periodCancelled.length} / ${periodCreated.length} sifariş`,
        tone: cancelRate >= 20 ? "danger" : cancelRate >= 10 ? "warning" : "positive",
      },
    ],
    findings,
    breakdownTitle: "Satış Kanalları üzrə Paylanma",
    breakdownRows,
    generatedAt: new Date().toISOString(),
    periodLabel: getPeriodLabel(period),
  };
}

/**
 * 2. XƏRC & MƏNFƏƏT NƏZARƏT AGENTİ (Expense & Margin Guard)
 */
function runExpenseAgent(input: AgentEngineInput): AgentReport {
  const { sales, expenses, settings, period } = input;
  const currency = settings.currency || "₼";
  const win = getDateWindow(period);

  const periodExpenses = expenses.filter((e) => inRange(getExpenseYMD(e), win.start, win.end));
  const prevExpenses = win.prevStart
    ? expenses.filter((e) => inRange(getExpenseYMD(e), win.prevStart, win.prevEnd))
    : [];
  const periodDelivered = sales.filter((s) => s.status === "çatdırılıb" && inRange(getSaleRevenueYMD(s), win.start, win.end));

  const totalExp = periodExpenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0);
  const prevExp = prevExpenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0);
  const totalRev = periodDelivered.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0);
  const netProfit = totalRev - totalExp;
  const expRatio = totalRev > 0 ? (totalExp / totalRev) * 100 : totalExp > 0 ? 100 : 0;
  const profitMargin = totalRev > 0 ? (netProfit / totalRev) * 100 : 0;
  const expGrowth = prevExp > 0 ? ((totalExp - prevExp) / prevExp) * 100 : 0;

  // Group by category
  const catMap = new Map<string, { amount: number; count: number }>();
  for (const e of periodExpenses) {
    const cat = e.category || "Digər";
    const cur = catMap.get(cat) || { amount: 0, count: 0 };
    cur.amount += Number(e.amount) || 0;
    cur.count += 1;
    catMap.set(cat, cur);
  }
  const sortedCats = Array.from(catMap.entries()).sort((a, b) => b[1].amount - a[1].amount);

  // Detect potential duplicate manual expenses (same date + same amount + same category)
  const dupKeyMap = new Map<string, Expense[]>();
  for (const e of periodExpenses) {
    if (e.source === "auto_delivery") continue;
    const key = `${getExpenseYMD(e)}|${Number(e.amount)}|${(e.category || "").toLowerCase()}`;
    const arr = dupKeyMap.get(key) || [];
    arr.push(e);
    dupKeyMap.set(key, arr);
  }
  const duplicateGroups = Array.from(dupKeyMap.values()).filter((g) => g.length > 1);

  // Detect unusually high single expense spikes (> 3x average)
  const avgExp = periodExpenses.length > 0 ? totalExp / periodExpenses.length : 0;
  const spikes = periodExpenses.filter((e) => periodExpenses.length >= 4 && Number(e.amount) > avgExp * 3 && Number(e.amount) >= 50);

  let score = 100;
  const findings: AgentFinding[] = [];

  if (netProfit < 0 && (totalRev > 0 || totalExp > 0)) {
    score -= 35;
    findings.push({
      id: "exp_negative_profit",
      severity: "critical",
      title: `Zərər xəbərdarlığı: ${fmtMoney(netProfit, currency)}`,
      detail: `Seçilmiş dövrdə xərclər (${fmtMoney(totalExp, currency)}) satış gəlirini (${fmtMoney(totalRev, currency)}) üstələyib.`,
      recommendation: "Ən böyük xərc kateqoriyalarını (xüsusən reklam və əməliyyat xərclərini) dərhal optimallaşdırın.",
      route: "/expenses",
    });
  } else if (expRatio >= 60 && totalRev > 0) {
    score -= 22;
    findings.push({
      id: "exp_high_ratio",
      severity: "warning",
      title: `Xərc yükü yüksəkdir: gəlirin ${expRatio.toFixed(1)}%-i`,
      detail: `Mənfəət marjası ${profitMargin.toFixed(1)}% təşkil edir.`,
      recommendation: "Çatdırılma və reklam xərclərinin sifariş başına düşən payını azaldın.",
      route: "/statistics",
    });
  }

  if (sortedCats.length > 0 && totalExp > 0) {
    const [topCat, topStat] = sortedCats[0];
    const topShare = (topStat.amount / totalExp) * 100;
    if (topShare >= 55 && sortedCats.length >= 2) {
      score -= 10;
      findings.push({
        id: "exp_dominant_cat",
        severity: "warning",
        title: `"${topCat}" kateqoriyası bütün xərclərin ${topShare.toFixed(0)}%-ni tutur`,
        detail: `Cəmi ${fmtMoney(topStat.amount, currency)} (${topStat.count} qeyd).`,
        recommendation: "Bu kateqoriya üzrə büdcə limiti təyin etmək tövsiyə olunur.",
        route: "/expenses",
      });
    }
  }

  if (duplicateGroups.length > 0) {
    score -= 12;
    const sample = duplicateGroups[0][0];
    findings.push({
      id: "exp_possible_dups",
      severity: "warning",
      title: `${duplicateGroups.length} mümkün dublikat xərc qeydi aşkarlandı`,
      detail: `Məsələn: ${sample.name} — ${fmtMoney(sample.amount, currency)} (${getExpenseYMD(sample)} tarixində təkrarlanır).`,
      recommendation: "Xərclər cədvəlində eyni tarix və məbləğli qeydləri yoxlayın.",
      route: "/expenses",
    });
  }

  if (spikes.length > 0) {
    score -= 8;
    const topSpike = spikes.sort((a, b) => b.amount - a.amount)[0];
    findings.push({
      id: "exp_spike",
      severity: "info",
      title: `${spikes.length} qeyri-adi yüksək xərc sıçrayışı`,
      detail: `Ən yüksək: "${topSpike.name}" — ${fmtMoney(topSpike.amount, currency)} (orta xərcdən 3× çox).`,
      route: "/expenses",
    });
  }

  if (prevExp > 0 && expGrowth >= 35) {
    score -= 10;
    findings.push({
      id: "exp_growth_spike",
      severity: "warning",
      title: `Xərclər əvvəlki dövrə görə +${expGrowth.toFixed(1)}% artıb`,
      detail: `Əvvəlki dövr: ${fmtMoney(prevExp, currency)} → Cari dövr: ${fmtMoney(totalExp, currency)}.`,
      route: "/expenses",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "exp_healthy",
      severity: "ok",
      title: "Xərc balansı və mənfəət marjası sağlamdır",
      detail: `Xərclər dövriyyənin ${expRatio.toFixed(1)}%-ni təşkil edir, dublikat aşkarlanmadı.`,
    });
  }

  const breakdownRows: AgentBreakdownRow[] = sortedCats.slice(0, 6).map(([cat, st]) => ({
    label: cat,
    secondary: `${st.count} əməliyyat`,
    value: fmtMoney(st.amount, currency),
    badge: totalExp > 0 ? `${Math.round((st.amount / totalExp) * 100)}%` : "0%",
    tone: totalExp > 0 && st.amount / totalExp > 0.5 ? "warning" : "default",
  }));

  const finalScore = clampScore(score);
  return {
    id: "expenses",
    name: "Xərc & Maliyyə Agenti",
    shortName: "Xərclər",
    role: "Xərc nisbəti, mənfəət marjası, dublikat və büdcə sıçrayışlarına nəzarət",
    route: "/expenses",
    score: finalScore,
    status: scoreToStatus(finalScore),
    summary: `${getPeriodLabel(period)} üzrə cəmi ${fmtMoney(totalExp, currency)} xərc (${periodExpenses.length} qeyd), xalis nəticə ${fmtMoney(netProfit, currency)} (${profitMargin.toFixed(1)}% marja).`,
    metrics: [
      {
        label: "Cəmi Xərc",
        value: fmtMoney(totalExp, currency),
        subtext: `${periodExpenses.length} qeyd`,
        tone: expRatio > 60 ? "danger" : expRatio > 40 ? "warning" : "default",
      },
      {
        label: "Xalis Mənfəət",
        value: fmtMoney(netProfit, currency),
        subtext: `Marja: ${profitMargin.toFixed(1)}%`,
        tone: netProfit < 0 ? "danger" : profitMargin >= 30 ? "positive" : "warning",
      },
      {
        label: "Xərc / Gəlir Nisbəti",
        value: `${expRatio.toFixed(1)}%`,
        subtext: prevExp > 0 ? `Dövr artımı: ${expGrowth >= 0 ? "+" : ""}${expGrowth.toFixed(0)}%` : "Norma: < 45%",
        tone: expRatio >= 60 ? "danger" : expRatio >= 45 ? "warning" : "positive",
      },
      {
        label: "Ən Böyük Kateqoriya",
        value: sortedCats[0]?.[0] || "Yoxdur",
        subtext: sortedCats[0] ? fmtMoney(sortedCats[0][1].amount, currency) : "0",
      },
    ],
    findings,
    breakdownTitle: "Kateqoriyalar üzrə Xərc Paylanması",
    breakdownRows,
    generatedAt: new Date().toISOString(),
    periodLabel: getPeriodLabel(period),
  };
}

/**
 * 3. MÜŞTƏRİ & CRM AGENTİ (Customer & Retention Agent)
 */
function runCustomerAgent(input: AgentEngineInput): AgentReport {
  const { sales, customers, settings, period } = input;
  const currency = settings.currency || "₼";
  const win = getDateWindow(period);
  const nowMs = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  const vipCustomers = customers.filter((c) => c.isVIP || (c.orderCount || 0) >= (settings.vipThreshold || 5));
  const blacklisted = customers.filter((c) => c.isBlacklisted);
  const repeatCustomers = customers.filter((c) => (c.orderCount || 0) >= 2);
  const repeatRate = customers.length > 0 ? (repeatCustomers.length / customers.length) * 100 : 0;

  const newInPeriod = customers.filter((c) => inRange(formatToBakuYMD(c.createdAt || ""), win.start, win.end));

  // Compute last order date per customer from sales
  const lastOrderByCust = new Map<string, number>();
  const spentByCust = new Map<string, number>();
  const countByCust = new Map<string, number>();
  for (const s of sales) {
    if (s.status === "ləğv edilib") continue;
    const key = s.customerId || s.customerPhone || s.customerName;
    if (!key) continue;
    const t = new Date(s.createdAt).getTime();
    if (!isNaN(t) && t > (lastOrderByCust.get(key) || 0)) {
      lastOrderByCust.set(key, t);
    }
    if (s.status === "çatdırılıb") {
      spentByCust.set(key, (spentByCust.get(key) || 0) + (Number(s.totalAmount) || 0));
      countByCust.set(key, (countByCust.get(key) || 0) + 1);
    }
  }

  // Sleeping valuable customers (>= 2 orders, no order in >30 days, not blacklisted)
  const sleepingValuable = customers.filter((c) => {
    if (c.isBlacklisted) return false;
    const orders = Math.max(c.orderCount || 0, countByCust.get(c.id) || 0);
    if (orders < 2) return false;
    const lastMs = lastOrderByCust.get(c.id) || (c.lastOrderDate ? new Date(c.lastOrderDate).getTime() : 0);
    return lastMs > 0 && nowMs - lastMs > THIRTY_DAYS_MS;
  });

  // Duplicate phone numbers across customer records
  const phoneCounts = new Map<string, number>();
  let missingPhoneCount = 0;
  for (const c of customers) {
    const clean = (c.phone || "").replace(/\D/g, "").slice(-9);
    if (!clean) {
      missingPhoneCount++;
    } else {
      phoneCounts.set(clean, (phoneCounts.get(clean) || 0) + 1);
    }
  }
  const duplicatePhones = Array.from(phoneCounts.values()).filter((n) => n > 1).length;

  let score = 100;
  const findings: AgentFinding[] = [];

  if (sleepingValuable.length > 0) {
    score -= Math.min(20, 6 + sleepingValuable.length * 2);
    findings.push({
      id: "cust_sleeping_vip",
      severity: sleepingValuable.length >= 5 ? "warning" : "info",
      title: `${sleepingValuable.length} daimi/VIP müştəri 30 gündən çoxdur sifariş verməyib`,
      detail: `Nümunə: ${sleepingValuable.slice(0, 3).map((c) => c.name).join(", ")}.`,
      recommendation: "Bu müştərilərə WhatsApp vasitəsilə xüsusi endirim və ya loyallıq bonusu təklif edin.",
      route: "/loyalty",
    });
  }

  if (duplicatePhones > 0) {
    score -= Math.min(18, 6 + duplicatePhones * 3);
    findings.push({
      id: "cust_dup_phones",
      severity: "warning",
      title: `${duplicatePhones} telefon nömrəsi birdən çox müştəri profilində təkrarlanır`,
      detail: "Təkrarlanan profillər müştəri tarixçəsini və VIP hesablamalarını parçalayır.",
      recommendation: "Müştəri Portfeli bölməsindəki 'Müştəri Birləşdirmə' funksiyası ilə profilləri birləşdirin.",
      route: "/customers",
    });
  }

  if (customers.length >= 5 && blacklisted.length / customers.length > 0.15) {
    score -= 15;
    findings.push({
      id: "cust_blacklist_ratio",
      severity: "warning",
      title: `Qara siyahı payı yüksəkdir (${blacklisted.length} müştəri)`,
      detail: `Ümumi bazanın ${((blacklisted.length / customers.length) * 100).toFixed(1)}%-i qara siyahıdadır.`,
      recommendation: "Yeni sifariş qəbul edərkən qara siyahı yoxlamasına diqqət yetirin.",
      route: "/blacklist",
    });
  }

  if (missingPhoneCount > 0) {
    score -= Math.min(10, missingPhoneCount * 2);
    findings.push({
      id: "cust_missing_phone",
      severity: "info",
      title: `${missingPhoneCount} müştərinin telefon nömrəsi qeyd olunmayıb`,
      detail: "Nömrəsiz profillərə WhatsApp bildirişi və kuryer əlaqəsi mümkün deyil.",
      route: "/customers",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "cust_ok",
      severity: "ok",
      title: "Müştəri bazası təmiz və aktivdir",
      detail: `Təkrar alış faizi ${repeatRate.toFixed(1)}%, profil dublikatı aşkarlanmadı.`,
    });
  }

  const topCustomers = [...customers]
    .sort((a, b) => (b.totalSpent || spentByCust.get(b.id) || 0) - (a.totalSpent || spentByCust.get(a.id) || 0))
    .slice(0, 5);

  const breakdownRows: AgentBreakdownRow[] = topCustomers.map((c) => {
    const spent = c.totalSpent || spentByCust.get(c.id) || 0;
    const cnt = c.orderCount || countByCust.get(c.id) || 0;
    return {
      label: c.name || "Adsız Müştəri",
      secondary: `${cnt} sifariş${c.phone ? ` • ${c.phone}` : ""}`,
      value: fmtMoney(spent, currency),
      badge: c.isVIP ? "VIP" : c.isBlacklisted ? "Qara Siyahı" : undefined,
      tone: c.isBlacklisted ? "danger" : c.isVIP ? "positive" : "default",
    };
  });

  const finalScore = clampScore(score);
  return {
    id: "customers",
    name: "Müştəri & CRM Agenti",
    shortName: "Müştərilər",
    role: "VIP saxlanması, təkrar alış, dublikat profillər və riskli müştəri nəzarəti",
    route: "/customers",
    score: finalScore,
    status: scoreToStatus(finalScore),
    summary: `Bazada ${customers.length} müştəri (${vipCustomers.length} VIP, ${blacklisted.length} qara siyahı). ${getPeriodLabel(period)} ərzində ${newInPeriod.length} yeni müştəri əlavə olunub.`,
    metrics: [
      { label: "Cəmi Müştəri", value: `${customers.length}`, subtext: `+${newInPeriod.length} (${getPeriodLabel(period)})` },
      { label: "VIP Müştərilər", value: `${vipCustomers.length}`, subtext: `Təkrar alış: ${repeatRate.toFixed(1)}%`, tone: "positive" },
      {
        label: "Yatmış Daimilər",
        value: `${sleepingValuable.length}`,
        subtext: "30+ gün sifarişsiz",
        tone: sleepingValuable.length >= 5 ? "warning" : "default",
      },
      {
        label: "Qara Siyahı",
        value: `${blacklisted.length}`,
        subtext: duplicatePhones > 0 ? `${duplicatePhones} dublikat nömrə` : "Dublikat yoxdur",
        tone: blacklisted.length > 0 ? "warning" : "positive",
      },
    ],
    findings,
    breakdownTitle: "Ən Dəyərli Top 5 Müştəri",
    breakdownRows,
    generatedAt: new Date().toISOString(),
    periodLabel: getPeriodLabel(period),
  };
}

/**
 * 4. ANBAR & STOK NƏZARƏT AGENTİ (Inventory & Stock Agent)
 */
function runInventoryAgent(input: AgentEngineInput): AgentReport {
  const { products, sales, settings, period } = input;
  const currency = settings.currency || "₼";
  const defaultLow = settings.lowStockThreshold || 5;
  const nowMs = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  // 30-day sales velocity per product
  const sold30d = new Map<string, number>();
  for (const s of sales) {
    if (s.status === "ləğv edilib") continue;
    const t = new Date(s.createdAt).getTime();
    if (isNaN(t) || nowMs - t > THIRTY_DAYS_MS) continue;
    for (const it of s.items || []) {
      sold30d.set(it.productId, (sold30d.get(it.productId) || 0) + (Number(it.qty) || 0));
    }
  }

  const outOfStock = products.filter((p) => (p.stock || 0) <= 0);
  const lowStock = products.filter((p) => {
    const limit = p.lowStockThreshold > 0 ? p.lowStockThreshold : defaultLow;
    return p.stock > 0 && p.stock <= limit;
  });
  const negativeMargin = products.filter((p) => p.costPrice > 0 && p.price <= p.costPrice);

  const soonStockout: { product: Product; daysLeft: number }[] = [];
  const deadStock: Product[] = [];
  let totalStockUnits = 0;
  let totalCostValue = 0;
  let totalRetailValue = 0;

  for (const p of products) {
    const qty = Math.max(0, Number(p.stock) || 0);
    totalStockUnits += qty;
    totalCostValue += qty * (Number(p.costPrice) || 0);
    totalRetailValue += qty * (Number(p.price) || 0);

    const s30 = sold30d.get(p.id) || 0;
    if (qty > 0 && s30 > 0) {
      const dailyRate = s30 / 30;
      const daysLeft = qty / dailyRate;
      if (daysLeft <= 10) {
        soonStockout.push({ product: p, daysLeft: Math.round(daysLeft) });
      }
    } else if (qty >= 10 && s30 === 0) {
      deadStock.push(p);
    }
  }

  let score = 100;
  const findings: AgentFinding[] = [];

  if (outOfStock.length > 0) {
    score -= Math.min(35, 15 + outOfStock.length * 7);
    findings.push({
      id: "inv_out_of_stock",
      severity: "critical",
      title: `${outOfStock.length} məhsul anbarda tam tükənib!`,
      detail: outOfStock.slice(0, 4).map((p) => p.name).join(", "),
      recommendation: "Təcili təchizat sifarişi verin ki, satış itkisi yaşanmasın.",
      route: "/products",
    });
  }

  if (lowStock.length > 0) {
    score -= Math.min(20, 8 + lowStock.length * 4);
    findings.push({
      id: "inv_low_stock",
      severity: "warning",
      title: `${lowStock.length} məhsul kritik aşağı stok həddindədir`,
      detail: lowStock.slice(0, 4).map((p) => `${p.name} (${p.stock} ədəd)`).join(", "),
      recommendation: "Anbar qalığını bu həftə yeniləyin.",
      route: "/products",
    });
  }

  if (soonStockout.length > 0) {
    score -= 10;
    soonStockout.sort((a, b) => a.daysLeft - b.daysLeft);
    findings.push({
      id: "inv_velocity_risk",
      severity: "warning",
      title: `${soonStockout.length} məhsul cari satış sürəti ilə 10 günə bitə bilər`,
      detail: soonStockout.slice(0, 3).map((x) => `${x.product.name} (~${x.daysLeft} gün)`).join(", "),
      recommendation: "Son 30 günlük satış tempinə görə əvvəlcədən stok artırımı planlaşdırın.",
      route: "/products",
    });
  }

  if (negativeMargin.length > 0) {
    score -= 15;
    findings.push({
      id: "inv_bad_margin",
      severity: "critical",
      title: `${negativeMargin.length} məhsulun satış qiyməti maya dəyərindən aşağı/bərabərdir`,
      detail: negativeMargin.slice(0, 3).map((p) => `${p.name} (${p.price} vs ${p.costPrice})`).join(", "),
      recommendation: "Məhsul qiymətlərini dərhal yenidən yoxlayın.",
      route: "/products",
    });
  }

  if (deadStock.length > 0) {
    findings.push({
      id: "inv_dead_stock",
      severity: "info",
      title: `${deadStock.length} məhsulda son 30 gündə satış qeydə alınmayıb`,
      detail: deadStock.slice(0, 3).map((p) => `${p.name} (${p.stock} ədəd)`).join(", "),
      recommendation: "Hərəkətsiz qalıqlar üçün endirim kampaniyası və ya paket təklifi hazırlayın.",
      route: "/products",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "inv_ok",
      severity: "ok",
      title: "Anbar qalıqları və qiymət marjaları sağlamdır",
      detail: `Cəmi ${totalStockUnits} ədəd məhsul mövcuddur, tükənən SKU yoxdur.`,
    });
  }

  const breakdownRows: AgentBreakdownRow[] = [...products]
    .sort((a, b) => (a.stock || 0) - (b.stock || 0))
    .slice(0, 6)
    .map((p) => {
      const s30 = sold30d.get(p.id) || 0;
      const limit = p.lowStockThreshold > 0 ? p.lowStockThreshold : defaultLow;
      return {
        label: p.name,
        secondary: `Son 30 gün satış: ${s30} ədəd • Qiymət: ${fmtMoney(p.price, currency)}`,
        value: `${p.stock} ədəd`,
        badge: p.stock <= 0 ? "Tükənib" : p.stock <= limit ? "Aşağı" : "Normal",
        tone: p.stock <= 0 ? "danger" : p.stock <= limit ? "warning" : "positive",
      };
    });

  const finalScore = clampScore(score);
  return {
    id: "inventory",
    name: "Anbar & Stok Agenti",
    shortName: "Anbar",
    role: "Stok qalığı, tükənmə proqnozu, maya dəyəri və hərəkətsiz mallara nəzarət",
    route: "/products",
    score: finalScore,
    status: scoreToStatus(finalScore),
    summary: `Anbarda ${products.length} çeşid üzrə ${totalStockUnits} ədəd məhsul var (Pərakəndə dəyər: ${fmtMoney(totalRetailValue, currency)}). ${outOfStock.length} tükənmiş, ${lowStock.length} aşağı stoklu məhsul.`,
    metrics: [
      { label: "Cəmi Qalıq", value: `${totalStockUnits} ədəd`, subtext: `${products.length} məhsul çeşidi` },
      { label: "Anbar Dəyəri", value: fmtMoney(totalRetailValue, currency), subtext: `Maya: ${fmtMoney(totalCostValue, currency)}` },
      {
        label: "Kritik / Tükənmiş",
        value: `${outOfStock.length + lowStock.length}`,
        subtext: `${outOfStock.length} tükənib • ${lowStock.length} aşağı`,
        tone: outOfStock.length > 0 ? "danger" : lowStock.length > 0 ? "warning" : "positive",
      },
      {
        label: "Hərəkətsiz Stok",
        value: `${deadStock.length} çeşid`,
        subtext: "30 gündə 0 satış",
        tone: deadStock.length > 0 ? "warning" : "positive",
      },
    ],
    findings,
    breakdownTitle: "Stok Səviyyəsi (Ən Aşağıdan Başlayaraq)",
    breakdownRows,
    generatedAt: new Date().toISOString(),
    periodLabel: getPeriodLabel(period),
  };
}

/**
 * 5. KURYER & ÇATDIRILMA AGENTİ (Courier & Logistics Agent)
 */
function runCourierAgent(input: AgentEngineInput): AgentReport {
  const { couriers, sales, settings, period } = input;
  const currency = settings.currency || "₼";
  const win = getDateWindow(period);

  const activeCouriers = couriers.filter((c) => c.status === "active");
  const periodSales = sales.filter((s) => inRange(getSaleCreatedYMD(s), win.start, win.end));
  const deliveredInPeriod = sales.filter((s) => s.status === "çatdırılıb" && inRange(getSaleRevenueYMD(s), win.start, win.end));

  const totalDeliveryCost = deliveredInPeriod.reduce((acc, s) => acc + (Number(s.deliveryCost) || 0), 0);
  const avgDeliveryCost = deliveredInPeriod.length > 0 ? totalDeliveryCost / deliveredInPeriod.length : 0;

  // Per-courier performance
  const courierStats = new Map<string, { name: string; delivered: number; cancelled: number; pending: number; cost: number }>();
  for (const c of couriers) {
    courierStats.set(c.id, { name: c.name, delivered: 0, cancelled: 0, pending: 0, cost: 0 });
  }
  let unassignedPending = 0;
  for (const s of periodSales) {
    if (s.status === "gözləyir" && s.deliveryType === "courier" && !s.courierId && !s.courierName) {
      unassignedPending++;
    }
    if (s.courierId) {
      const entry = courierStats.get(s.courierId) || {
        name: s.courierName || "Kuryer",
        delivered: 0,
        cancelled: 0,
        pending: 0,
        cost: 0,
      };
      if (s.status === "çatdırılıb") {
        entry.delivered += 1;
        entry.cost += Number(s.deliveryCost) || 0;
      } else if (s.status === "ləğv edilib") {
        entry.cancelled += 1;
      } else {
        entry.pending += 1;
      }
      courierStats.set(s.courierId, entry);
    }
  }

  const lowDepotCouriers = couriers.filter(
    (c) => (c.isDepotBased || c.name.toLowerCase().includes("columba")) && (c.stock_quantity || 0) < 10
  );
  const highCashBalanceCouriers = couriers.filter((c) => (c.stockBalance || 0) >= 200);
  const highCancelCouriers = Array.from(courierStats.values()).filter(
    (st) => st.delivered + st.cancelled >= 3 && st.cancelled / (st.delivered + st.cancelled) >= 0.25
  );

  let score = 100;
  const findings: AgentFinding[] = [];

  if (unassignedPending > 0) {
    score -= Math.min(20, 8 + unassignedPending * 4);
    findings.push({
      id: "cour_unassigned",
      severity: "warning",
      title: `${unassignedPending} gözləyən sifarişə kuryer təyin edilməyib`,
      detail: "Kuryersiz sifarişlər çatdırılma gecikməsinə səbəb olur.",
      recommendation: "Satışlar bölməsində həmin sifarişlərə aktiv kuryer təyin edin.",
      route: "/sales",
    });
  }

  if (lowDepotCouriers.length > 0) {
    score -= 18;
    findings.push({
      id: "cour_low_depot",
      severity: "warning",
      title: `Depolu kuryer stoku azalıb (${lowDepotCouriers.map((c) => `${c.name}: ${c.stock_quantity || 0}`).join(", ")})`,
      detail: "10 ədəddən az qalıq sürətli çatdırılmanı dayandıra bilər.",
      recommendation: "Çatdırılma bölməsindən kuryer deposuna yeni məhsul köçürün.",
      route: "/delivery",
    });
  }

  if (highCashBalanceCouriers.length > 0) {
    score -= 10;
    findings.push({
      id: "cour_cash_balance",
      severity: "info",
      title: `${highCashBalanceCouriers.length} kuryerdə hesablaşma gözləyən kassa balansı var`,
      detail: highCashBalanceCouriers.map((c) => `${c.name}: ${fmtMoney(c.stockBalance, currency)}`).join(", "),
      recommendation: "Kuryerlərlə kassa hesablaşmasını aparıb balansı sıfırlayın.",
      route: "/delivery",
    });
  }

  if (highCancelCouriers.length > 0) {
    score -= 15;
    findings.push({
      id: "cour_high_cancel",
      severity: "warning",
      title: `Yüksək ləğv göstəricisi olan kuryer: ${highCancelCouriers.map((c) => c.name).join(", ")}`,
      detail: "Bu kuryerlərə verilən sifarişlərin 25%-dən çoxu ləğv olunub.",
      recommendation: "Kuryer Analitikası bölməsində gecikmə və ünsiyyət səbəblərini yoxlayın.",
      route: "/courier-analytics",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "cour_ok",
      severity: "ok",
      title: "Çatdırılma və kuryer əməliyyatları stabil işləyir",
      detail: `${activeCouriers.length} aktiv kuryer fəaliyyətdədir, orta çatdırılma xərci ${fmtMoney(avgDeliveryCost, currency)}.`,
    });
  }

  const breakdownRows: AgentBreakdownRow[] = couriers.slice(0, 6).map((c) => {
    const st = courierStats.get(c.id);
    const depotText = c.isDepotBased || c.name.toLowerCase().includes("columba") ? ` • Depo: ${c.stock_quantity || 0}` : "";
    return {
      label: c.name,
      secondary: `${st?.delivered || 0} çatdırılıb • ${st?.pending || 0} gözləyir${depotText}`,
      value: fmtMoney(c.stockBalance || 0, currency),
      badge: c.status === "active" ? "Aktiv" : "Deaktiv",
      tone: c.status === "active" ? "positive" : "default",
    };
  });

  const finalScore = clampScore(score);
  return {
    id: "couriers",
    name: "Kuryer & Logistika Agenti",
    shortName: "Kuryerlər",
    role: "Kuryer performansı, depo qalığı, kassa balansı və çatdırılma xərclərinə nəzarət",
    route: "/delivery",
    score: finalScore,
    status: scoreToStatus(finalScore),
    summary: `${activeCouriers.length} aktiv kuryer. ${getPeriodLabel(period)} ərzində çatdırılma xərci ${fmtMoney(totalDeliveryCost, currency)} (orta ${fmtMoney(avgDeliveryCost, currency)}/sifariş).`,
    metrics: [
      { label: "Aktiv Kuryer", value: `${activeCouriers.length} / ${couriers.length}`, subtext: "Səfərbər heyət" },
      { label: "Çatdırılma Xərci", value: fmtMoney(totalDeliveryCost, currency), subtext: `Orta: ${fmtMoney(avgDeliveryCost, currency)}` },
      {
        label: "Kuryersiz Gözləyən",
        value: `${unassignedPending}`,
        subtext: unassignedPending > 0 ? "Təyinat gözləyir" : "Hamısı təyin edilib",
        tone: unassignedPending > 0 ? "warning" : "positive",
      },
      {
        label: "Kuryer Kassa Cəmi",
        value: fmtMoney(couriers.reduce((a, c) => a + (Number(c.stockBalance) || 0), 0), currency),
        subtext: "Hesablaşma balansı",
      },
    ],
    findings,
    breakdownTitle: "Kuryerlər üzrə Status və Balans",
    breakdownRows,
    generatedAt: new Date().toISOString(),
    periodLabel: getPeriodLabel(period),
  };
}

/**
 * 6. BAŞ İCRAÇI HESABAT AGENTİ (Executive Master Auditor)
 */
export function runAllMonitoringAgents(input: AgentEngineInput): {
  executive: AgentReport;
  agents: AgentReport[];
  allReports: AgentReport[];
} {
  const salesRep = runSalesAgent(input);
  const expenseRep = runExpenseAgent(input);
  const customerRep = runCustomerAgent(input);
  const inventoryRep = runInventoryAgent(input);
  const courierRep = runCourierAgent(input);

  const subAgents = [salesRep, expenseRep, customerRep, inventoryRep, courierRep];
  const avgScore = clampScore(subAgents.reduce((acc, r) => acc + r.score, 0) / subAgents.length);

  const allCritical = subAgents.flatMap((a) =>
    a.findings
      .filter((f) => f.severity === "critical")
      .map((f) => ({ ...f, title: `[${a.shortName}] ${f.title}` }))
  );
  const allWarnings = subAgents.flatMap((a) =>
    a.findings
      .filter((f) => f.severity === "warning")
      .map((f) => ({ ...f, title: `[${a.shortName}] ${f.title}` }))
  );

  const topFindings: AgentFinding[] = [...allCritical, ...allWarnings].slice(0, 8);
  if (topFindings.length === 0) {
    topFindings.push({
      id: "exec_all_healthy",
      severity: "ok",
      title: "Bütün bölmələr üzrə biznes göstəriciləri sağlamdır",
      detail: "Satış, xərc, müştəri, anbar və kuryer agentləri kritik problem aşkarlamadı.",
    });
  }

  const executive: AgentReport = {
    id: "executive",
    name: "Baş İcraçı Nəzarət Agenti",
    shortName: "Ümumi Hesabat",
    role: "Bütün 5 agentin məlumatlarını birləşdirən rəhbərlik auditi və sağlamlıq indeksi",
    route: "/dashboard",
    score: avgScore,
    status: scoreToStatus(avgScore),
    summary: `Biznesin ümumi sağlamlıq balı ${avgScore}/100. Aşkarlanan: ${allCritical.length} kritik, ${allWarnings.length} xəbərdarlıq. Bütün 5 nəzarət agenti canlı məlumatlar üzərində işləyir.`,
    metrics: [
      {
        label: "Ümumi Sağlamlıq",
        value: `${avgScore} / 100`,
        subtext: avgScore >= 80 ? "Əla vəziyyət" : avgScore >= 55 ? "Diqqət lazımdır" : "Təcili müdaxilə",
        tone: avgScore >= 80 ? "positive" : avgScore >= 55 ? "warning" : "danger",
      },
      {
        label: "Kritik Xəbərdarlıq",
        value: `${allCritical.length}`,
        subtext: allCritical.length > 0 ? "Təcili həll tələb edir" : "Kritik risk yoxdur",
        tone: allCritical.length > 0 ? "danger" : "positive",
      },
      {
        label: "Diqqət Məqamları",
        value: `${allWarnings.length}`,
        subtext: "Yaxşılaşdırma fürsətləri",
        tone: allWarnings.length > 0 ? "warning" : "positive",
      },
      {
        label: "Aktiv Agentlər",
        value: "5 / 5",
        subtext: getPeriodLabel(input.period),
        tone: "positive",
      },
    ],
    findings: topFindings,
    breakdownTitle: "Agentlər üzrə Sağlamlıq Skorları",
    breakdownRows: subAgents.map((a) => ({
      label: a.name,
      secondary: a.summary.slice(0, 78) + (a.summary.length > 78 ? "…" : ""),
      value: `${a.score}/100`,
      badge: a.status === "healthy" ? "Sağlam" : a.status === "attention" ? "Diqqət" : "Kritik",
      tone: a.status === "healthy" ? "positive" : a.status === "attention" ? "warning" : "danger",
    })),
    generatedAt: new Date().toISOString(),
    periodLabel: getPeriodLabel(input.period),
  };

  return {
    executive,
    agents: subAgents,
    allReports: [executive, ...subAgents],
  };
}

/**
 * Formats an AgentReport into clean Telegram HTML ready for dispatch.
 */
export function buildAgentTelegramHtml(report: AgentReport, businessName = "Ayvelin"): string {
  const statusBadge =
    report.status === "healthy" ? "🟢 Sağlam" : report.status === "attention" ? "🟡 Diqqət" : "🔴 Kritik";

  const metricsLines = report.metrics
    .map((m) => `• <b>${escapeHtml(m.label)}:</b> ${escapeHtml(m.value)}${m.subtext ? ` <i>(${escapeHtml(m.subtext)})</i>` : ""}`)
    .join("\n");

  const findingsLines = report.findings
    .map((f) => {
      const icon = f.severity === "critical" ? "🚨" : f.severity === "warning" ? "⚠️" : f.severity === "ok" ? "✅" : "ℹ️";
      return `${icon} <b>${escapeHtml(f.title)}</b>\n   ${escapeHtml(f.detail)}${f.recommendation ? `\n   💡 <i>${escapeHtml(f.recommendation)}</i>` : ""}`;
    })
    .join("\n\n");

  const breakdownBlock =
    report.breakdownRows && report.breakdownRows.length > 0
      ? `\n\n<b><u>${escapeHtml(report.breakdownTitle || "Təfərrüat")}</u></b>\n` +
        report.breakdownRows
          .map((r, i) => `${i + 1}. <b>${escapeHtml(r.label)}</b> — ${escapeHtml(r.value)}${r.badge ? ` [${escapeHtml(r.badge)}]` : ""}`)
          .join("\n")
      : "";

  return `🤖 <b>${escapeHtml(businessName)} — ${escapeHtml(report.name)}</b>
📅 Dövr: <b>${escapeHtml(report.periodLabel)}</b> | Skor: <b>${report.score}/100</b> (${statusBadge})

${escapeHtml(report.summary)}

<b><u>Əsas Göstəricilər</u></b>
${metricsLines}

<b><u>Aşkarlanan Məqamlar & Tövsiyələr</u></b>
${findingsLines}${breakdownBlock}

🕒 <i>${escapeHtml(new Date(report.generatedAt).toLocaleString("az-AZ"))}</i>`;
}

/**
 * Formats an AgentReport into clean plain text for Clipboard / WhatsApp sharing.
 */
export function buildAgentPlainText(report: AgentReport, businessName = "Ayvelin"): string {
  const statusBadge =
    report.status === "healthy" ? "Sağlam" : report.status === "attention" ? "Diqqət" : "Kritik";

  const metricsLines = report.metrics
    .map((m) => `• ${m.label}: ${m.value}${m.subtext ? ` (${m.subtext})` : ""}`)
    .join("\n");

  const findingsLines = report.findings
    .map((f) => {
      const icon = f.severity === "critical" ? "🚨" : f.severity === "warning" ? "⚠️" : f.severity === "ok" ? "✅" : "ℹ️";
      return `${icon} ${f.title}\n   ${f.detail}${f.recommendation ? `\n   Tövsiyə: ${f.recommendation}` : ""}`;
    })
    .join("\n\n");

  return `${businessName} — ${report.name}
Dövr: ${report.periodLabel} | Sağlamlıq: ${report.score}/100 (${statusBadge})

${report.summary}

Əsas Göstəricilər:
${metricsLines}

Nəzarət Nəticələri:
${findingsLines}`;
}

/**
 * Builds a clean printable/shareable standalone HTML report document.
 */
export function buildAgentPrintableHtml(report: AgentReport, businessName = "Ayvelin"): string {
  const metricsHtml = report.metrics
    .map(
      (m) => `
      <div class="kpi">
        <div class="kpi-label">${escapeHtml(m.label)}</div>
        <div class="kpi-val">${escapeHtml(m.value)}</div>
        ${m.subtext ? `<div class="kpi-sub">${escapeHtml(m.subtext)}</div>` : ""}
      </div>`
    )
    .join("");

  const findingsHtml = report.findings
    .map(
      (f) => `
      <div class="finding ${f.severity}">
        <div class="finding-title">${escapeHtml(f.title)}</div>
        <div class="finding-detail">${escapeHtml(f.detail)}</div>
        ${f.recommendation ? `<div class="finding-rec">Tövsiyə: ${escapeHtml(f.recommendation)}</div>` : ""}
      </div>`
    )
    .join("");

  const rowsHtml = (report.breakdownRows || [])
    .map(
      (r) => `
      <tr>
        <td><b>${escapeHtml(r.label)}</b>${r.secondary ? `<div class="sub">${escapeHtml(r.secondary)}</div>` : ""}</td>
        <td style="text-align:right;font-weight:700">${escapeHtml(r.value)}</td>
        <td style="text-align:right">${escapeHtml(r.badge || "")}</td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="az">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(report.name)} — ${escapeHtml(businessName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; max-width: 780px; margin: 24px auto; padding: 16px; background: #fff; }
    .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0e0e0e; padding-bottom: 14px; margin-bottom: 18px; }
    .score { background: #0e0e0e; color: #d4f72c; padding: 8px 16px; border-radius: 999px; font-weight: 800; font-size: 16px; }
    .summary { background: #f3f5f6; padding: 12px 16px; border-radius: 12px; font-size: 14px; line-height: 1.5; margin-bottom: 18px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 20px; }
    .kpi { border: 1px solid #e5e7eb; border-radius: 12px; padding: 12px; }
    .kpi-label { font-size: 11px; color: #6b7280; text-transform: uppercase; font-weight: 700; }
    .kpi-val { font-size: 18px; font-weight: 800; margin-top: 4px; }
    .kpi-sub { font-size: 11px; color: #6b7280; margin-top: 2px; }
    h3 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.04em; margin: 18px 0 10px; }
    .finding { border-left: 4px solid #94a3b8; background: #f8fafc; padding: 10px 14px; border-radius: 8px; margin-bottom: 8px; }
    .finding.critical { border-left-color: #ef4444; background: #fef2f2; }
    .finding.warning { border-left-color: #f59e0b; background: #fffbeb; }
    .finding.ok { border-left-color: #10b981; background: #ecfdf5; }
    .finding-title { font-weight: 700; font-size: 13px; }
    .finding-detail { font-size: 12px; color: #374151; margin-top: 3px; }
    .finding-rec { font-size: 11px; color: #1f2937; margin-top: 4px; font-style: italic; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    td { border-bottom: 1px solid #e5e7eb; padding: 8px 4px; }
    .sub { font-size: 11px; color: #6b7280; }
    .footer { margin-top: 24px; text-align: center; font-size: 11px; color: #6b7280; }
  </style>
</head>
<body>
  <div class="top">
    <div>
      <div style="font-size:20px;font-weight:800;">${escapeHtml(businessName)} — ${escapeHtml(report.name)}</div>
      <div style="font-size:12px;color:#6b7280;">Dövr: ${escapeHtml(report.periodLabel)} • Tarix: ${escapeHtml(new Date(report.generatedAt).toLocaleString("az-AZ"))}</div>
    </div>
    <div class="score">${report.score} / 100</div>
  </div>
  <div class="summary">${escapeHtml(report.summary)}</div>
  <div class="grid">${metricsHtml}</div>
  <h3>Aşkarlanan Məqamlar və Tövsiyələr</h3>
  ${findingsHtml}
  ${rowsHtml ? `<h3>${escapeHtml(report.breakdownTitle || "Təfərrüat")}</h3><table><tbody>${rowsHtml}</tbody></table>` : ""}
  <div class="footer">${escapeHtml(businessName)} Avtomatik Nəzarət Agentləri Hesabatı</div>
</body>
</html>`;
}
