import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { App as CapApp } from "@capacitor/app";
import {
  MessageCircle,
  User,
  Send,
  Search,
  Check,
  CheckCircle2,
  SkipForward,
  RotateCcw,
  Download,
  ShieldAlert,
  Eye,
  EyeOff,
  RefreshCw,
  Zap,
  Square,
  Settings as SettingsIcon,
  Save,
  ExternalLink,
  Plug,
  QrCode,
  Smartphone,
  Copy,
  ChevronDown,
  ChevronUp,
  Radio,
} from "lucide-react";
import { useData } from "../context/DataContext";
import { Customer, WhatsAppGatewayConfig } from "../types";
import { toWhatsAppPhone } from "../utils/whatsappHelper";
import { exportTextFile } from "../utils/nativeExport";
import {
  DEFAULT_WHATSAPP_GATEWAY,
  GatewayTestResult,
  getProviderDisplayName,
  isGatewayConfigured,
  sendWhatsAppViaGateway,
  testWhatsAppGateway,
} from "../utils/whatsappGatewayService";
import {
  LocalWhatsAppTarget,
  MACRODROID_BROADCAST_ACTION,
  WHATSAPP_BUSINESS_SEND_VIEW_ID,
  WHATSAPP_SEND_VIEW_ID,
  WhatsAppMacroEnv,
  getWhatsAppMacroEnv,
  isAndroidNativeApp,
  openMacroDroidOrPlayStore,
  openWhatsAppAndTriggerMacro,
  sendMacroTestSignal,
} from "../utils/whatsappMacroBridge";

type AudienceSegment = "all" | "vip" | "sleeping" | "pending" | "custom";
type BulkEngineMode = "macrodroid" | "gateway";

interface MessageTemplate {
  id: string;
  label: string;
  text: string;
}

interface MacroQueueEntry {
  id: string;
  name: string;
  phone: string;
  message: string;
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

const WA_GATEWAY_LOCAL_KEY = "ayvelin_wa_gateway_v2";

function loadInitialGateway(fromSettings?: WhatsAppGatewayConfig): WhatsAppGatewayConfig {
  if (fromSettings && fromSettings.provider) {
    return { ...DEFAULT_WHATSAPP_GATEWAY, ...fromSettings };
  }
  try {
    const raw = localStorage.getItem(WA_GATEWAY_LOCAL_KEY);
    if (raw) {
      return { ...DEFAULT_WHATSAPP_GATEWAY, ...JSON.parse(raw) };
    }
    const legacy = localStorage.getItem("ayvelin_wa_cloud_api_v1");
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (parsed?.phoneNumberId || parsed?.accessToken) {
        return {
          ...DEFAULT_WHATSAPP_GATEWAY,
          provider: "meta_cloud",
          metaPhoneNumberId: parsed.phoneNumberId || "",
          metaAccessToken: parsed.accessToken || "",
          metaTemplateName: parsed.templateName || "hello_world",
          metaLanguageCode: parsed.languageCode || "az",
        };
      }
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_WHATSAPP_GATEWAY };
}

export default function WhatsAppCenterView() {
  const { customers, sales, settings, saveSettings, addToast } = useData();
  const businessName = settings.businessName || "Ayvelin";
  const isAndroid = isAndroidNativeApp();

  const [activeTab, setActiveTab] = useState<"bulk" | "individual" | "gateway">("bulk");

  // --- GATEWAY CONFIG ---
  const [gateway, setGateway] = useState<WhatsAppGatewayConfig>(() =>
    loadInitialGateway(settings.whatsappGateway)
  );
  const [showSecret, setShowSecret] = useState(false);
  const [savingGateway, setSavingGateway] = useState(false);
  const [testingGateway, setTestingGateway] = useState(false);
  const [testResult, setTestResult] = useState<GatewayTestResult | null>(null);

  useEffect(() => {
    if (settings.whatsappGateway?.provider) {
      setGateway({ ...DEFAULT_WHATSAPP_GATEWAY, ...settings.whatsappGateway });
    }
  }, [settings.whatsappGateway]);

  const gatewayReady = isGatewayConfigured(gateway);

  // --- ENGINE SELECTOR: Local MacroDroid (default on Android!) vs Cloud/QR Gateway ---
  const [bulkEngine, setBulkEngine] = useState<BulkEngineMode>(() =>
    isAndroid ? "macrodroid" : "gateway"
  );

  // --- MACRODROID LOCAL ENVIRONMENT & SEQUENTIAL LOOP STATE ---
  const [macroEnv, setMacroEnv] = useState<WhatsAppMacroEnv>({
    available: false,
    whatsappInstalled: false,
    businessInstalled: false,
    macroDroidInstalled: false,
    broadcastAction: MACRODROID_BROADCAST_ACTION,
  });
  const [localTargetApp, setLocalTargetApp] = useState<LocalWhatsAppTarget>("auto");
  const [showMacroGuide, setShowMacroGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const macroQueueRef = useRef<MacroQueueEntry[]>([]);
  const macroIndexRef = useRef<number>(0);
  const macroRunningRef = useRef<boolean>(false);
  const macroWaitingReturnRef = useRef<boolean>(false);
  const macroLaunchedAtRef = useRef<number>(0);
  const macroTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const macroCountdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshMacroEnv = useCallback(async () => {
    const env = await getWhatsAppMacroEnv();
    setMacroEnv(env);
  }, []);

  // --- INDIVIDUAL MODE ---
  const [singleSearch, setSingleSearch] = useState("");
  const [selectedSingleCustomerId, setSelectedSingleCustomerId] = useState<string>("");
  const [customPhone, setCustomPhone] = useState("");
  const [singleMessage, setSingleMessage] = useState(DEFAULT_TEMPLATES[0].text);
  const [sendingSingleAuto, setSendingSingleAuto] = useState(false);

  // --- BULK QUEUE STATE ---
  const [segment, setSegment] = useState<AudienceSegment>("vip");
  const [bulkSearch, setBulkSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMessage, setBulkMessage] = useState(DEFAULT_TEMPLATES[0].text);
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());

  const [delayPreset, setDelayPreset] = useState<"fast" | "recommended" | "safe">("recommended");
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoStatusLine, setAutoStatusLine] = useState("");
  const [autoLogs, setAutoLogs] = useState<
    { name: string; phone: string; ok: boolean; detail: string }[]
  >([]);
  const stopFlagRef = useRef(false);

  const delayPresetRef = useRef(delayPreset);
  delayPresetRef.current = delayPreset;
  const localTargetAppRef = useRef(localTargetApp);
  localTargetAppRef.current = localTargetApp;

  const clearMacroTimers = useCallback(() => {
    if (macroTimerRef.current) {
      clearTimeout(macroTimerRef.current);
      macroTimerRef.current = null;
    }
    if (macroCountdownIntervalRef.current) {
      clearInterval(macroCountdownIntervalRef.current);
      macroCountdownIntervalRef.current = null;
    }
  }, []);

  const dispatchMacroItemAtIndex = useCallback(
    async (idx: number) => {
      const list = macroQueueRef.current;
      if (!macroRunningRef.current || idx >= list.length) {
        clearMacroTimers();
        macroRunningRef.current = false;
        macroWaitingReturnRef.current = false;
        setAutoRunning(false);
        setAutoStatusLine("");
        if (idx >= list.length && list.length > 0) {
          addToast({
            type: "success",
            title: "Toplu Göndəriş Tamamlandı",
            content: `Cihazdakı WhatsApp ilə ${list.length} müştəri növbəsi başa çatdı ✓`,
          });
        }
        return;
      }

      const item = list[idx];
      macroIndexRef.current = idx;
      macroWaitingReturnRef.current = true;
      macroLaunchedAtRef.current = Date.now();
      setAutoStatusLine(
        `WhatsApp açılır (${idx + 1}/${list.length}): ${item.name} (+${item.phone})`
      );

      try {
        await openWhatsAppAndTriggerMacro({
          phone: item.phone,
          message: item.message,
          name: item.name,
          targetApp: localTargetAppRef.current,
          index: idx + 1,
          total: list.length,
          triggerMacro: true,
        });
      } catch (err: any) {
        macroWaitingReturnRef.current = false;
        setFailedIds((prev) => new Set(prev).add(item.id));
        setAutoLogs((prev) =>
          [
            {
              name: item.name,
              phone: `+${item.phone}`,
              ok: false,
              detail: err?.message || "WhatsApp açılmadı",
            },
            ...prev,
          ].slice(0, 100)
        );
        // Move to next item after short pause
        macroTimerRef.current = setTimeout(() => {
          if (macroRunningRef.current) {
            dispatchMacroItemAtIndex(idx + 1);
          }
        }, 1200);
      }
    },
    [addToast, clearMacroTimers]
  );

  const handleReturnedFromWhatsApp = useCallback(() => {
    if (!macroRunningRef.current || !macroWaitingReturnRef.current) return;
    // Ignore instant focus flickers within 800ms of launching WhatsApp
    if (Date.now() - macroLaunchedAtRef.current < 800) return;

    macroWaitingReturnRef.current = false;
    const completedIdx = macroIndexRef.current;
    const list = macroQueueRef.current;
    const finishedItem = list[completedIdx];

    if (finishedItem) {
      setSentIds((prev) => new Set(prev).add(finishedItem.id));
      setAutoLogs((prev) =>
        [
          {
            name: finishedItem.name,
            phone: `+${finishedItem.phone}`,
            ok: true,
            detail: "WhatsApp + MacroDroid ✓",
          },
          ...prev,
        ].slice(0, 100)
      );
    }

    const nextIdx = completedIdx + 1;
    if (nextIdx >= list.length) {
      clearMacroTimers();
      macroRunningRef.current = false;
      setAutoRunning(false);
      setAutoStatusLine("");
      addToast({
        type: "success",
        title: "Toplu Avto-Göndəriş Tamamlandı",
        content: `Bütün ${list.length} mesaj cihazdakı WhatsApp vasitəsilə tamamlandı ✓`,
      });
      return;
    }

    // Randomized anti-ban countdown in foreground before launching next WhatsApp chat
    const preset = delayPresetRef.current;
    const [minSec, maxSec] =
      preset === "fast" ? [2, 3] : preset === "safe" ? [6, 9] : [3, 6];
    const waitMs = Math.round((minSec + Math.random() * (maxSec - minSec)) * 1000);
    const nextItem = list[nextIdx];
    const targetEnd = Date.now() + waitMs;

    clearMacroTimers();
    const updateLabel = () => {
      const remainSec = Math.max(0, (targetEnd - Date.now()) / 1000).toFixed(1);
      setAutoStatusLine(
        `Növbəti (${nextIdx + 1}/${list.length}): ${nextItem.name} — ${remainSec} san gözlənilir...`
      );
    };
    updateLabel();
    macroCountdownIntervalRef.current = setInterval(updateLabel, 250);

    macroTimerRef.current = setTimeout(() => {
      clearMacroTimers();
      if (macroRunningRef.current) {
        dispatchMacroItemAtIndex(nextIdx);
      }
    }, waitMs);
  }, [addToast, clearMacroTimers, dispatchMacroItemAtIndex]);

  useEffect(() => {
    refreshMacroEnv();
    if (!isAndroid) return;

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) {
        refreshMacroEnv();
        handleReturnedFromWhatsApp();
      }
    }).then((h) => {
      appStateHandle = h;
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        handleReturnedFromWhatsApp();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopFlagRef.current = true;
      macroRunningRef.current = false;
      clearMacroTimers();
      document.removeEventListener("visibilitychange", onVisible);
      appStateHandle?.remove().catch(() => {});
    };
  }, [isAndroid, refreshMacroEnv, handleReturnedFromWhatsApp, clearMacroTimers]);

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
        const lastMs =
          lastOrderMap.get(c.id) || (c.lastOrderDate ? new Date(c.lastOrderDate).getTime() : 0);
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
    () =>
      bulkTargets.filter(
        (c) => !sentIds.has(c.id) && !failedIds.has(c.id) && !skippedIds.has(c.id)
      ),
    [bulkTargets, sentIds, failedIds, skippedIds]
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

  const copyToClipboard = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
      addToast({ type: "success", title: "Kopyalandı", content: text });
    } catch {
      addToast({ type: "info", title: "Kopyalama", content: text });
    }
  };

  // --- Start MacroDroid 1-Click Local Bulk Campaign ---
  const handleStartMacroBulk = async () => {
    if (!isAndroid) {
      addToast({
        type: "info",
        title: "Android Tətbiq Özəlliyi",
        content: "MacroDroid lokal WhatsApp avtomatlaşdırması Ayvelin Android APK-da işləyir.",
      });
      return;
    }
    if (!macroEnv.whatsappInstalled && !macroEnv.businessInstalled) {
      addToast({
        type: "error",
        title: "WhatsApp Tapılmadı",
        content: "Bu cihazda WhatsApp və ya WhatsApp Business quraşdırılmayıb.",
      });
      return;
    }
    if (!macroEnv.macroDroidInstalled) {
      setShowMacroGuide(true);
      addToast({
        type: "warning",
        title: "MacroDroid Quraşdırılmayıb",
        content: "Göndər düyməsini avtomatik basması üçün Google Play-dən pulsuz MacroDroid yükləyin.",
      });
      return;
    }
    if (remainingQueue.length === 0) {
      addToast({
        type: "warning",
        title: "Növbə Boşdur",
        content: "Göndəriləcək müştəri qalmayıb. Yenidən başlamaq üçün 'Sıfırla' basın.",
      });
      return;
    }
    if (!bulkMessage.trim()) {
      addToast({ type: "warning", title: "Mesaj Boşdur", content: "Mesaj mətni yazın." });
      return;
    }

    const entries: MacroQueueEntry[] = remainingQueue
      .map((c) => ({
        id: c.id,
        name: c.name || "Müştəri",
        phone: toWhatsAppPhone(c.phone),
        message: formatPersonalMessage(bulkMessage, c),
      }))
      .filter((x) => Boolean(x.phone));

    if (entries.length === 0) {
      addToast({ type: "warning", title: "Nömrə Yoxdur", content: "Uyğun nömrə tapılmadı." });
      return;
    }

    clearMacroTimers();
    macroQueueRef.current = entries;
    macroIndexRef.current = 0;
    macroRunningRef.current = true;
    macroWaitingReturnRef.current = false;
    setAutoLogs([]);
    setAutoRunning(true);

    dispatchMacroItemAtIndex(0);
  };

  // --- Gateway Save & Test ---
  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGateway(true);
    try {
      try {
        localStorage.setItem(WA_GATEWAY_LOCAL_KEY, JSON.stringify(gateway));
      } catch {
        // ignore
      }
      await saveSettings({
        ...settings,
        whatsappGateway: gateway,
      });
      addToast({
        type: "success",
        title: "WhatsApp Bağlantısı Saxlanıldı",
        content: `${getProviderDisplayName(gateway.provider)} ayarları buludda yadda saxlanıldı.`,
      });
    } catch (err: any) {
      addToast({
        type: "error",
        title: "Saxlama Xətası",
        content: err?.message || "Parametrlər saxlanmadı.",
      });
    } finally {
      setSavingGateway(false);
    }
  };

  const handleTestGateway = async () => {
    setTestingGateway(true);
    setTestResult(null);
    const res = await testWhatsAppGateway(gateway);
    setTestResult(res);
    setTestingGateway(false);
    addToast({
      type: res.ok ? "success" : "warning",
      title: res.statusLabel,
      content: res.detail,
    });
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

  const handleSendIndividualManual = () => {
    const targetPhoneRaw = selectedSingleCustomer ? selectedSingleCustomer.phone : customPhone;
    const phone = toWhatsAppPhone(targetPhoneRaw);
    if (!phone) {
      addToast({
        type: "warning",
        title: "Telefon Nömrəsi",
        content: "Zəhmət olmasa müştəri seçin və ya düzgün mobil nömrə daxil edin.",
      });
      return;
    }
    const text = formatPersonalMessage(singleMessage, selectedSingleCustomer);
    window.open(
      `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const handleSendIndividualMacro = async () => {
    const targetPhoneRaw = selectedSingleCustomer ? selectedSingleCustomer.phone : customPhone;
    const phone = toWhatsAppPhone(targetPhoneRaw);
    if (!phone) {
      addToast({ type: "warning", title: "Telefon Nömrəsi", content: "Düzgün nömrə daxil edin." });
      return;
    }
    if (!singleMessage.trim()) {
      addToast({ type: "warning", title: "Mesaj Boşdur", content: "Mesaj mətni yazın." });
      return;
    }
    try {
      await openWhatsAppAndTriggerMacro({
        phone,
        message: formatPersonalMessage(singleMessage, selectedSingleCustomer),
        name: selectedSingleCustomer?.name || `+${phone}`,
        targetApp: localTargetApp,
        index: 1,
        total: 1,
        triggerMacro: true,
      });
    } catch (err: any) {
      addToast({
        type: "error",
        title: "WhatsApp Xətası",
        content: err?.message || "WhatsApp açılmadı.",
      });
    }
  };

  const handleSendIndividualGateway = async () => {
    if (!gatewayReady) {
      setActiveTab("gateway");
      addToast({
        type: "warning",
        title: "API Bağlantısı Lazımdır",
        content: "Bulud/QR API ilə göndərmək üçün əvvəlcə API ayarlarını daxil edin.",
      });
      return;
    }
    const targetPhoneRaw = selectedSingleCustomer ? selectedSingleCustomer.phone : customPhone;
    const phone = toWhatsAppPhone(targetPhoneRaw);
    if (!phone) {
      addToast({ type: "warning", title: "Telefon Nömrəsi", content: "Düzgün nömrə daxil edin." });
      return;
    }
    setSendingSingleAuto(true);
    const text = formatPersonalMessage(singleMessage, selectedSingleCustomer);
    const res = await sendWhatsAppViaGateway(gateway, { phone, text });
    setSendingSingleAuto(false);
    addToast({
      type: res.ok ? "success" : "error",
      title: res.ok ? "Mesaj Avtomatik Göndərildi" : "Göndəriş Xətası",
      content: res.ok ? `+${phone} nömrəsinə çatdırıldı ✓` : res.detail,
    });
  };

  // --- Cloud / QR Gateway Bulk Runner ---
  const sleepInterruptible = async (ms: number) => {
    const step = 200;
    let elapsed = 0;
    while (elapsed < ms && !stopFlagRef.current) {
      await new Promise((r) => setTimeout(r, Math.min(step, ms - elapsed)));
      elapsed += step;
    }
  };

  const handleStartGatewayBulk = async () => {
    if (!gatewayReady) {
      setActiveTab("gateway");
      addToast({
        type: "warning",
        title: "Bulud / QR API Qurulmayıb",
        content: "Əvvəlcə 'QR / Bulud API' bölməsindən bağlantını daxil edin.",
      });
      return;
    }
    if (remainingQueue.length === 0) {
      addToast({
        type: "warning",
        title: "Növbə Boşdur",
        content: "Göndəriləcək müştəri qalmayıb.",
      });
      return;
    }

    const queueSnapshot = [...remainingQueue];
    const [minSec, maxSec] =
      delayPreset === "fast" ? [2, 4] : delayPreset === "safe" ? [7, 11] : [4, 7];

    stopFlagRef.current = false;
    setAutoRunning(true);
    setAutoLogs([]);

    let sentCount = 0;
    let failCount = 0;

    for (let i = 0; i < queueSnapshot.length; i++) {
      if (stopFlagRef.current) break;

      const customer = queueSnapshot[i];
      const phone = toWhatsAppPhone(customer.phone);
      if (!phone) {
        setSkippedIds((prev) => new Set(prev).add(customer.id));
        continue;
      }

      setAutoStatusLine(
        `Göndərilir (${i + 1}/${queueSnapshot.length}): ${customer.name} (+${phone})`
      );

      const personalized = formatPersonalMessage(bulkMessage, customer);
      const res = await sendWhatsAppViaGateway(gateway, { phone, text: personalized });

      if (res.ok) {
        sentCount++;
        setSentIds((prev) => new Set(prev).add(customer.id));
      } else {
        failCount++;
        setFailedIds((prev) => new Set(prev).add(customer.id));
      }

      setAutoLogs((prev) =>
        [
          {
            name: customer.name || "Müştəri",
            phone: `+${phone}`,
            ok: res.ok,
            detail: res.detail,
          },
          ...prev,
        ].slice(0, 100)
      );

      if (i < queueSnapshot.length - 1 && !stopFlagRef.current) {
        const waitMs = Math.round((minSec + Math.random() * (maxSec - minSec)) * 1000);
        setAutoStatusLine(
          `Növbəti müştəriyə ${(waitMs / 1000).toFixed(1)} san gözlənilir (${i + 1}/${queueSnapshot.length})...`
        );
        await sleepInterruptible(waitMs);
      }
    }

    const wasStopped = stopFlagRef.current;
    setAutoRunning(false);
    setAutoStatusLine("");

    addToast({
      type: wasStopped ? "info" : failCount === 0 ? "success" : "warning",
      title: wasStopped ? "Göndəriş Dayandırıldı" : "Toplu Avto-Göndəriş Tamamlandı",
      content: `Uğurlu: ${sentCount}, Xəta: ${failCount} (Cəmi: ${queueSnapshot.length})`,
    });
  };

  const handleStopAnyBulk = () => {
    stopFlagRef.current = true;
    macroRunningRef.current = false;
    macroWaitingReturnRef.current = false;
    clearMacroTimers();
    setAutoRunning(false);
    setAutoStatusLine("");
    addToast({
      type: "info",
      title: "Otomosyon Dayandırıldı",
      content: `İndiyədək ${sentIds.size} mesaj göndərildi.`,
    });
  };

  // --- Manual Queue fallback ---
  const handleSendNextInQueue = () => {
    if (!nextCustomer) return;
    const phone = toWhatsAppPhone(nextCustomer.phone);
    if (!phone) {
      setSkippedIds((prev) => new Set(prev).add(nextCustomer.id));
      return;
    }
    const text = formatPersonalMessage(bulkMessage, nextCustomer);
    window.open(
      `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
    setSentIds((prev) => new Set(prev).add(nextCustomer.id));
  };

  const handleSkipNextInQueue = () => {
    if (!nextCustomer) return;
    setSkippedIds((prev) => new Set(prev).add(nextCustomer.id));
  };

  const handleResetQueue = () => {
    setSentIds(new Set());
    setFailedIds(new Set());
    setSkippedIds(new Set());
    setAutoLogs([]);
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
      .map(
        (c) =>
          `"${(c.name || "").replace(/"/g, '""')}",+${toWhatsAppPhone(c.phone)},${c.isVIP ? "Bəli" : "Xeyr"},${c.orderCount || 0}`
      )
      .join("\n");
    try {
      await exportTextFile(
        "\uFEFF" + header + rows,
        `Ayvelin_WhatsApp_Siyahi_${segment}.csv`,
        "text/csv;charset=utf-8"
      );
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

  const handleSendTestBroadcast = async () => {
    const res = await sendMacroTestSignal();
    addToast({
      type: res.sent ? "success" : "info",
      title: res.sent ? "MacroDroid Siqnalı Göndərildi" : "Yalnız Android APK-da",
      content: res.sent
        ? `Yayın göndərildi: ${res.action}`
        : "Bu test Android tətbiqi daxilində işləyir.",
    });
  };

  const progressPct =
    bulkTargets.length > 0
      ? Math.round(((sentIds.size + failedIds.size + skippedIds.size) / bulkTargets.length) * 100)
      : 0;

  return (
    <div className="space-y-5 pb-6">
      {/* Header Banner */}
      <div className="card-ink p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 text-lime text-[11px] font-bold">
            <Smartphone className="w-3.5 h-3.5" />
            <span>Telefon & Planşet WhatsApp Avto-Göndərici</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white">
            WhatsApp Toplu & Fərdi Avtomatlaşdırma Mərkəzi
          </h1>
          <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
            Cihazınızdakı öz WhatsApp / WhatsApp Business tətbiqi ilə <b>MacroDroid</b> vasitəsilə heç bir kənar hesab açmadan tək tıkla sıra ilə avtomatik mesaj göndərin — yaxud bulud QR/Cloud API istifadə edin.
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
          <Zap className="w-4 h-4" />
          <span>Toplu Mesaj (1-Klik Avtomatik)</span>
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
          onClick={() => setActiveTab("gateway")}
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === "gateway"
              ? "bg-ink dark:bg-lime text-white dark:text-ink shadow-sm"
              : "bg-white dark:bg-[#17191b] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#2a2d31]"
          }`}
        >
          <QrCode className="w-4 h-4" />
          <span>QR / Bulud API (Alternativ)</span>
          <span
            className={`w-2 h-2 rounded-full ${gatewayReady ? "bg-emerald-500" : "bg-slate-400"}`}
          />
        </button>
      </div>

      {/* TAB 1: BULK 1-CLICK AUTO-SENDER */}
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
                    disabled={autoRunning}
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
                    const isChecked =
                      segment === "custom"
                        ? selectedIds.has(c.id)
                        : selectedIds.size === 0 || selectedIds.has(c.id);
                    const isDone = sentIds.has(c.id);
                    const isFailed = failedIds.has(c.id);
                    return (
                      <label
                        key={c.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-[#1f2225]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            disabled={autoRunning}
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
                        {isDone ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 shrink-0">
                            ✓ Göndərildi
                          </span>
                        ) : isFailed ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 shrink-0">
                            ✗ Xəta
                          </span>
                        ) : null}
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

          {/* Right: 1-Click Auto-Sender Runner */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 space-y-4 sticky top-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Zap className="w-4 h-4 text-emerald-500" />
                  <span>3. Tək Tıkla Avto-Göndəriş</span>
                </h3>
                <button
                  type="button"
                  onClick={handleResetQueue}
                  disabled={autoRunning}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 disabled:opacity-40"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Sıfırla</span>
                </button>
              </div>

              {/* Engine Switch: Device WhatsApp (MacroDroid) vs Cloud/QR Gateway */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-[#1f2225]">
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setBulkEngine("macrodroid")}
                  className={`py-2 px-2.5 rounded-xl text-[11px] font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                    bulkEngine === "macrodroid"
                      ? "bg-white dark:bg-[#2b2f35] text-emerald-700 dark:text-emerald-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Cihaz WhatsApp</span>
                </button>
                <button
                  type="button"
                  disabled={autoRunning}
                  onClick={() => setBulkEngine("gateway")}
                  className={`py-2 px-2.5 rounded-xl text-[11px] font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                    bulkEngine === "gateway"
                      ? "bg-white dark:bg-[#2b2f35] text-emerald-700 dark:text-emerald-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR / Bulud API</span>
                </button>
              </div>

              {/* ENGINE A: LOCAL DEVICE WHATSAPP + MACRODROID */}
              {bulkEngine === "macrodroid" && (
                <div className="space-y-3">
                  <div
                    className={`p-3.5 rounded-2xl border space-y-2.5 ${
                      macroEnv.macroDroidInstalled
                        ? "bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/50"
                        : "bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-extrabold">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            macroEnv.macroDroidInstalled
                              ? "bg-emerald-500"
                              : "bg-amber-500 animate-pulse"
                          }`}
                        />
                        <span
                          className={
                            macroEnv.macroDroidInstalled
                              ? "text-emerald-800 dark:text-emerald-300"
                              : "text-amber-900 dark:text-amber-200"
                          }
                        >
                          {!isAndroid
                            ? "Android APK-da aktivdir"
                            : macroEnv.macroDroidInstalled
                            ? "MacroDroid Quraşdırılıb ✓"
                            : "Pulsuz MacroDroid Lazımdır"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowMacroGuide((v) => !v)}
                        className="px-2 py-1 rounded-lg bg-white/90 dark:bg-slate-800 text-[10px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                      >
                        <span>Təlimat</span>
                        {showMacroGuide ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                    </div>

                    {isAndroid && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold ${
                            macroEnv.whatsappInstalled
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-500 dark:bg-slate-800"
                          }`}
                        >
                          {macroEnv.whatsappInstalled ? "✓ WhatsApp" : "✗ WhatsApp"}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold ${
                            macroEnv.businessInstalled
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-500 dark:bg-slate-800"
                          }`}
                        >
                          {macroEnv.businessInstalled ? "✓ WA Business" : "✗ WA Business"}
                        </span>
                        <button
                          type="button"
                          onClick={openMacroDroidOrPlayStore}
                          className="ml-auto px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold text-[10px] flex items-center gap-1"
                        >
                          <span>
                            {macroEnv.macroDroidInstalled ? "MacroDroid Aç" : "Play Store-dan Yüklə"}
                          </span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {/* Collapsible 60-Second MacroDroid Setup Guide (AZ + TR/EN labels) */}
                    {(showMacroGuide || (isAndroid && !macroEnv.macroDroidInstalled)) && (
                      <div className="pt-2 border-t border-amber-200/70 dark:border-amber-800/40 space-y-2.5 text-[11px] text-slate-800 dark:text-slate-200 leading-relaxed">
                        <p className="font-bold">
                          MacroDroid-də 1 dəfə "Makro Ekle" (Add Macro) yaradın (1 dəqiqə çəkir):
                        </p>

                        <div className="space-y-1.5 bg-white/80 dark:bg-slate-900/70 p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-700">
                          <div className="font-extrabold text-rose-600 dark:text-rose-400">
                            1. Tetikleyici (Trigger):
                          </div>
                          <div>
                            <b>Bağlantı / Sistem → Intent Alındı</b> (<i>Intent Received</i>) → Eylem (Action) bölməsinə bunu yapışdırın:
                          </div>
                          <div className="flex items-center justify-between gap-1.5 bg-slate-100 dark:bg-slate-800 px-2 py-1.5 rounded-lg font-mono text-[10px]">
                            <span className="truncate">{MACRODROID_BROADCAST_ACTION}</span>
                            <button
                              type="button"
                              onClick={() => copyToClipboard("action", MACRODROID_BROADCAST_ACTION)}
                              className="px-2 py-0.5 rounded bg-slate-800 text-white shrink-0 flex items-center gap-1"
                            >
                              <Copy className="w-3 h-3" />
                              <span>{copiedKey === "action" ? "✓" : "Kopyala"}</span>
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1.5 bg-white/80 dark:bg-slate-900/70 p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-700">
                          <div className="font-extrabold text-blue-600 dark:text-blue-400">
                            2. Eylemler (Actions) — 4 addım sıra ilə:
                          </div>
                          <ol className="list-decimal pl-4 space-y-1.5">
                            <li>
                              <b>MacroDroid'e Özel → Sonraki Eylemden Önce Bekle</b> (<i>Wait</i>) → <b>2 saniyə</b>
                            </li>
                            <li>
                              <b>Cihaz Eylemleri → UI Etkileşimi → Tıkla → Görünüm Kimliği (View ID)</b> seçib uyğun kodu yapışdırın:
                              <div className="mt-1 space-y-1">
                                <div className="flex items-center justify-between gap-1 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded font-mono text-[10px]">
                                  <span>WhatsApp: {WHATSAPP_SEND_VIEW_ID}</span>
                                  <button
                                    type="button"
                                    onClick={() => copyToClipboard("wa", WHATSAPP_SEND_VIEW_ID)}
                                    className="px-1.5 py-0.5 rounded bg-emerald-600 text-white shrink-0"
                                  >
                                    {copiedKey === "wa" ? "✓" : "Kopyala"}
                                  </button>
                                </div>
                                <div className="flex items-center justify-between gap-1 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded font-mono text-[10px]">
                                  <span>Business: {WHATSAPP_BUSINESS_SEND_VIEW_ID}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyToClipboard("w4b", WHATSAPP_BUSINESS_SEND_VIEW_ID)
                                    }
                                    className="px-1.5 py-0.5 rounded bg-emerald-600 text-white shrink-0"
                                  >
                                    {copiedKey === "w4b" ? "✓" : "Kopyala"}
                                  </button>
                                </div>
                              </div>
                            </li>
                            <li>
                              <b>Sonraki Eylemden Önce Bekle</b> (<i>Wait</i>) → <b>2 saniyə</b>
                            </li>
                            <li>
                              <b>Uygulamalar → Uygulama Başlat</b> (<i>Launch Application</i>) → <b>Ayvelin</b> seçin (<i>Ayvelin ekrana qayıdan kimi növbəti müştərini avtomatik açacaq!</i>)
                            </li>
                          </ol>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-slate-500">
                            Makronu yadda saxlayıb aktiv edin, sonra test edin:
                          </span>
                          <button
                            type="button"
                            onClick={handleSendTestBroadcast}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-white text-[10px] font-bold flex items-center gap-1 shrink-0"
                          >
                            <Radio className="w-3 h-3" />
                            <span>Test Siqnalı</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Local WhatsApp App & Delay Selectors */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        WhatsApp Tətbiqi
                      </label>
                      <select
                        value={localTargetApp}
                        disabled={autoRunning}
                        onChange={(e) => setLocalTargetApp(e.target.value as LocalWhatsAppTarget)}
                        className="w-full px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-[#1f2225] border border-slate-200 dark:border-[#2a2d31]"
                      >
                        <option value="auto">Avtomatik</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="business">WhatsApp Business</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        Fasilə (Anti-Ban)
                      </label>
                      <select
                        value={delayPreset}
                        disabled={autoRunning}
                        onChange={(e) =>
                          setDelayPreset(e.target.value as "fast" | "recommended" | "safe")
                        }
                        className="w-full px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-[#1f2225] border border-slate-200 dark:border-[#2a2d31]"
                      >
                        <option value="fast">Sürətli (2–3 san)</option>
                        <option value="recommended">Tövsiyə (3–6 san)</option>
                        <option value="safe">Təhlükəsiz (6–9 san)</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* ENGINE B: CLOUD / QR GATEWAY */}
              {bulkEngine === "gateway" && (
                <div className="space-y-3">
                  <div
                    className={`p-3.5 rounded-2xl border space-y-2 ${
                      gatewayReady
                        ? "bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/50"
                        : "bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-extrabold">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            gatewayReady ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
                          }`}
                        />
                        <span
                          className={
                            gatewayReady
                              ? "text-emerald-800 dark:text-emerald-300"
                              : "text-amber-900 dark:text-amber-200"
                          }
                        >
                          {gatewayReady
                            ? getProviderDisplayName(gateway.provider)
                            : "QR / Bulud API Qurulmayıb"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("gateway")}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                      >
                        <SettingsIcon className="w-3 h-3" />
                        <span>{gatewayReady ? "Ayarlar" : "Bağlantı Qur"}</span>
                      </button>
                    </div>
                  </div>

                  <div className="text-xs">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Mesajlar Arası Fasilə (Anti-Ban)
                    </label>
                    <select
                      value={delayPreset}
                      disabled={autoRunning}
                      onChange={(e) =>
                        setDelayPreset(e.target.value as "fast" | "recommended" | "safe")
                      }
                      className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-[#1f2225] border border-slate-200 dark:border-[#2a2d31]"
                    >
                      <option value="fast">Sürətli (2–4 saniyə)</option>
                      <option value="recommended">Tövsiyə olunan (4–7 saniyə)</option>
                      <option value="safe">Maksimum Təhlükəsiz (7–11 saniyə)</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Progress */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-600 dark:text-slate-300">
                    Göndərildi: <b className="text-emerald-600">{sentIds.size}</b>
                    {failedIds.size > 0 && (
                      <>
                        {" "}• Xəta: <b className="text-rose-500">{failedIds.size}</b>
                      </>
                    )}{" "}
                    / {bulkTargets.length}
                  </span>
                  <span className="font-mono text-slate-500">{progressPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-[#25282c] overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                {autoRunning && autoStatusLine && (
                  <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 pt-0.5">
                    <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                    <span className="truncate">{autoStatusLine}</span>
                  </div>
                )}
              </div>

              {/* Primary CTA */}
              {autoRunning ? (
                <button
                  type="button"
                  onClick={handleStopAnyBulk}
                  className="w-full py-3.5 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-md active:scale-95 transition-transform"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>Otomosyonu Dayandır</span>
                </button>
              ) : remainingQueue.length > 0 ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={
                      bulkEngine === "macrodroid" ? handleStartMacroBulk : handleStartGatewayBulk
                    }
                    className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-md active:scale-95 transition-transform"
                  >
                    <Zap className="w-4 h-4" />
                    <span>
                      {bulkEngine === "macrodroid"
                        ? `Cihazdakı WhatsApp ilə Tək Tıkla Göndər (${remainingQueue.length})`
                        : `API ilə Tək Tıkla Göndər (${remainingQueue.length})`}
                    </span>
                  </button>

                  {nextCustomer && (
                    <>
                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-200/70 dark:border-[#2a2d31] space-y-1">
                        <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                          Növbəti Önizləmə ({remainingQueue.length} qalıb)
                        </div>
                        <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                          {nextCustomer.name} —{" "}
                          <span className="font-mono font-normal">
                            +{toWhatsAppPhone(nextCustomer.phone)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed pt-1 border-t border-slate-200/60 dark:border-[#2a2d31] line-clamp-4">
                          {formatPersonalMessage(bulkMessage, nextCustomer)}
                        </div>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleSendNextInQueue}
                          className="flex-1 py-2.5 px-3 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-[#25282c] dark:hover:bg-[#2f3338] text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Tək-tək Əllə Aç</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleSkipNextInQueue}
                          title="Bu müştərini ötür"
                          className="px-3.5 py-2.5 rounded-2xl bg-slate-100 dark:bg-[#25282c] text-slate-600 dark:text-slate-300 font-bold text-xs flex items-center gap-1"
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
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
                      : `${sentIds.size} göndərildi, ${failedIds.size} uğursuz, ${skippedIds.size} ötürüldü.`}
                  </p>
                </div>
              )}

              {/* Live Log */}
              {autoLogs.length > 0 && (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-200/70 dark:border-[#2a2d31] space-y-1.5">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Canlı Göndəriş Jurnalı ({autoLogs.length})
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-1 text-[11px] font-mono">
                    {autoLogs.map((l, idx) => (
                      <div
                        key={idx}
                        className={
                          l.ok
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }
                      >
                        {l.ok ? "✓" : "✗"} {l.name} ({l.phone}) — {l.detail}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <b>Necə işləyir:</b> Ayvelin cihazdakı WhatsApp-ı açır → MacroDroid <b>Göndər</b> düyməsini basıb Ayvelin-ə qayıdır → Ayvelin avtomatik növbəti müştəriyə keçir. Heç bir kənar hesab və ya Play Protect xətası olmur.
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
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Müştəri Seçin və ya Nömrə Yazın
            </h3>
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
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Fərdi Mesaj Hazırla
            </h3>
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
            <div className="flex flex-col sm:flex-row gap-2.5">
              {isAndroid ? (
                <button
                  type="button"
                  onClick={handleSendIndividualMacro}
                  className="flex-1 py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-transform"
                >
                  <Zap className="w-4 h-4" />
                  <span>Cihaz WhatsApp-la Avto-Göndər</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={sendingSingleAuto}
                  onClick={handleSendIndividualGateway}
                  className="flex-1 py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-transform disabled:opacity-50"
                >
                  {sendingSingleAuto ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Zap className="w-4 h-4" />
                  )}
                  <span>{sendingSingleAuto ? "Göndərilir..." : "API ilə Avtomatik Göndər"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSendIndividualManual}
                className="flex-1 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-[#25282c] dark:hover:bg-[#2f3338] text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center justify-center gap-2"
              >
                <MessageCircle className="w-4 h-4 text-emerald-500" />
                <span>WhatsApp-da Aç</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ALTERNATIVE QR / CLOUD API GATEWAY SETUP */}
      {activeTab === "gateway" && (
        <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Plug className="w-5 h-5 text-emerald-500" />
              <span>Alternativ: QR / Bulud API Bağlantısı</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              İstəsəniz cihazdakı MacroDroid əvəzinə arxa planda (WhatsApp ekranını açmadan) göndərmək üçün Green-API, UltraMsg, Evolution API və ya Meta Cloud API qoşa bilərsiniz.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {(
              [
                {
                  id: "green_api",
                  title: "Green-API",
                  sub: "Şəxsi WhatsApp QR (Pulsuz plan)",
                  badge: "Tövsiyə",
                },
                {
                  id: "ultramsg",
                  title: "UltraMsg",
                  sub: "Şəxsi WhatsApp QR",
                },
                {
                  id: "evolution",
                  title: "Evolution API",
                  sub: "Öz QR Serveriniz",
                },
                {
                  id: "meta_cloud",
                  title: "Meta Cloud API",
                  sub: "Rəsmi Biznes API",
                },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setGateway((prev) => ({ ...prev, provider: p.id }));
                  setTestResult(null);
                }}
                className={`p-3 rounded-2xl border text-left transition-all ${
                  gateway.provider === p.id
                    ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-500 ring-1 ring-emerald-500"
                    : "bg-slate-50 dark:bg-[#1f2225] border-slate-200 dark:border-[#2a2d31] hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    {p.title}
                  </span>
                  {"badge" in p && p.badge && (
                    <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-emerald-500 text-white">
                      {p.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                  {p.sub}
                </span>
              </button>
            ))}
          </div>

          <form onSubmit={handleSaveGateway} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {gateway.provider === "green_api" && (
              <>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    API URL (apiUrl)
                  </label>
                  <input
                    type="url"
                    value={gateway.greenApiUrl || "https://api.green-api.com"}
                    onChange={(e) => setGateway({ ...gateway, greenApiUrl: e.target.value })}
                    placeholder="https://7103.api.greenapi.com"
                    className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Instance ID (idInstance)
                  </label>
                  <input
                    type="text"
                    value={gateway.greenIdInstance || ""}
                    onChange={(e) => setGateway({ ...gateway, greenIdInstance: e.target.value })}
                    placeholder="Məs: 7103123456"
                    className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    API Token (apiTokenInstance)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type={showSecret ? "text" : "password"}
                      value={gateway.greenApiToken || ""}
                      onChange={(e) => setGateway({ ...gateway, greenApiToken: e.target.value })}
                      placeholder="Token..."
                      className="w-full px-3.5 pr-10 py-2.5 rounded-xl font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      className="absolute right-2.5 p-1 text-slate-400"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {gateway.provider === "ultramsg" && (
              <>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    UltraMsg Instance ID
                  </label>
                  <input
                    type="text"
                    value={gateway.ultramsgInstanceId || ""}
                    onChange={(e) => setGateway({ ...gateway, ultramsgInstanceId: e.target.value })}
                    placeholder="Məs: instance12345"
                    className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    UltraMsg Token
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type={showSecret ? "text" : "password"}
                      value={gateway.ultramsgToken || ""}
                      onChange={(e) => setGateway({ ...gateway, ultramsgToken: e.target.value })}
                      placeholder="Token..."
                      className="w-full px-3.5 pr-10 py-2.5 rounded-xl font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      className="absolute right-2.5 p-1 text-slate-400"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {gateway.provider === "evolution" && (
              <>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Evolution API Server URL
                  </label>
                  <input
                    type="url"
                    value={gateway.evolutionBaseUrl || ""}
                    onChange={(e) => setGateway({ ...gateway, evolutionBaseUrl: e.target.value })}
                    placeholder="https://wa.sizinserver.com"
                    className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Instance Adı
                  </label>
                  <input
                    type="text"
                    value={gateway.evolutionInstance || ""}
                    onChange={(e) => setGateway({ ...gateway, evolutionInstance: e.target.value })}
                    placeholder="ayvelin"
                    className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">API Key</label>
                  <div className="relative flex items-center">
                    <input
                      type={showSecret ? "text" : "password"}
                      value={gateway.evolutionApiKey || ""}
                      onChange={(e) => setGateway({ ...gateway, evolutionApiKey: e.target.value })}
                      placeholder="API Key..."
                      className="w-full px-3.5 pr-10 py-2.5 rounded-xl font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      className="absolute right-2.5 p-1 text-slate-400"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {gateway.provider === "meta_cloud" && (
              <>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Phone Number ID
                  </label>
                  <input
                    type="text"
                    value={gateway.metaPhoneNumberId || ""}
                    onChange={(e) => setGateway({ ...gateway, metaPhoneNumberId: e.target.value })}
                    placeholder="Məs: 109876543210987"
                    className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Permanent Access Token
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type={showSecret ? "text" : "password"}
                      value={gateway.metaAccessToken || ""}
                      onChange={(e) => setGateway({ ...gateway, metaAccessToken: e.target.value })}
                      placeholder="EAA..."
                      className="w-full px-3.5 pr-10 py-2.5 rounded-xl font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      className="absolute right-2.5 p-1 text-slate-400"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">
                    Mesaj Rejimi
                  </label>
                  <select
                    value={gateway.metaMode || "template"}
                    onChange={(e) =>
                      setGateway({ ...gateway, metaMode: e.target.value as "template" | "text" })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#1f2225] border border-slate-200 dark:border-[#2a2d31]"
                  >
                    <option value="template">Təsdiqlənmiş Şablon (Template)</option>
                    <option value="text">Sərbəst Mətn (24 saatlıq sessiya)</option>
                  </select>
                </div>
                {gateway.metaMode !== "text" && (
                  <>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-slate-500">
                        Template Adı
                      </label>
                      <input
                        type="text"
                        value={gateway.metaTemplateName || ""}
                        onChange={(e) =>
                          setGateway({ ...gateway, metaTemplateName: e.target.value })
                        }
                        placeholder="ayvelin_endirim_2026"
                        className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-slate-500">
                        Dil Kodu
                      </label>
                      <input
                        type="text"
                        value={gateway.metaLanguageCode || "az"}
                        onChange={(e) =>
                          setGateway({ ...gateway, metaLanguageCode: e.target.value })
                        }
                        placeholder="az və ya en_US"
                        className="w-full px-3.5 py-2.5 rounded-xl font-mono"
                      />
                    </div>
                  </>
                )}
              </>
            )}

            <div className="md:col-span-2 flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="submit"
                disabled={savingGateway}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{savingGateway ? "Saxlanılır..." : "Yadda Saxla (Buludda)"}</span>
              </button>

              <button
                type="button"
                disabled={testingGateway}
                onClick={handleTestGateway}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#25282c] dark:hover:bg-[#2f3338] text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${testingGateway ? "animate-spin" : ""}`} />
                <span>{testingGateway ? "Yoxlanılır..." : "Bağlantını Yoxla"}</span>
              </button>
            </div>
          </form>

          {testResult && (
            <div
              className={`p-3.5 rounded-2xl border text-xs ${
                testResult.ok
                  ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                  : "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
              }`}
            >
              <div className="font-extrabold">{testResult.statusLabel}</div>
              <div className="text-[11px] mt-0.5">{testResult.detail}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
