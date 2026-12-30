import React, { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, AlertOctagon, AlertTriangle, CheckCircle2, ArrowRight, X, Bot } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useData } from "../context/DataContext";
import { runAllMonitoringAgents } from "../utils/agentEngine";

export default function NotificationCenter() {
  const { products, sales, expenses, customers, couriers, stockTransfers, settings } = useData();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);

  const { alerts, overallScore } = useMemo(() => {
    const bundle = runAllMonitoringAgents({
      sales,
      expenses,
      customers,
      products,
      couriers,
      stockTransfers,
      settings,
      period: "month",
    });

    const items = bundle.agents.flatMap((agent) =>
      agent.findings
        .filter((f) => f.severity === "critical" || f.severity === "warning")
        .map((f) => ({
          id: `${agent.id}_${f.id}`,
          agentName: agent.shortName,
          severity: f.severity,
          title: f.title,
          subtitle: f.detail,
          route: f.route || agent.route,
        }))
    );

    items.sort((a, b) => (a.severity === "critical" ? 0 : 1) - (b.severity === "critical" ? 0 : 1));
    return { alerts: items, overallScore: bundle.executive.score };
  }, [products, sales, expenses, customers, couriers, stockTransfers, settings]);

  const badgeCount = alerts.length;

  return (
    <div className="relative shrink-0">
      {isOpen && (
        <div
          className="fixed inset-0 z-40"
          onClick={() => setIsOpen(false)}
        />
      )}

      <button
        type="button"
        aria-label="Bildirişlər"
        title="Agent Bildiriş Mərkəzi"
        onClick={() => setIsOpen((v) => !v)}
        className="relative z-40 w-10 h-10 flex items-center justify-center bg-white dark:bg-[#17191b] rounded-full text-ink dark:text-slate-100 shadow-xs active:scale-95 transition-transform"
      >
        <Bell className="w-[18px] h-[18px]" />
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow-sm">
            {badgeCount > 9 ? "9+" : badgeCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.14 }}
            className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] bg-white dark:bg-[#17191b] border border-slate-200 dark:border-[#2a2d31] rounded-2xl shadow-2xl z-50 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-100 dark:border-[#2a2d31] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-ink dark:text-lime" />
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Agent Bildirişləri
                </span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-[#25282c] text-slate-600 dark:text-slate-300 font-mono">
                  {overallScore}/100
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-[#25282c]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-[#2a2d31]">
              {alerts.length === 0 ? (
                <div className="p-6 text-center flex flex-col items-center gap-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Bütün agentlər sakitdir
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Satış, xərc, müştəri, anbar və kuryer üzrə kritik xəbərdarlıq yoxdur.
                  </p>
                </div>
              ) : (
                alerts.slice(0, 12).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      navigate(item.route);
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-[#1f2225] transition-colors flex items-start gap-3"
                  >
                    <div
                      className={`p-2 rounded-xl shrink-0 ${
                        item.severity === "critical"
                          ? "bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400"
                          : "bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {item.severity === "critical" ? (
                        <AlertOctagon className="w-4 h-4" />
                      ) : (
                        <AlertTriangle className="w-4 h-4" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#25282c] text-slate-500 dark:text-slate-400">
                          {item.agentName}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 mt-0.5 line-clamp-2">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                        {item.subtitle}
                      </p>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
                  </button>
                ))
              )}
            </div>

            <div className="p-2.5 border-t border-slate-100 dark:border-[#2a2d31] bg-slate-50/70 dark:bg-[#1f2225]">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  navigate("/agents");
                }}
                className="w-full py-2 px-3 rounded-xl bg-ink dark:bg-lime text-white dark:text-ink font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Bütün Agent Hesabatlarına Bax</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
