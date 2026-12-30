import React, { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bot,
  ShoppingCart,
  ArrowDownCircle,
  Users,
  Package,
  Bike,
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  Info,
  Send,
  Share2,
  Copy,
  Check,
  RefreshCw,
  ArrowRight,
  Power,
  MessageCircle,
  Sparkles,
  Wrench,
  Zap,
  KeyRound,
  Brain,
  History,
  Eye,
  EyeOff,
} from "lucide-react";
import { useData } from "../context/DataContext";
import {
  AgentId,
  AgentPeriod,
  AgentReport,
  runAllMonitoringAgents,
  buildAgentTelegramHtml,
  buildAgentPlainText,
  buildAgentPrintableHtml,
} from "../utils/agentEngine";
import {
  AgentActionProposal,
  AgentActionExecutionResult,
  detectExecutableAgentActions,
  executeAgentTool,
} from "../utils/aiAgentTools";
import {
  AiAgentAnalysisResponse,
  AiAgentChatMessage,
  getLocalGeminiApiKey,
  setLocalGeminiApiKey,
  runAiAgentReasoning,
} from "../utils/aiAgentBrain";
import { sendTelegramFormattedHtml } from "../utils/telegramService";
import { printOrShareHtmlDocument } from "../utils/nativeExport";

const AGENT_ENABLED_STORAGE_KEY = "ayvelin_enabled_agents_v1";

const AGENT_META: Record<
  AgentId,
  {
    icon: React.ComponentType<{ className?: string }>;
    accent: string;
    quickPrompts: string[];
  }
> = {
  executive: {
    icon: ShieldCheck,
    accent: "from-slate-900 to-slate-800",
    quickPrompts: [
      "Biznesdə ən təcili 3 problemi tap və həll et",
      "Bu ayın mənfəətini artırmaq üçün konkret plan ver",
      "Bütün baza xətalarını yoxla və təmizlə",
    ],
  },
  sales: {
    icon: ShoppingCart,
    accent: "from-emerald-600 to-teal-600",
    quickPrompts: [
      "Gecikən və ləğv olunan sifarişlərin səbəbini analiz et",
      "Telegram-a getməyən sifarişləri sinxronlaşdır",
      "Satışları artırmaq üçün 3 günlük aksiya planı yaz",
    ],
  },
  expenses: {
    icon: ArrowDownCircle,
    accent: "from-rose-600 to-orange-600",
    quickPrompts: [
      "Xərclər harada şişib və necə qənaət edək?",
      "Dublikat və çatdırılma xərclərini yoxla və düzəlt",
      "Mənfəət marjamızı 10% necə yüksəldə bilərik?",
    ],
  },
  customers: {
    icon: Users,
    accent: "from-indigo-600 to-violet-600",
    quickPrompts: [
      "Dublikat müştəriləri tap və birləşdir",
      "Yatmış VIP müştərilər üçün WhatsApp kampaniya mətni yaz",
      "Müştəri statistika və VIP statuslarını yenilə",
    ],
  },
  inventory: {
    icon: Package,
    accent: "from-amber-600 to-orange-500",
    quickPrompts: [
      "Hansı məhsullar tezliklə bitəcək və nə qədər sifariş verək?",
      "Aşağı stoklu məhsulların qalığını bərpa et",
      "Hərəkətsiz malları satmaq üçün paket təklifi hazırla",
    ],
  },
  couriers: {
    icon: Bike,
    accent: "from-sky-600 to-blue-600",
    quickPrompts: [
      "Kuryersiz gözləyən sifarişləri həll et",
      "Columba.az depo qalığını və kuryer balansını analiz et",
      "Kuryer çatdırılma xərclərini necə azalda bilərik?",
    ],
  },
};

const PERIOD_OPTIONS: { id: AgentPeriod; label: string }[] = [
  { id: "today", label: "Bu gün" },
  { id: "7d", label: "Son 7 gün" },
  { id: "month", label: "Bu ay" },
  { id: "prev_month", label: "Ötən ay" },
  { id: "all", label: "Bütün dövr" },
];

function loadEnabledAgents(): Record<AgentId, boolean> {
  const defaults: Record<AgentId, boolean> = {
    executive: true,
    sales: true,
    expenses: true,
    customers: true,
    inventory: true,
    couriers: true,
  };
  try {
    const raw = localStorage.getItem(AGENT_ENABLED_STORAGE_KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return defaults;
}

export default function MonitoringAgentsView() {
  const { sales, expenses, customers, products, couriers, stockTransfers, settings, saveSettings, addToast } = useData();
  const navigate = useNavigate();

  const [period, setPeriod] = useState<AgentPeriod>("month");
  const [selectedAgentId, setSelectedAgentId] = useState<AgentId>("executive");
  const [enabledAgents, setEnabledAgents] = useState<Record<AgentId, boolean>>(() => loadEnabledAgents());
  const [sendingTgId, setSendingTgId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastRefreshTick, setLastRefreshTick] = useState(0);

  // Gemini API Key config UI
  const [showKeyBox, setShowKeyBox] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState(() => settings.geminiApiKey || getLocalGeminiApiKey());
  const [showKeyText, setShowKeyText] = useState(false);
  const [savingKey, setSavingKey] = useState(false);

  // Deep AI Analysis state (per agent)
  const [aiAnalyses, setAiAnalyses] = useState<Partial<Record<AgentId, AiAgentAnalysisResponse>>>({});
  const [analyzingAgentId, setAnalyzingAgentId] = useState<AgentId | null>(null);

  // Interactive AI Chat state (per agent)
  const [chatByAgent, setChatByAgent] = useState<Partial<Record<AgentId, AiAgentChatMessage[]>>>({});
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  // Auto-Fix Tool Execution state
  const [executingToolId, setExecutingToolId] = useState<string | null>(null);
  const [solvingAll, setSolvingAll] = useState(false);
  const [executionLogs, setExecutionLogs] = useState<AgentActionExecutionResult[]>([]);

  const hasGeminiKey = Boolean((settings.geminiApiKey || "").trim() || getLocalGeminiApiKey());

  const reportBundle = useMemo(() => {
    void lastRefreshTick;
    return runAllMonitoringAgents({
      sales,
      expenses,
      customers,
      products,
      couriers,
      stockTransfers,
      settings,
      period,
    });
  }, [sales, expenses, customers, products, couriers, stockTransfers, settings, period, lastRefreshTick]);

  const toolCtx = useMemo(
    () => ({ sales, expenses, customers, products, couriers, settings }),
    [sales, expenses, customers, products, couriers, settings]
  );

  const allProposals = useMemo(() => detectExecutableAgentActions(toolCtx, "executive"), [toolCtx]);
  const activeProposals = useMemo(
    () => detectExecutableAgentActions(toolCtx, selectedAgentId),
    [toolCtx, selectedAgentId]
  );

  const activeReport: AgentReport =
    reportBundle.allReports.find((r) => r.id === selectedAgentId) || reportBundle.executive;
  const activeAiAnalysis = aiAnalyses[selectedAgentId] || null;
  const activeChatMessages = chatByAgent[selectedAgentId] || [];

  const toggleAgentEnabled = (id: AgentId) => {
    if (id === "executive") return;
    setEnabledAgents((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(AGENT_ENABLED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSaveGeminiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKey(true);
    try {
      const clean = geminiKeyInput.trim();
      setLocalGeminiApiKey(clean);
      await saveSettings({ ...settings, geminiApiKey: clean });
      setShowKeyBox(false);
      addToast({
        type: "success",
        title: "Gemini AI Açarı Saxlanıldı",
        content: clean
          ? "Bütün 6 AI Agent artıq birbaşa Gemini AI ilə işləyəcək ✓"
          : "Açar təmizləndi. Agentlər lokal analitik rejimdə davam edəcək.",
      });
    } catch (err: any) {
      addToast({
        type: "error",
        title: "Saxlama Xətası",
        content: err?.message || "API açarı yadda saxlanılmadı.",
      });
    } finally {
      setSavingKey(false);
    }
  };

  const handleRunDeepAiAnalysis = async () => {
    if (analyzingAgentId) return;
    setAnalyzingAgentId(selectedAgentId);
    try {
      const res = await runAiAgentReasoning({
        report: activeReport,
        allReports: reportBundle.allReports,
        availableActions: activeProposals,
        businessName: settings.businessName || "Ayvelin",
        settingsGeminiKey: settings.geminiApiKey,
      });
      setAiAnalyses((prev) => ({ ...prev, [selectedAgentId]: res }));
      addToast({
        type: "success",
        title: `${activeReport.shortName} AI Analizi Hazırdır`,
        content:
          res.mode === "smart_local"
            ? "Lokal AI mühərriki ilə diaqnoz və həll planı hazırlandı."
            : `Gemini AI (${res.modelUsed || "AI"}) dərin analizi tamamladı ✓`,
      });
    } finally {
      setAnalyzingAgentId(null);
    }
  };

  const handleSendAgentChat = async (customText?: string) => {
    const query = (customText ?? chatInput).trim();
    if (!query || chatLoading) return;

    const userMsg: AiAgentChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: query,
      timestamp: new Date().toLocaleTimeString("az-AZ", { hour: "2-digit", minute: "2-digit" }),
    };

    const currentHistory = [...activeChatMessages, userMsg];
    setChatByAgent((prev) => ({ ...prev, [selectedAgentId]: currentHistory }));
    if (!customText) setChatInput("");
    setChatLoading(true);

    try {
      const res = await runAiAgentReasoning({
        report: activeReport,
        allReports: reportBundle.allReports,
        availableActions: activeProposals,
        businessName: settings.businessName || "Ayvelin",
        settingsGeminiKey: settings.geminiApiKey,
        userQuestion: query,
        history: currentHistory,
      });

      const formattedParts = [
        res.diagnosis,
        res.actionPlan.length > 0 ? `\nHəll Planı:\n${res.actionPlan.map((s) => `• ${s}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const agentMsg: AiAgentChatMessage = {
        id: `a_${Date.now()}`,
        role: "agent",
        text: formattedParts,
        recommendedTools: res.recommendedToolNames,
        mode: res.mode,
        timestamp: new Date().toLocaleTimeString("az-AZ", { hour: "2-digit", minute: "2-digit" }),
      };

      setChatByAgent((prev) => ({
        ...prev,
        [selectedAgentId]: [...currentHistory, agentMsg],
      }));
      setAiAnalyses((prev) => ({ ...prev, [selectedAgentId]: res }));
    } finally {
      setChatLoading(false);
    }
  };

  const handleExecuteProposal = async (proposal: AgentActionProposal) => {
    if (executingToolId || solvingAll) return;
    if (proposal.risk === "medium") {
      const ok = window.confirm(
        `AI Agent icra təsdiqi:\n\n"${proposal.title}"\n\n${proposal.description}\n\nDavam edilsin?`
      );
      if (!ok) return;
    }

    setExecutingToolId(proposal.id);
    try {
      const result = await executeAgentTool(proposal, toolCtx);
      setExecutionLogs((prev) => [result, ...prev].slice(0, 20));
      addToast({
        type: result.success ? "success" : "error",
        title: result.success ? "AI Agent Problemi Həll Etdi ✓" : "İcra Xətası",
        content: result.summary,
      });
      setLastRefreshTick((t) => t + 1);
    } finally {
      setExecutingToolId(null);
    }
  };

  const handleAutoSolveAll = async () => {
    if (solvingAll || activeProposals.length === 0) return;
    const safeTargets = activeProposals.filter((a) => a.risk === "low");
    const targetList = safeTargets.length > 0 ? safeTargets : activeProposals;

    const ok = window.confirm(
      `${activeReport.name} aşağıdakı ${targetList.length} problemi avtomatik həll edəcək:\n\n` +
        targetList.map((a, i) => `${i + 1}. ${a.title}`).join("\n") +
        `\n\nAvtomatik icraya başlanılsın?`
    );
    if (!ok) return;

    setSolvingAll(true);
    let successCount = 0;
    try {
      for (const prop of targetList) {
        setExecutingToolId(prop.id);
        const res = await executeAgentTool(prop, toolCtx);
        setExecutionLogs((prev) => [res, ...prev].slice(0, 20));
        if (res.success) successCount++;
      }
      addToast({
        type: "success",
        title: "Avtomatik Həll Tamamlandı",
        content: `${successCount}/${targetList.length} problem AI Agent tərəfindən uğurla həll edildi ✓`,
      });
      setLastRefreshTick((t) => t + 1);
    } finally {
      setExecutingToolId(null);
      setSolvingAll(false);
    }
  };

  const handleSendToTelegram = async (report: AgentReport) => {
    if (sendingTgId) return;
    setSendingTgId(report.id);
    try {
      let html = buildAgentTelegramHtml(report, settings.businessName || "Ayvelin");
      const aiNote = aiAnalyses[report.id];
      if (aiNote) {
        html += `\n\n🧠 <b>AI Diaqnoz:</b> ${aiNote.diagnosis}`;
      }
      const res = await sendTelegramFormattedHtml(html, `${report.name} (${report.periodLabel})`);
      if (res.success) {
        addToast({
          type: "success",
          title: "Telegram Hesabatı Göndərildi",
          content: `${report.name} hesabatı Telegram qrupuna göndərildi ✓`,
        });
      } else {
        addToast({
          type: "error",
          title: "Telegram Xətası",
          content: res.error || "Hesabat göndərilə bilmədi.",
        });
      }
    } finally {
      setSendingTgId(null);
    }
  };

  const handleSendAllToTelegram = async () => {
    if (sendingTgId) return;
    setSendingTgId("all");
    try {
      const activeSubAgents = reportBundle.agents.filter((a) => enabledAgents[a.id] !== false);
      const combined = [reportBundle.executive, ...activeSubAgents]
        .map((r) => buildAgentTelegramHtml(r, settings.businessName || "Ayvelin"))
        .join("\n\n━━━━━━━━━━━━━━━━━━\n\n");
      const res = await sendTelegramFormattedHtml(
        combined,
        `Tam Çox-Agentli AI Hesabat (${reportBundle.executive.periodLabel})`
      );
      if (res.success) {
        addToast({
          type: "success",
          title: "Tam Hesabat Göndərildi",
          content: `Bütün aktiv AI agentlərin (${activeSubAgents.length + 1}) hesabatı Telegram-a göndərildi ✓`,
        });
      } else {
        addToast({
          type: "error",
          title: "Telegram Xətası",
          content: res.error || "Tam hesabat göndərilə bilmədi.",
        });
      }
    } finally {
      setSendingTgId(null);
    }
  };

  const handleCopyReport = async (report: AgentReport) => {
    const plain = buildAgentPlainText(report, settings.businessName || "Ayvelin");
    try {
      await navigator.clipboard.writeText(plain);
      setCopiedId(report.id);
      setTimeout(() => setCopiedId(null), 2000);
      addToast({ type: "success", title: "Kopyalandı", content: `${report.name} mətni kopyalandı.` });
    } catch {
      addToast({ type: "warning", title: "Kopyalama", content: "Kopyalama icazəsi alınmadı." });
    }
  };

  const handleShareWhatsApp = (report: AgentReport) => {
    const plain = buildAgentPlainText(report, settings.businessName || "Ayvelin");
    window.open(`https://wa.me/?text=${encodeURIComponent(plain)}`, "_blank", "noopener,noreferrer");
  };

  const handleExportHtml = async (report: AgentReport) => {
    const html = buildAgentPrintableHtml(report, settings.businessName || "Ayvelin");
    try {
      await printOrShareHtmlDocument(html, report.name, `${report.id}_ai_hesabat_${period}.html`);
    } catch {
      addToast({ type: "error", title: "Paylaşım Xətası", content: "Hesabat sənədi paylaşıla bilmədi." });
    }
  };

  const statusPill = (status: AgentReport["status"], score: number) => {
    if (status === "healthy") {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50">
          {score}/100 • Sağlam
        </span>
      );
    }
    if (status === "attention") {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50">
          {score}/100 • Diqqət
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/50">
        {score}/100 • Kritik
      </span>
    );
  };

  const ActiveIcon = AGENT_META[activeReport.id].icon;

  return (
    <div className="space-y-5 pb-6">
      {/* Top Hero Banner */}
      <div className="card-ink p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 text-lime text-[11px] font-bold">
              <Brain className="w-3.5 h-3.5" />
              <span>6 Avtonom AI Agent • Analiz & Problem Həlli</span>
            </span>
            <button
              type="button"
              onClick={() => setShowKeyBox((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                hasGeminiKey
                  ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                  : "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
              }`}
            >
              <KeyRound className="w-3 h-3" />
              <span>{hasGeminiKey ? "Gemini AI Aktivdir" : "Gemini AI Açarı Əlavə Et"}</span>
            </button>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            AI Nəzarət və Problem Həlli Agentləri
          </h1>
          <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
            Hər agent öz bölməsini (Satışlar, Xərclər, Müştərilər, Anbar, Kuryer) Gemini AI ilə dərindən analiz edir, kök səbəbləri tapır və aşkarlanan problemləri bir toxunuşla birbaşa bazada həll edir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLastRefreshTick((t) => t + 1)}
            className="h-10 px-3.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Yenilə</span>
          </button>

          <button
            type="button"
            onClick={handleSendAllToTelegram}
            disabled={sendingTgId !== null}
            className="h-10 px-4 rounded-2xl bg-lime text-ink hover:bg-lime-soft text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-transform disabled:opacity-50"
          >
            {sendingTgId === "all" ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>Tam Hesabatı Telegram-a Göndər</span>
          </button>
        </div>
      </div>

      {/* Collapsible Gemini API Key Config Box */}
      {showKeyBox && (
        <form
          onSubmit={handleSaveGeminiKey}
          className="bg-white dark:bg-[#17191b] border border-indigo-200 dark:border-lime/30 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-indigo-600 dark:text-lime" />
                <span>Gemini AI API Açarı (Birbaşa Telefon & Veb Üçün)</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Pulsuz açarınızı <b>aistudio.google.com/apikey</b> ünvanından alıb bura daxil edin. Açar olmadan da agentlər bütün lokal analiz və avtomatik həll alətlərini icra edir.
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 flex items-center">
              <input
                type={showKeyText ? "text" : "password"}
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full px-3.5 pr-10 py-2.5 rounded-xl text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setShowKeyText((v) => !v)}
                className="absolute right-2.5 p-1 text-slate-400"
              >
                {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="submit"
              disabled={savingKey}
              className="px-5 py-2.5 rounded-xl bg-ink dark:bg-lime text-white dark:text-ink font-bold text-xs shrink-0 disabled:opacity-50"
            >
              {savingKey ? "Saxlanılır..." : "Yadda Saxla"}
            </button>
          </div>
        </form>
      )}

      {/* Period Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPeriod(opt.id)}
              className={`px-3.5 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                period === opt.id
                  ? "bg-ink dark:bg-lime text-white dark:text-ink shadow-xs"
                  : "bg-white dark:bg-[#17191b] text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-[#2a2d31]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs font-bold">
          {allProposals.length > 0 && (
            <span className="px-3 py-1.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/40 flex items-center gap-1">
              <Zap className="w-3.5 h-3.5" />
              <span>{allProposals.length} avtomatik həll hazırdır</span>
            </span>
          )}
        </div>
      </div>

      {/* 6 AI Agent Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {reportBundle.allReports.map((agent) => {
          const Icon = AGENT_META[agent.id].icon;
          const isSelected = selectedAgentId === agent.id;
          const isEnabled = enabledAgents[agent.id] !== false;
          const critCount = agent.findings.filter((f) => f.severity === "critical").length;
          const warnCount = agent.findings.filter((f) => f.severity === "warning").length;
          const fixCount = detectExecutableAgentActions(toolCtx, agent.id).length;

          return (
            <div
              key={agent.id}
              onClick={() => setSelectedAgentId(agent.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") setSelectedAgentId(agent.id);
              }}
              className={`p-4 rounded-3xl border transition-all cursor-pointer flex flex-col gap-3 ${
                isSelected
                  ? "bg-white dark:bg-[#17191b] border-ink dark:border-lime ring-2 ring-ink/10 dark:ring-lime/25 shadow-md"
                  : "bg-white dark:bg-[#17191b] border-slate-200/70 dark:border-[#2a2d31] hover:border-slate-300 dark:hover:border-slate-600 shadow-xs"
              } ${!isEnabled ? "opacity-55" : ""}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-2xl bg-gradient-to-br ${AGENT_META[agent.id].accent} text-white flex items-center justify-center shrink-0 shadow-xs`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1">
                      <span>{agent.name}</span>
                      <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                    </h3>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 line-clamp-1">
                      {agent.role}
                    </p>
                  </div>
                </div>

                {agent.id !== "executive" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleAgentEnabled(agent.id);
                    }}
                    title={isEnabled ? "Agenti söndür" : "Agenti aktiv et"}
                    className={`p-1.5 rounded-xl border transition-colors shrink-0 ${
                      isEnabled
                        ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50"
                        : "bg-slate-100 dark:bg-[#25282c] text-slate-400 border-slate-200 dark:border-[#2a2d31]"
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  {statusPill(agent.status, agent.score)}
                  <div className="flex items-center gap-1.5 text-[10px] font-bold">
                    {fixCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-lime/15 text-indigo-700 dark:text-lime">
                        ⚡ {fixCount} həll
                      </span>
                    )}
                    {critCount > 0 && <span className="text-rose-600 dark:text-rose-400">🚨 {critCount}</span>}
                    {warnCount > 0 && <span className="text-amber-600 dark:text-amber-400">⚠️ {warnCount}</span>}
                  </div>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-[#25282c] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      agent.status === "healthy"
                        ? "bg-emerald-500"
                        : agent.status === "attention"
                        ? "bg-amber-500"
                        : "bg-rose-500"
                    }`}
                    style={{ width: `${agent.score}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ACTIVE AI AGENT WORKSPACE */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT COLUMN: AI Brain Analysis + Interactive Problem-Solving Chat */}
        <div className="xl:col-span-5 space-y-4">
          {/* AI Deep Diagnosis + Chat Panel */}
          <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-ink dark:bg-lime text-lime dark:text-ink">
                  <Brain className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {activeReport.shortName} AI Beyni
                  </h3>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Sual verin, kök səbəbi öyrənin və ya həll əmri verin
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRunDeepAiAnalysis}
                disabled={analyzingAgentId !== null}
                className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                {analyzingAgentId === selectedAgentId ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>AI Analiz Et</span>
              </button>
            </div>

            {/* Structured AI Diagnosis Result */}
            {activeAiAnalysis && (
              <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-[#1f2225] border border-indigo-200/60 dark:border-lime/25 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    {activeAiAnalysis.headline}
                  </span>
                  <span className="text-[9px] font-mono uppercase px-2 py-0.5 rounded-full bg-white dark:bg-[#25282c] text-indigo-700 dark:text-lime shrink-0">
                    {activeAiAnalysis.mode === "smart_local" ? "Lokal AI" : activeAiAnalysis.modelUsed || "Gemini AI"}
                  </span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {activeAiAnalysis.diagnosis}
                </p>

                {activeAiAnalysis.rootCauses.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      Kök Səbəblər:
                    </div>
                    <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                      {activeAiAnalysis.rootCauses.map((rc, idx) => (
                        <li key={idx}>• {rc}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeAiAnalysis.actionPlan.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      AI Həll Planı:
                    </div>
                    <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                      {activeAiAnalysis.actionPlan.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Quick Prompt Chips */}
            <div className="flex flex-wrap gap-1.5">
              {AGENT_META[selectedAgentId].quickPrompts.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={chatLoading}
                  onClick={() => handleSendAgentChat(qp)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#25282c] hover:bg-slate-200 dark:hover:bg-[#2f3338] text-[11px] font-semibold text-slate-700 dark:text-slate-200 text-left transition-colors"
                >
                  ✨ {qp}
                </button>
              ))}
            </div>

            {/* Chat Feed */}
            {activeChatMessages.length > 0 && (
              <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
                {activeChatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`p-3 rounded-2xl text-xs leading-relaxed space-y-2 ${
                      msg.role === "user"
                        ? "bg-ink dark:bg-lime text-white dark:text-ink ml-8"
                        : "bg-slate-50 dark:bg-[#1f2225] border border-slate-200/70 dark:border-[#2a2d31] text-slate-800 dark:text-slate-100 mr-4"
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                    {msg.role === "agent" && msg.recommendedTools && msg.recommendedTools.length > 0 && (
                      <div className="pt-1.5 border-t border-slate-200/70 dark:border-[#2a2d31] flex flex-wrap gap-1.5">
                        {msg.recommendedTools.map((toolName) => {
                          const prop = allProposals.find((p) => p.tool === toolName);
                          if (!prop) return null;
                          return (
                            <button
                              key={prop.id}
                              type="button"
                              disabled={executingToolId !== null || solvingAll}
                              onClick={() => handleExecuteProposal(prop)}
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                            >
                              {executingToolId === prop.id ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <Wrench className="w-3 h-3" />
                              )}
                              <span>İcra Et: {prop.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="text-[9px] opacity-60 text-right font-mono">{msg.timestamp}</div>
                  </div>
                ))}
                {chatLoading && (
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1f2225] text-xs text-slate-500 flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>AI Agent düşünür və həll hazırlayır...</span>
                  </div>
                )}
              </div>
            )}

            {/* Chat Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendAgentChat();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`${activeReport.shortName} AI Agentinə sual və ya əmr yazın...`}
                className="flex-1 px-3.5 py-2.5 rounded-2xl text-xs"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatInput.trim()}
                className="h-10 px-4 rounded-2xl bg-ink dark:bg-lime text-white dark:text-ink font-bold text-xs flex items-center gap-1.5 disabled:opacity-40 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Göndər</span>
              </button>
            </form>
          </div>

          {/* AUTO-SOLVE ACTION QUEUE */}
          <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 shadow-sm space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                  <Wrench className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Avtomatik Problem Həlli ({activeProposals.length})
                  </h3>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    AI Agent bu problemləri birbaşa bazada düzəldə bilir
                  </p>
                </div>
              </div>

              {activeProposals.length > 1 && (
                <button
                  type="button"
                  disabled={solvingAll || executingToolId !== null}
                  onClick={handleAutoSolveAll}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                >
                  {solvingAll ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                  <span>Hamısını Həll Et</span>
                </button>
              )}
            </div>

            {activeProposals.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/60 dark:border-emerald-800/40 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Bu agent üçün avtomatik düzəliş tələb edən baza xətası tapılmadı!</span>
              </div>
            ) : (
              <div className="space-y-2">
                {activeProposals.map((prop) => (
                  <div
                    key={prop.id}
                    className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-200/70 dark:border-[#2a2d31] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          {prop.title}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-indigo-50 dark:bg-[#25282c] text-indigo-700 dark:text-lime">
                          {prop.impactLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {prop.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={executingToolId !== null || solvingAll}
                      onClick={() => handleExecuteProposal(prop)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 active:scale-95 transition-transform"
                    >
                      {executingToolId === prop.id ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wrench className="w-3.5 h-3.5" />
                      )}
                      <span>Həll Et</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Execution Audit Log */}
            {executionLogs.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-[#2a2d31] space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <History className="w-3 h-3" />
                  <span>Son İcra Edilən Həllər</span>
                </div>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {executionLogs.map((log, idx) => (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-xl text-[11px] border ${
                        log.success
                          ? "bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200/60 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-200"
                          : "bg-rose-50/60 dark:bg-rose-950/20 border-rose-200/60 dark:border-rose-900/40 text-rose-800 dark:text-rose-200"
                      }`}
                    >
                      <div className="font-bold">{log.success ? "✓" : "✗"} {log.summary}</div>
                      <div className="text-[9px] opacity-70 font-mono mt-0.5">
                        {new Date(log.executedAt).toLocaleTimeString("az-AZ")}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Full Live Metrics, Findings & Shareable Report */}
        <div className="xl:col-span-7 bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
          {/* Report Header + Actions */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-[#2a2d31]">
            <div className="flex items-center gap-3">
              <div
                className={`w-12 h-12 rounded-2xl bg-gradient-to-br ${AGENT_META[activeReport.id].accent} text-white flex items-center justify-center shrink-0 shadow-sm`}
              >
                <ActiveIcon className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                    {activeReport.name}
                  </h2>
                  {statusPill(activeReport.status, activeReport.score)}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Dövr: <b>{activeReport.periodLabel}</b> • Yenilənmə:{" "}
                  {new Date(activeReport.generatedAt).toLocaleTimeString("az-AZ", { hour: "2-digit", minute: "2-digit" })}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleSendToTelegram(activeReport)}
                disabled={sendingTgId !== null}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {sendingTgId === activeReport.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Telegram</span>
              </button>

              <button
                type="button"
                onClick={() => handleShareWhatsApp(activeReport)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </button>

              <button
                type="button"
                onClick={() => handleExportHtml(activeReport)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#25282c] hover:bg-slate-200 dark:hover:bg-[#2f3338] text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Sənəd</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyReport(activeReport)}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#25282c] hover:bg-slate-200 dark:hover:bg-[#2f3338] text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5"
              >
                {copiedId === activeReport.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-[#1f2225] border border-slate-100 dark:border-[#2a2d31] p-4 rounded-2xl leading-relaxed">
            {activeReport.summary}
          </p>

          {/* KPI Grid */}
          <div className="grid grid-cols-2 gap-3">
            {activeReport.metrics.map((m, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#1f2225] border border-slate-100 dark:border-[#2a2d31] space-y-1"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {m.label}
                </div>
                <div
                  className={`text-base sm:text-lg font-extrabold font-mono ${
                    m.tone === "positive"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : m.tone === "danger"
                      ? "text-rose-600 dark:text-rose-400"
                      : m.tone === "warning"
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-slate-900 dark:text-slate-100"
                  }`}
                >
                  {m.value}
                </div>
                {m.subtext && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {m.subtext}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Findings */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Aşkarlanan Məqamlar ({activeReport.findings.length})
              </h3>
              <button
                type="button"
                onClick={() => navigate(activeReport.route)}
                className="text-xs font-bold text-indigo-600 dark:text-lime flex items-center gap-1 hover:underline"
              >
                <span>Bölməyə Keç</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2">
              {activeReport.findings.map((f) => {
                const Icon =
                  f.severity === "critical"
                    ? AlertOctagon
                    : f.severity === "warning"
                    ? AlertTriangle
                    : f.severity === "ok"
                    ? CheckCircle2
                    : Info;

                const style =
                  f.severity === "critical"
                    ? "bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-200"
                    : f.severity === "warning"
                    ? "bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-200"
                    : f.severity === "ok"
                    ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200"
                    : "bg-sky-50/80 dark:bg-sky-950/30 border-sky-200 dark:border-sky-900/60 text-sky-800 dark:text-sky-200";

                return (
                  <div
                    key={f.id}
                    className={`p-3.5 rounded-2xl border flex items-start justify-between gap-3 ${style}`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-1">
                        <div className="text-xs font-bold">{f.title}</div>
                        <div className="text-[11px] opacity-90 leading-relaxed">{f.detail}</div>
                        {f.recommendation && (
                          <div className="text-[11px] font-medium opacity-80 italic">
                            💡 Tövsiyə: {f.recommendation}
                          </div>
                        )}
                      </div>
                    </div>
                    {f.route && (
                      <button
                        type="button"
                        onClick={() => navigate(f.route!)}
                        className="px-2.5 py-1.5 rounded-xl bg-white/80 dark:bg-black/30 text-[11px] font-bold shrink-0 flex items-center gap-1"
                      >
                        <span>Bax</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Breakdown */}
          {activeReport.breakdownRows && activeReport.breakdownRows.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-[#2a2d31]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {activeReport.breakdownTitle || "Təfərrüat"}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-[#2a2d31] border border-slate-100 dark:border-[#2a2d31] rounded-2xl overflow-hidden">
                {activeReport.breakdownRows.map((row, i) => (
                  <div
                    key={i}
                    className="px-4 py-3 flex items-center justify-between gap-3 bg-white dark:bg-[#17191b] hover:bg-slate-50 dark:hover:bg-[#1f2225] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {row.label}
                      </div>
                      {row.secondary && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {row.secondary}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-extrabold font-mono text-slate-900 dark:text-slate-100">
                        {row.value}
                      </span>
                      {row.badge && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            row.tone === "positive"
                              ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                              : row.tone === "danger"
                              ? "bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300"
                              : row.tone === "warning"
                              ? "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                              : "bg-slate-100 dark:bg-[#25282c] text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {row.badge}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
