import React, { useState, useMemo } from "react";
import { Target, Send, Check, Edit2, TrendingUp, Clock, RefreshCw } from "lucide-react";
import { useData } from "../context/DataContext";
import { sendTelegramReportTest } from "../utils/telegramService";
import { formatToBakuYMD, getBakuTodayYMD } from "../utils/orderFormatter";

export default function DailyGoalWidget() {
  const { sales, settings, saveSettings, addToast } = useData();
  const [isEditingGoal, setIsEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState(String(settings.dailySalesGoal || 500));
  const [sendingReport, setSendingReport] = useState(false);

  const dailyGoal = settings.dailySalesGoal && settings.dailySalesGoal > 0 ? settings.dailySalesGoal : 500;

  const stats = useMemo(() => {
    const todayYMD = getBakuTodayYMD();
    let deliveredToday = 0;
    let deliveredCount = 0;
    let pendingCount = 0;
    let pendingPotential = 0;

    for (const s of sales) {
      if (s.status === "gözləyir") {
        pendingCount++;
        pendingPotential += Number(s.totalAmount) || 0;
      } else if (s.status === "çatdırılıb") {
        const refDate = s.deliveredAt || s.createdAt;
        if (formatToBakuYMD(refDate) === todayYMD) {
          deliveredToday += Number(s.totalAmount) || 0;
          deliveredCount++;
        }
      }
    }

    const percent = Math.min(100, Math.round((deliveredToday / dailyGoal) * 100));
    return { deliveredToday, deliveredCount, pendingCount, pendingPotential, percent };
  }, [sales, dailyGoal]);

  const handleSaveGoal = async () => {
    const num = Number(goalInput);
    if (!num || num <= 0) return;
    await saveSettings({ ...settings, dailySalesGoal: Math.round(num) });
    setIsEditingGoal(false);
    addToast({
      type: "success",
      title: "Gündəlik Hədəf Yeniləndi",
      content: `Yeni gündəlik satış hədəfi: ${Math.round(num)} ${settings.currency || "₼"}`,
    });
  };

  const handleSendDailyReport = async () => {
    if (sendingReport) return;
    setSendingReport(true);
    try {
      const res = await sendTelegramReportTest();
      if (res.success) {
        addToast({
          type: "success",
          title: "Telegram Hesabatı",
          content: "Günlük hesabat Telegram qrupuna uğurla göndərildi ✓",
        });
      } else {
        addToast({
          type: "error",
          title: "Telegram Xətası",
          content: res.error || "Hesabat göndərilə bilmədi.",
        });
      }
    } finally {
      setSendingReport(false);
    }
  };

  const currency = settings.currency || "₼";

  return (
    <div className="bg-white dark:bg-[#17191b] border border-slate-200/70 dark:border-[#2a2d31] rounded-3xl p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div className="flex-1 min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-lime text-ink flex items-center justify-center shrink-0">
              <Target className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                Gündəlik Satış Hədəfi
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                  {stats.percent}%
                </span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Bugün çatdırılan: <b className="text-slate-800 dark:text-slate-100">{stats.deliveredToday.toFixed(0)} {currency}</b> ({stats.deliveredCount} sifariş)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isEditingGoal ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void handleSaveGoal(); }}
                  className="w-24 px-2.5 py-1 text-xs font-mono rounded-lg"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleSaveGoal}
                  className="p-1.5 rounded-lg bg-ink dark:bg-lime text-white dark:text-ink"
                  title="Yadda saxla"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setGoalInput(String(dailyGoal));
                  setIsEditingGoal(true);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-[#25282c] text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#2f3338] transition-colors"
                title="Gündəlik hədəfi dəyiş"
              >
                <span>Hədəf: {dailyGoal} {currency}</span>
                <Edit2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-[#25282c] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-lime transition-all duration-500"
            style={{ width: `${stats.percent}%` }}
          />
        </div>
      </div>

      {/* Right side: Pending Potential + One-tap Telegram Report */}
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
        <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/40">
          <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <div className="leading-tight">
            <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              Gözləyən ({stats.pendingCount})
            </div>
            <div className="text-xs font-bold font-mono text-amber-900 dark:text-amber-100 flex items-center gap-1">
              <TrendingUp className="w-3 h-3" />
              {stats.pendingPotential.toFixed(0)} {currency}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSendDailyReport}
          disabled={sendingReport}
          className="h-10 px-4 rounded-2xl bg-ink dark:bg-lime text-white dark:text-ink font-bold text-xs flex items-center gap-1.5 shadow-sm active:scale-95 transition-transform disabled:opacity-50 whitespace-nowrap"
        >
          {sendingReport ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>Telegram Hesabat</span>
        </button>
      </div>
    </div>
  );
}
