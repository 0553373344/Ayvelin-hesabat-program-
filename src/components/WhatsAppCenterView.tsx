import React, { useState, useMemo } from "react";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import {
  MessageCircle,
  Users,
  User,
  Send,
  Search,
  Check,
  CheckCircle2,
  SkipForward,
  RotateCcw,
  Download,
  Cloud,
  Sparkles,
  ShieldAlert,
  Eye,
  EyeOff,
  RefreshCw,
} from "lucide-react";
import { useData } from "../context/DataContext";
import { Customer } from "../types";
import { toWhatsAppPhone } from "../utils/whatsappHelper";
import { exportTextFile } from "../utils/nativeExport";

type AudienceSegment = "all" | "vip" | "sleeping" | "pending" | "custom";

interface MessageTemplate {
  id: string;
  label: string;
  text: string;
}

const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: "promo",
    label: "🎁 Xüsusi Endirim Kampaniyası",
    text: "Salam {ad}! 🌟\n{biznes}-dən sizin üçün xüsusi endirim təklifimiz var! Bu həftə sonuna qədər sifarişlərə xüsusi güzəşt tətbiq olunur.\nƏtraflı məlumat üçün cavab yazmağınız kifayətdir 😊",
  },
  {
    id: "sleeping_vip",
    label: "💎 Yatmış Müştəri Geri Qazanma",
    text: "Salam {ad}! Sizi {biznes}-də yenidən görmək istərdik 💐\nDaimi müştərimiz olduğunuz üçün növbəti sifarişinizdə sizə özəl bonus hazırlamışıq. Sifariş üçün buradan yaza bilərsiniz!",
  },
  {
    id: "pending_status",
    label: "🚚 Gözləyən Sifariş Bildirişi",
    text: "Salam {ad}! {biznes} sifarişiniz hazırlanır və tezliklə kuryerimiz sizinlə əlaqə saxlayacaq. Hər hansı sualınız varsa bizə yazın 🚚✨",
  },
  {
    id: "holiday",
    label: "🎉 Bayram / Təbrik Mesajı",
    text: "Salam {ad}! {biznes} komandası olaraq sizi təbrik edir, cansağlığı və bol uğurlar arzulayırıq! 🎊",
  },
  {
    id: "feedback",
    label: "⭐ Məmnuniyyət Sorğusu",
    text: "Salam {ad}! {biznes}-dən aldığınız məhsuldan razı qaldınızmı? Fikirləriniz bizim üçün çox dəyərlidir ⭐",
  },
];

const WA_API_STORAGE_KEY = "ayvelin_wa_cloud_api_v1";

interface WaCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  templateName: string;
  languageCode: string;
}

function loadWaCloudConfig(): WaCloudConfig {
  try {
    const raw = localStorage.getItem(WA_API_STORAGE_KEY);
    if (raw) {
      return {
        phoneNumberId: "",
        accessToken: "",
        templateName: "hello_world",
        languageCode: "az",
        ...JSON.parse(raw),
      };
    }
  } catch {
    // ignore
  }
  return {
    phoneNumberId: "",
    accessToken: "",
    templateName: "hello_world",
    languageCode: "az",
  };
}

export default function WhatsAppCenterView() {
  const { customers, sales, settings, addToast } = useData();
  const businessName = settings.businessName || "Ayvelin";

  const [activeTab, setActiveTab] = useState<"individual" | "bulk" | "cloud_api">("bulk");

  // --- INDIVIDUAL MODE ---
  const [singleSearch, setSingleSearch] = useState("");
  const [selectedSingleCustomerId, setSelectedSingleCustomerId] = useState<string>("");
  const [customPhone, setCustomPhone] = useState("");
  const [singleMessage, setSingleMessage] = useState(DEFAULT_TEMPLATES[0].text);

  // --- BULK QUEUE MODE ---
  const [segment, setSegment] = useState<AudienceSegment>("vip");
  const [bulkSearch, setBulkSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMessage, setBulkMessage] = useState(DEFAULT_TEMPLATES[0].text);
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());

  // --- META CLOUD API MODE ---
  const [waConfig, setWaConfig] = useState<WaCloudConfig>(() => loadWaCloudConfig());
  const [showWaToken, setShowWaToken] = useState(false);
  const [cloudSending, setCloudSending] = useState(false);
  const [cloudProgress, setCloudProgress] = useState<{ sent: number; failed: number; total: number } | null>(null);
  const [cloudLogs, setCloudLogs] = useState<{ name: string; phone: string; ok: boolean; detail: string }[]>([]);

  const validCustomers = useMemo(
    () => customers.filter((c) => !c.isBlacklisted && Boolean(toWhatsAppPhone(c.phone))),
    [customers]
  );

  // Pending customer IDs & last order timestamp map
  const { pendingCustIds, lastOrderMap } = useMemo(() => {
    const pIds = new Set<string>();
    const lastMap = new Map<string, number>();
    for (const s of sales) {
      if (s.status === "gözləyir" && s.customerId) pIds.add(s.customerId);
      if (s.status !== "ləğv edilib" && s.customerId) {
        const t = new Date(s.createdAt).getTime();
        if (!isNaN(t) && t > (lastMap.get(s.customerId) || 0)) {
          lastMap.set(s.customerId, t);
        }
      }
    }
    return { pendingCustIds: pIds, lastOrderMap: lastMap };
  }, [sales]);

  const segmentCustomers = useMemo<Customer[]>(() => {
    const now = Date.now();
    const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
    const vipThresh = settings.vipThreshold || 5;

    let list = validCustomers;
    if (segment === "vip") {
      list = validCustomers.filter((c) => c.isVIP || (c.orderCount || 0) >= vipThresh);
    } else if (segment === "sleeping") {
      list = validCustomers.filter((c) => {
        const lastMs = lastOrderMap.get(c.id) || (c.lastOrderDate ? new Date(c.lastOrderDate).getTime() : 0);
        return (c.orderCount || 0) >= 1 && lastMs > 0 && now - lastMs > THIRTY_DAYS;
      });
    } else if (segment === "pending") {
      list = validCustomers.filter((c) => pendingCustIds.has(c.id));
    } else if (segment === "custom") {
      list = validCustomers;
    }

    const q = bulkSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          (c.name || "").toLowerCase().includes(q) ||
          (c.phone || "").toLowerCase().includes(q) ||
          (c.city || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [validCustomers, segment, bulkSearch, settings.vipThreshold, lastOrderMap, pendingCustIds]);

  // Active target list for bulk queue (if custom mode or user checked specific people, use selectedIds; otherwise all in segment)
  const bulkTargets = useMemo(() => {
    if (segment === "custom") {
      return segmentCustomers.filter((c) => selectedIds.has(c.id));
    }
    if (selectedIds.size > 0) {
      const filtered = segmentCustomers.filter((c) => selectedIds.has(c.id));
      if (filtered.length > 0) return filtered;
    }
    return segmentCustomers;
  }, [segment, segmentCustomers, selectedIds]);

  const remainingQueue = useMemo(
    () => bulkTargets.filter((c) => !sentIds.has(c.id) && !skippedIds.has(c.id)),
    [bulkTargets, sentIds, skippedIds]
  );

  const nextCustomer = remainingQueue[0] || null;

  const formatPersonalMessage = (template: string, customer?: Customer): string => {
    const firstName = (customer?.name || "hörmətli müştəri").trim();
    return template
      .replace(/\{ad\}/gi, firstName)
      .replace(/\{biznes\}/gi, businessName)
      .replace(/\{telefon\}/gi, customer?.phone || "")
      .replace(/\{şəhər\}/gi, customer?.city || "");
  };

  // --- Individual handlers ---
  const filteredSingleCustomers = useMemo(() => {
    const q = singleSearch.trim().toLowerCase();
    if (!q) return validCustomers.slice(0, 40);
    return validCustomers
      .filter(
        (c) =>
          (c.name || "").toLowerCase().includes(q) ||
          (c.phone || "").toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [validCustomers, singleSearch]);

  const selectedSingleCustomer = validCustomers.find((c) => c.id === selectedSingleCustomerId);

  const handleSendIndividual = () => {
    const targetPhoneRaw = selectedSingleCustomer ? selectedSingleCustomer.phone : customPhone;
    const phone = toWhatsAppPhone(targetPhoneRaw);
    if (!phone) {
      addToast({
        type: "warning",
        title: "Telefon Nömrəsi",
        content: "Zəhmət olmasa müştəri seçin və ya düzgün mobil nömrə daxil edin (məs: 050 123 45 67).",
      });
      return;
    }
    const text = formatPersonalMessage(singleMessage, selectedSingleCustomer);
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  // --- Bulk Smart Queue handlers ---
  const handleSendNextInQueue = () => {
    if (!nextCustomer) return;
    const phone = toWhatsAppPhone(nextCustomer.phone);
    if (!phone) {
      setSkippedIds((prev) => new Set(prev).add(nextCustomer.id));
      return;
    }
    const text = formatPersonalMessage(bulkMessage, nextCustomer);
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    setSentIds((prev) => new Set(prev).add(nextCustomer.id));
  };

  const handleSkipNextInQueue = () => {
    if (!nextCustomer) return;
    setSkippedIds((prev) => new Set(prev).add(nextCustomer.id));
  };

  const handleResetQueue = () => {
    setSentIds(new Set());
    setSkippedIds(new Set());
  };

  const handleToggleSelectCustomer = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportBroadcastCsv = async () => {
    if (bulkTargets.length === 0) return;
    const header = "Ad Soyad,WhatsApp Nomre,VIP,Sifaris Sayi\n";
    const rows = bulkTargets
      .map((c) => `"${(c.name || "").replace(/"/g, '""')}",+${toWhatsAppPhone(c.phone)},${c.isVIP ? "Bəli" : "Xeyr"},${c.orderCount || 0}`)
      .join("\n");
    try {
      await exportTextFile("\uFEFF" + header + rows, `Ayvelin_WhatsApp_Siyahi_${segment}.csv`, "text/csv;charset=utf-8");
      addToast({
        type: "success",
        title: "Siyahı Eksport Edildi",
        content: `${bulkTargets.length} nömrə CSV faylı kimi hazırlandı.`,
      });
    } catch {
      addToast({
        type: "error",
        title: "Eksport Xətası",
        content: "Fayl yaradıla bilmədi.",
      });
    }
  };

  // --- Meta WhatsApp Cloud API handlers ---
  const handleSaveCloudConfig = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      localStorage.setItem(WA_API_STORAGE_KEY, JSON.stringify(waConfig));
      addToast({
        type: "success",
        title: "Cloud API Yadda Saxlanıldı",
        content: "Meta WhatsApp Cloud API parametrləri cihazda yadda saxlanıldı.",
      });
    } catch {
      // ignore
    }
  };

  const sendCloudApiMessage = async (toPhone: string): Promise<{ ok: boolean; detail: string }> => {
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(waConfig.phoneNumberId.trim())}/messages`;
    const body = {
      messaging_product: "whatsapp",
      to: toPhone,
      type: "template",
      template: {
        name: waConfig.templateName.trim(),
        language: { code: waConfig.languageCode.trim() || "az" },
      },
    };
    const headers = {
      Authorization: `Bearer ${waConfig.accessToken.trim()}`,
      "Content-Type": "application/json",
    };

    try {
      if (Capacitor.isNativePlatform()) {
        const res = await CapacitorHttp.request({
          url,
          method: "POST",
          headers,
          data: body,
          connectTimeout: 12000,
          readTimeout: 15000,
        });
        const parsed = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
        if (res.status >= 200 && res.status < 300 && parsed?.messages?.[0]?.id) {
          return { ok: true, detail: `ID: ${parsed.messages[0].id}` };
        }
        return { ok: false, detail: parsed?.error?.message || `HTTP ${res.status}` };
      }

      const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
      const data = await res.json();
      if (res.ok && data?.messages?.[0]?.id) {
        return { ok: true, detail: `ID: ${data.messages[0].id}` };
      }
      return { ok: false, detail: data?.error?.message || `HTTP ${res.status}` };
    } catch (err: any) {
      return { ok: false, detail: err?.message || String(err) };
    }
  };

  const handleRunCloudBulkCampaign = async () => {
    if (!waConfig.phoneNumberId.trim() || !waConfig.accessToken.trim() || !waConfig.templateName.trim()) {
      addToast({
        type: "warning",
        title: "API Məlumatları Eksikdir",
        content: "Phone Number ID, Access Token və təsdiqlənmiş Template adını daxil edin.",
      });
      return;
    }
    if (bulkTargets.length === 0) {
      addToast({
        type: "warning",
        title: "Hədəf Siyahısı Boşdur",
        content: "Toplu göndəriş üçün əvvəlcə müştəri seqmenti seçin.",
      });
      return;
    }

    const okConfirm = window.confirm(
      `Meta WhatsApp Cloud API vasitəsilə ${bulkTargets.length} müştəriyə "${waConfig.templateName}" şablonu avtomatik göndərilsin?`
    );
    if (!okConfirm) return;

    setCloudSending(true);
    setCloudLogs([]);
    let sent = 0;
    let failed = 0;
    setCloudProgress({ sent: 0, failed: 0, total: bulkTargets.length });

    for (const c of bulkTargets) {
      const phone = toWhatsAppPhone(c.phone);
      const res = await sendCloudApiMessage(phone);
      if (res.ok) sent++;
      else failed++;
      setCloudProgress({ sent, failed, total: bulkTargets.length });
      setCloudLogs((prev) => [{ name: c.name, phone: `+${phone}`, ok: res.ok, detail: res.detail }, ...prev].slice(0, 50));
      // Gentle rate pacing (350ms between messages)
      await new Promise((r) => setTimeout(r, 350));
    }

    setCloudSending(false);
    addToast({
      type: failed === 0 ? "success" : "warning",
      title: "Toplu Göndəriş Tamamlandı",
      content: `Uğurlu: ${sent}, Xətalı: ${failed} (Cəmi: ${bulkTargets.length})`,
    });
  };

  const progressPct =
    bulkTargets.length > 0
      ? Math.round(((sentIds.size + skippedIds.size) / bulkTargets.length) * 100)
      : 0;

  return (
    <div className="space-y-5 pb-6">
      {/* Header Banner */}
      <div className="card-ink p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 text-lime text-[11px] font-bold">
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Fərdi & Toplu WhatsApp Mesaj Mərkəzi</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white">
            WhatsApp Müştəri Əlaqə & Kampaniya Paneli
          </h1>
          <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
            Müştərilərə fərdi mesajlar göndərin, seqmentlərə (VIP, yatmış, gözləyən) görə bloklanma riski olmadan ağıllı növbəli toplu kampaniya aparın və ya rəsmi Meta WhatsApp Cloud API ilə tam avtomatik göndəriş edin.
          </p>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[11px] text-slate-400">WhatsApp-a uyğun aktiv baza</div>
          <div className="text-2xl font-extrabold font-mono text-lime">{validCustomers.length} müştəri</div>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("bulk")}
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === "bulk"
              ? "bg-ink dark:bg-lime text-white dark:text-ink shadow-sm"
              : "bg-white dark:bg-[#17191b] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#2a2d31]"
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Toplu Mesaj (Ağıllı Növbə)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("individual")}
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === "individual"
              ? "bg-ink dark:bg-lime text-white dark:text-ink shadow-sm"
              : "bg-white dark:bg-[#17191b] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#2a2d31]"
          }`}
        >
          <User className="w-4 h-4" />
          <span>Fərdi Mesaj Göndər</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("cloud_api")}
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === "cloud_api"
              ? "bg-ink dark:bg-lime text-white dark:text-ink shadow-sm"
              : "bg-white dark:bg-[#17191b] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#2a2d31]"
          }`}
        >
          <Cloud className="w-4 h-4" />
          <span>Meta Cloud API (Avtomatik)</span>
        </button>
      </div>

      {/* TAB 1: BULK SMART QUEUE */}
      {activeTab === "bulk" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Audience & Message Composer */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Hədəf Auditoriya Seçimi
                </h3>
                <button
                  type="button"
                  onClick={handleExportBroadcastCsv}
                  disabled={bulkTargets.length === 0}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#25282c] text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV Eksport ({bulkTargets.length})</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { id: "vip" as const, label: "💎 VIP Müştərilər" },
                  { id: "sleeping" as const, label: "😴 Yatmış (30+ gün)" },
                  { id: "pending" as const, label: "⏳ Gözləyən Sifarişlilər" },
                  { id: "all" as const, label: "👥 Bütün Aktiv Baza" },
                  { id: "custom" as const, label: "☑️ Əllə Seçim" },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSegment(s.id);
                      handleResetQueue();
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                      segment === s.id
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-slate-50 dark:bg-[#1f2225] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#2a2d31]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {/* Search & Selectable Customer List */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={bulkSearch}
                  onChange={(e) => setBulkSearch(e.target.value)}
                  placeholder="Siyahıda ad, telefon və ya şəhər axtar..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl"
                />
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-[#2a2d31] border border-slate-100 dark:border-[#2a2d31] rounded-2xl">
                {segmentCustomers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Bu seqmentdə uyğun telefon nömrəli müştəri tapılmadı.
                  </div>
                ) : (
                  segmentCustomers.slice(0, 100).map((c) => {
                    const isChecked = segment === "custom" ? selectedIds.has(c.id) : selectedIds.size === 0 || selectedIds.has(c.id);
                    const isDone = sentIds.has(c.id);
                    return (
                      <label
                        key={c.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-[#1f2225]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              if (segment !== "custom" && selectedIds.size === 0) {
                                const allSet = new Set(segmentCustomers.map((x) => x.id));
                                allSet.delete(c.id);
                                setSelectedIds(allSet);
                              } else {
                                handleToggleSelectCustomer(c.id);
                              }
                            }}
                            className="w-4 h-4 accent-emerald-600 rounded shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                              {c.name} {c.isVIP && <span className="text-amber-500">★</span>}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              +{toWhatsAppPhone(c.phone)} • {c.orderCount || 0} sifariş
                            </div>
                          </div>
                        </div>
                        {isDone && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 shrink-0">
                            ✓ Göndərildi
                          </span>
                        )}
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Message Composer */}
            <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Mesaj Şablonu & Fərdiləşdirmə
                </h3>
                <span className="text-[10px] font-mono text-slate-400">
                  Dəyişənlər: {"{ad}"}, {"{biznes}"}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setBulkMessage(tpl.text)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#25282c] hover:bg-slate-200 dark:hover:bg-[#2f3338] text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                value={bulkMessage}
                onChange={(e) => setBulkMessage(e.target.value)}
                placeholder="Toplu mesaj mətnini yazın... Müştəri adını avtomatik yazmaq üçün {ad} istifadə edin."
                className="w-full p-3 text-xs rounded-2xl leading-relaxed"
              />
            </div>
          </div>

          {/* Right: Live Sending Queue Runner */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 space-y-4 sticky top-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-500" />
                  <span>3. Növbəli Göndəriş Pultu</span>
                </h3>
                <button
                  type="button"
                  onClick={handleResetQueue}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Sıfırla</span>
                </button>
              </div>

              {/* Progress */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-600 dark:text-slate-300">
                    Göndərildi: <b className="text-emerald-600">{sentIds.size}</b> / {bulkTargets.length}
                  </span>
                  <span className="font-mono text-slate-500">{progressPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-[#25282c] overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {nextCustomer ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/40 space-y-1">
                    <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                      Növbəti Müştəri ({remainingQueue.length} qalıb)
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                      {nextCustomer.name}
                    </div>
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
                      +{toWhatsAppPhone(nextCustomer.phone)}
                    </div>
                  </div>

                  {/* Live Preview */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-200/60 dark:border-[#2a2d31] text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {formatPersonalMessage(bulkMessage, nextCustomer)}
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSendNextInQueue}
                      className="flex-1 py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-transform"
                    >
                      <Send className="w-4 h-4" />
                      <span>WhatsApp-da Aç & Növbətiyə Keç</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSkipNextInQueue}
                      title="Bu müştərini ötür"
                      className="px-3.5 py-3 rounded-2xl bg-slate-100 dark:bg-[#25282c] text-slate-600 dark:text-slate-300 font-bold text-xs flex items-center gap-1"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center space-y-2 bg-slate-50 dark:bg-[#1f2225] rounded-2xl">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {bulkTargets.length === 0 ? "Hədəf siyahısı boşdur" : "Bütün növbə tamamlandı!"}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {bulkTargets.length === 0
                      ? "Soldan seqment və ya müştəri seçin."
                      : `${sentIds.size} müştəriyə WhatsApp açıldı, ${skippedIds.size} ötürüldü.`}
                  </p>
                </div>
              )}

              <div className="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <b>Bloklanmamaq üçün:</b> Növbəli göndəriş rəsmi WhatsApp tətbiqinizdən təbii şəkildə göndərdiyi üçün nömrənizin bloklanma riskini minimuma endirir.
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INDIVIDUAL MESSAGE */}
      {activeTab === "individual" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Müştəri Seçin və ya Nömrə Yazın</h3>
            <input
              type="tel"
              value={customPhone}
              onChange={(e) => {
                setCustomPhone(e.target.value);
                setSelectedSingleCustomerId("");
              }}
              placeholder="İstənilən nömrə: məs. 050 123 45 67"
              className="w-full px-3.5 py-2.5 text-xs rounded-xl font-mono"
            />
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={singleSearch}
                onChange={(e) => setSingleSearch(e.target.value)}
                placeholder="Bazada müştəri axtar..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl"
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-[#2a2d31] border border-slate-100 dark:border-[#2a2d31] rounded-2xl">
              {filteredSingleCustomers.map((c) => {
                const active = selectedSingleCustomerId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedSingleCustomerId(c.id);
                      setCustomPhone(c.phone || "");
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between transition-colors ${
                      active
                        ? "bg-emerald-50 dark:bg-emerald-950/40"
                        : "hover:bg-slate-50 dark:hover:bg-[#1f2225]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {c.name} {c.isVIP && <span className="text-amber-500">★</span>}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">{c.phone}</div>
                    </div>
                    {active && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Fərdi Mesaj Hazırla</h3>
            <div className="flex flex-wrap gap-1.5">
              {DEFAULT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setSingleMessage(tpl.text)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#25282c] text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
            <textarea
              rows={5}
              value={singleMessage}
              onChange={(e) => setSingleMessage(e.target.value)}
              className="w-full p-3.5 text-xs rounded-2xl leading-relaxed"
            />
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-100 dark:border-[#2a2d31] space-y-1">
              <div className="text-[10px] font-bold uppercase text-slate-400">Canlı Önizləmə</div>
              <div className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                {formatPersonalMessage(singleMessage, selectedSingleCustomer)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSendIndividual}
              className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-transform"
            >
              <MessageCircle className="w-4 h-4" />
              <span>WhatsApp-da Fərdi Mesaj Göndər</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: META WHATSAPP CLOUD API */}
      {activeTab === "cloud_api" && (
        <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Cloud className="w-5 h-5 text-emerald-500" />
              <span>Rəsmi Meta WhatsApp Business Cloud API (Tam Avtomatik Toplu Göndəriş)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Bir düymə ilə yüzlərlə müştəriyə tək-tək klik etmədən rəsmi və bloklanmasız toplu mesaj göndərmək üçün Meta for Developers hesabınızdan (developers.facebook.com) WhatsApp Cloud API məlumatlarını daxil edin.
            </p>
          </div>

          <form onSubmit={handleSaveCloudConfig} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-slate-500">Phone Number ID</label>
              <input
                type="text"
                value={waConfig.phoneNumberId}
                onChange={(e) => setWaConfig({ ...waConfig, phoneNumberId: e.target.value })}
                placeholder="Məs: 109876543210987"
                className="w-full px-3.5 py-2.5 rounded-xl font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-slate-500">Permanent Access Token</label>
              <div className="relative flex items-center">
                <input
                  type={showWaToken ? "text" : "password"}
                  value={waConfig.accessToken}
                  onChange={(e) => setWaConfig({ ...waConfig, accessToken: e.target.value })}
                  placeholder="EAA..."
                  className="w-full px-3.5 pr-10 py-2.5 rounded-xl font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowWaToken((v) => !v)}
                  className="absolute right-2.5 p-1 text-slate-400"
                >
                  {showWaToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-slate-500">Meta Təsdiqlənmiş Şablon Adı (Template)</label>
              <input
                type="text"
                value={waConfig.templateName}
                onChange={(e) => setWaConfig({ ...waConfig, templateName: e.target.value })}
                placeholder="Məs: ayvelin_endirim_2026"
                className="w-full px-3.5 py-2.5 rounded-xl font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-slate-500">Dil Kodu</label>
              <input
                type="text"
                value={waConfig.languageCode}
                onChange={(e) => setWaConfig({ ...waConfig, languageCode: e.target.value })}
                placeholder="az və ya en_US"
                className="w-full px-3.5 py-2.5 rounded-xl font-mono"
              />
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold text-xs"
              >
                API Parametrlərini Yadda Saxla
              </button>

              <button
                type="button"
                disabled={cloudSending}
                onClick={handleRunCloudBulkCampaign}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 disabled:opacity-50"
              >
                {cloudSending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Seçilmiş {bulkTargets.length} Müştəriyə Avtomatik Göndər</span>
              </button>
            </div>
          </form>

          {cloudProgress && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-200/70 dark:border-[#2a2d31] space-y-2">
              <div className="text-xs font-bold">
                Göndəriş Statusu: Uğurlu {cloudProgress.sent} • Xətalı {cloudProgress.failed} / {cloudProgress.total}
              </div>
              {cloudLogs.length > 0 && (
                <div className="max-h-48 overflow-y-auto space-y-1 text-[11px] font-mono">
                  {cloudLogs.map((l, idx) => (
                    <div key={idx} className={l.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                      {l.ok ? "✓" : "✗"} {l.name} ({l.phone}) — {l.detail}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
