import React, { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, Package, Clock, CheckCircle2, ArrowRight, X } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useData } from "../context/DataContext";

interface AlertItem {
  id: string;
  severity: "warning" | "danger" | "info";
  title: string;
  subtitle: string;
  route: string;
  kind: "stock" | "pending";
}

export default function NotificationCenter() {
  const { products, sales, settings } = useData();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);

  const alerts = useMemo<AlertItem[]>(() => {
    const list: AlertItem[] = [];
    const defaultThreshold = settings.lowStockThreshold || 5;

    // 1. Low / out-of-stock products
    for (const p of products) {
      const limit = typeof p.lowStockThreshold === "number" && p.lowStockThreshold > 0
        ? p.lowStockThreshold
        : defaultThreshold;
      if (p.stock <= limit) {
        list.push({
          id: `stock_${p.id}`,
          severity: p.stock <= 0 ? "danger" : "warning",
          title: p.stock <= 0 ? `Stok tükənib: ${p.name}` : `Aşağı stok: ${p.name}`,
          subtitle: `Mövcud qalıq: ${p.stock} ədəd (Limit: ${limit})`,
          route: `/products?q=${encodeURIComponent(p.SKU || p.name)}`,
          kind: "stock",
        });
      }
    }

    // 2. Overdue pending orders (> 24h)
    const now = Date.now();
    const overduePending = sales.filter((s) => {
      if (s.status !== "gözləyir") return false;
      const createdMs = new Date(s.createdAt).getTime();
      return !isNaN(createdMs) && now - createdMs > 24 * 60 * 60 * 1000;
    });

    if (overduePending.length > 0) {
      list.push({
        id: "overdue_pending_summary",
        severity: overduePending.length >= 5 ? "danger" : "warning",
        title: `${overduePending.length} sifariş 24 saatdan çoxdur gözləyir`,
        subtitle: `Ən köhnə: #${overduePending[overduePending.length - 1]?.orderNumber || ""} (${overduePending[overduePending.length - 1]?.customerName || ""})`,
        route: "/sales",
        kind: "pending",
      });
    }

    return list;
  }, [products, sales, settings.lowStockThreshold]);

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
        title="Ağıllı Bildiriş Mərkəzi"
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
                <Bell className="w-4 h-4 text-ink dark:text-lime" />
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Bildiriş Mərkəzi
                </span>
                {badgeCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
                    {badgeCount}
                  </span>
                )}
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
                    Hər şey qaydasındadır
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Aşağı stok və ya 24 saatdan çox gecikən sifariş yoxdur.
                  </p>
                </div>
              ) : (
                alerts.map((item) => (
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
                        item.severity === "danger"
                          ? "bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400"
                          : "bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {item.kind === "stock" ? (
                        <Package className="w-4 h-4" />
                      ) : (
                        <Clock className="w-4 h-4" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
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
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
