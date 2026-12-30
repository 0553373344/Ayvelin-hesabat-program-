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
import { sendTelegramFormattedHtml } from "../utils/telegramService";
import { printOrShareHtmlDocument } from "../utils/nativeExport";

const AGENT_ENABLED_STORAGE_KEY = "ayvelin_enabled_agents_v1";

const AGENT_META: Record<
  AgentId,
  { icon: React.ComponentType<{ className?: string }>; accent: string }
> = {
  executive: { icon: ShieldCheck, accent: "from-slate-900 to-slate-800" },
  sales: { icon: ShoppingCart, accent: "from-emerald-600 to-teal-600" },
  expenses: { icon: ArrowDownCircle, accent: "from-rose-600 to-orange-600" },
  customers: { icon: Users, accent: "from-indigo-600 to-violet-600" },
  inventory: { icon: Package, accent: "from-amber-600 to-orange-500" },
  couriers: { icon: Bike, accent: "from-sky-600 to-blue-600" },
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
    if (raw) {
      return { ...defaults, ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return defaults;
}

export default function MonitoringAgentsView() {
  const { sales, expenses, customers, products, couriers, stockTransfers, settings, addToast } = useData();
  const navigate = useNavigate();

  const [period, setPeriod] = useState<AgentPeriod>("month");
  const [selectedAgentId, setSelectedAgentId] = useState<AgentId>("executive");
  const [enabledAgents, setEnabledAgents] = useState<Record<AgentId, boolean>>(() => loadEnabledAgents());
  const [sendingTgId, setSendingTgId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastRefreshTick, setLastRefreshTick] = useState(0);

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

  const activeReport: AgentReport =
    reportBundle.allReports.find((r) => r.id === selectedAgentId) || reportBundle.executive;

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

  const handleSendToTelegram = async (report: AgentReport) => {
    if (sendingTgId) return;
    setSendingTgId(report.id);
    try {
      const html = buildAgentTelegramHtml(report, settings.businessName || "Ayvelin");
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
        `Tam Çox-Agentli Hesabat (${reportBundle.executive.periodLabel})`
      );
      if (res.success) {
        addToast({
          type: "success",
          title: "Tam Hesabat Göndərildi",
          content: `Bütün aktiv agentlərin (${activeSubAgents.length + 1}) hesabatı Telegram-a göndərildi ✓`,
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
      addToast({
        type: "success",
        title: "Kopyalandı",
        content: `${report.name} mətni kopyalandı.`,
      });
    } catch {
      addToast({
        type: "warning",
        title: "Kopyalama",
        content: "Kopyalama icazəsi alınmadı.",
      });
    }
  };

  const handleShareWhatsApp = (report: AgentReport) => {
    const plain = buildAgentPlainText(report, settings.businessName || "Ayvelin");
    window.open(`https://wa.me/?text=${encodeURIComponent(plain)}`, "_blank", "noopener,noreferrer");
  };

  const handleExportHtml = async (report: AgentReport) => {
    const html = buildAgentPrintableHtml(report, settings.businessName || "Ayvelin");
    const safeSlug = `${report.id}_hesabat_${period}`;
    try {
      await printOrShareHtmlDocument(html, report.name, `${safeSlug}.html`);
    } catch {
      addToast({
        type: "error",
        title: "Paylaşım Xətası",
        content: "Hesabat sənədi paylaşıla bilmədi.",
      });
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
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 text-lime text-[11px] font-bold">
            <Bot className="w-3.5 h-3.5" />
            <span>6 Avtonom Nəzarət & Hesabat Agenti</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Ağıllı Nəzarət Agentləri Mərkəzi
          </h1>
          <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
            Satışlar, xərclər, müştərilər, anbar stoku və kuryer əməliyyatları real vaxtda analiz olunur. Bütün agentlər serversiz birbaşa cihazınızda işləyir və hesabatları Telegram/WhatsApp-a göndərir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLastRefreshTick((t) => t + 1)}
            className="h-10 px-3.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
            title="Bütün agentləri yenidən yoxla"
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
            {sendingTgId === "all" ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>Tam Hesabatı Telegram-a Göndər</span>
          </button>
        </div>
      </div>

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

        <button
          type="button"
          onClick={() => navigate("/ai-analyst")}
          className="text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-ink dark:hover:text-lime flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#17191b] border border-slate-200/70 dark:border-[#2a2d31]"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>AI Söhbət Köməkçisi</span>
        </button>
      </div>

      {/* Agent Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {reportBundle.allReports.map((agent) => {
          const Icon = AGENT_META[agent.id].icon;
          const isSelected = selectedAgentId === agent.id;
          const isEnabled = enabledAgents[agent.id] !== false;
          const critCount = agent.findings.filter((f) => f.severity === "critical").length;
          const warnCount = agent.findings.filter((f) => f.severity === "warning").length;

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
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      {agent.name}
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

              {/* Health bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  {statusPill(agent.status, agent.score)}
                  <div className="flex items-center gap-1.5 text-[10px] font-bold">
                    {critCount > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">🚨 {critCount}</span>
                    )}
                    {warnCount > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">⚠️ {warnCount}</span>
                    )}
                    {critCount === 0 && warnCount === 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">✓ Stabil</span>
                    )}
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

      {/* Detailed Selected Agent Report */}
      <div className="bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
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
              {sendingTgId === activeReport.id ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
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
              <span>Sənəd / Çap</span>
            </button>

            <button
              type="button"
              onClick={() => handleCopyReport(activeReport)}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#25282c] hover:bg-slate-200 dark:hover:bg-[#2f3338] text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5"
            >
              {copiedId === activeReport.id ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedId === activeReport.id ? "Kopyalandı" : "Kopyala"}</span>
            </button>
          </div>
        </div>

        {/* Summary Box */}
        <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-[#1f2225] border border-slate-100 dark:border-[#2a2d31] p-4 rounded-2xl leading-relaxed">
          {activeReport.summary}
        </p>

        {/* KPI Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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

        {/* Findings & Recommendations */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Nəzarət Nəticələri və Tövsiyələr ({activeReport.findings.length})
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
                      className="px-2.5 py-1.5 rounded-xl bg-white/80 dark:bg-black/30 text-[11px] font-bold shrink-0 flex items-center gap-1 hover:bg-white dark:hover:bg-black/50"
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

        {/* Breakdown Table */}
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
  );
}
