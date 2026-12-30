import React, { useEffect, useState } from "react";
import {
  RefreshCw,
  Package,
  Truck,
  CheckCircle2,
  AlertTriangle,
  Eye,
  EyeOff,
  Save,
  Calendar,
  ExternalLink,
  Warehouse,
  Sparkles,
} from "lucide-react";
import { useData } from "../context/DataContext";
import { ColumbaDateFilterMode, getBakuTodayYMDString } from "../utils/columbaParser";
import { ColumbaSyncReport, syncColumbaToFirestore } from "../utils/columbaService";
import { formatCurrency } from "../utils/xlsEngine";

interface ColumbaSyncPanelProps {
  compact?: boolean;
  onSyncComplete?: (report: ColumbaSyncReport) => void;
}

export default function ColumbaSyncPanel({ compact = false, onSyncComplete }: ColumbaSyncPanelProps) {
  const {
    sales,
    products,
    customers,
    couriers,
    settings,
    saveSettings,
    updateSaleStatus,
    addToast,
  } = useData();

  const [email, setEmail] = useState(settings.columbaEmail || "");
  const [password, setPassword] = useState(settings.columbaPassword || "");
  const [showPassword, setShowPassword] = useState(false);
  const [autoSync, setAutoSync] = useState(Boolean(settings.columbaAutoSync));
  const [syncStockToProducts, setSyncStockToProducts] = useState(
    Boolean(settings.columbaSyncStockToProducts)
  );
  const [dateFilter, setDateFilter] = useState<ColumbaDateFilterMode>(
    settings.columbaDateFilter || "today_all"
  );
  const [targetYMD, setTargetYMD] = useState(() => getBakuTodayYMDString());

  const [savingCreds, setSavingCreds] = useState(false);
  const [syncingMode, setSyncingMode] = useState<"full" | "stock" | null>(null);
  const [report, setReport] = useState<ColumbaSyncReport | null>(null);

  useEffect(() => {
    if (settings.columbaEmail !== undefined) setEmail(settings.columbaEmail || "");
    if (settings.columbaPassword !== undefined) setPassword(settings.columbaPassword || "");
    if (settings.columbaAutoSync !== undefined) setAutoSync(Boolean(settings.columbaAutoSync));
    if (settings.columbaSyncStockToProducts !== undefined) {
      setSyncStockToProducts(Boolean(settings.columbaSyncStockToProducts));
    }
    if (settings.columbaDateFilter) setDateFilter(settings.columbaDateFilter);
  }, [
    settings.columbaEmail,
    settings.columbaPassword,
    settings.columbaAutoSync,
    settings.columbaSyncStockToProducts,
    settings.columbaDateFilter,
  ]);

  const columbaCourier = couriers.find(
    (c) => c.id === "columba_az" || c.isDepotBased === true || c.name.toLowerCase().includes("columba")
  );

  const handleSaveConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingCreds(true);
    try {
      await saveSettings({
        ...settings,
        columbaEmail: email.trim(),
        columbaPassword: password,
        columbaAutoSync: autoSync,
        columbaSyncStockToProducts: syncStockToProducts,
        columbaDateFilter: dateFilter,
      });
      addToast({
        type: "success",
        title: "Columba.az Ayarları Saxlanıldı",
        content: "Giriş məlumatları və sinxronizasiya seçimləri Firestore buluduna qeyd olundu.",
      });
    } catch (err: any) {
      addToast({
        type: "error",
        title: "Saxlama Xətası",
        content: err?.message || "Ayarlar saxlanmadı.",
      });
    } finally {
      setSavingCreds(false);
    }
  };

  const runSync = async (mode: "full" | "stock") => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      addToast({
        type: "warning",
        title: "Giriş Məlumatı Çatışmır",
        content: "Zəhmət olmasa Columba.az sifarişçi email və şifrəsini daxil edin.",
      });
      return;
    }

    setSyncingMode(mode);
    try {
      // Persist latest settings if changed
      if (
        trimmedEmail !== (settings.columbaEmail || "") ||
        password !== (settings.columbaPassword || "") ||
        autoSync !== Boolean(settings.columbaAutoSync) ||
        syncStockToProducts !== Boolean(settings.columbaSyncStockToProducts) ||
        dateFilter !== (settings.columbaDateFilter || "today_all")
      ) {
        await saveSettings({
          ...settings,
          columbaEmail: trimmedEmail,
          columbaPassword: password,
          columbaAutoSync: autoSync,
          columbaSyncStockToProducts: syncStockToProducts,
          columbaDateFilter: dateFilter,
        });
      }

      const result = await syncColumbaToFirestore({
        email: trimmedEmail,
        password,
        dateFilter,
        targetYMD,
        syncOrders: mode === "full",
        syncStock: true,
        syncStockToProducts,
        sales,
        products,
        customers,
        couriers,
        settings,
        updateSaleStatus,
      });

      setReport(result);
      onSyncComplete?.(result);

      if (result.ok) {
        const orderMsg =
          mode === "full"
            ? `${result.ordersAdded} yeni sifariş əlavə edildi, ${result.ordersUpdated} yeniləndi. `
            : "";
        addToast({
          type: "success",
          title: "Columba.az Sinxronizasiya Tamamlandı",
          content: `${orderMsg}Anbar stoku: ${result.totalWarehouseStock} ədəd.`,
        });
      } else {
        addToast({
          type: "error",
          title: "Columba.az Xətası",
          content: result.error || "Sinxronizasiya uğursuz oldu.",
        });
      }
    } catch (err: any) {
      addToast({
        type: "error",
        title: "Columba.az Xətası",
        content: err?.message || "Gözlənilməz xəta baş verdi.",
      });
    } finally {
      setSyncingMode(null);
    }
  };

  return (
    <div
      className={`bg-white dark:bg-[#17191b] rounded-3xl border border-slate-100 dark:border-slate-800 shadow-sm ${
        compact ? "p-4 space-y-4" : "p-5 sm:p-6 space-y-5"
      }`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-2xl border border-amber-100 dark:border-amber-500/20">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm sm:text-base">
                Columba.az Sifarişçi Paneli İnteqrasiyası
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                Canlı Sinxronizasiya
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Columba.az sifarişlərini bütün məlumatları ilə satış qeydinə köçürür və anbar stokunu canlı göstərir.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-center">
          {columbaCourier && (
            <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-1.5">
              <Warehouse className="w-3.5 h-3.5 text-amber-500" />
              <span className="text-slate-500 dark:text-slate-400">Anbar:</span>
              <strong className="font-mono text-slate-800 dark:text-white">
                {columbaCourier.stock_quantity ?? 0} ədəd
              </strong>
            </div>
          )}
          <a
            href="https://columba.az/sifarisci"
            target="_blank"
            rel="noopener noreferrer"
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors"
            title="Columba.az Sifarişçi Panelini Aç"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>

      {/* Credentials & Options Form */}
      <form onSubmit={handleSaveConfig} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              Sifarişçi Email (Login)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nümunə@columba.az"
              autoComplete="username"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              Şifrə
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
                className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                aria-label={showPassword ? "Şifrəni gizlət" : "Şifrəni göstər"}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* Date & Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              Sinxronizasiya Rejimi
            </label>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as ColumbaDateFilterMode)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-amber-500"
            >
              <option value="today_all">Cari tarixin hamısı (Yaradılan + Çatdırılan)</option>
              <option value="today_created">Yalnız seçilmiş tarixdə yaradılanlar</option>
              <option value="recent">Son 15 sifariş (Tarixdən asılı olmayaraq)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
              Tarix (Bakı vaxtı)
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                value={targetYMD}
                onChange={(e) => setTargetYMD(e.target.value)}
                disabled={dateFilter === "recent"}
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 outline-none focus:border-amber-500 disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {/* Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
              className="mt-0.5 rounded text-amber-600 focus:ring-0"
            />
            <div className="text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200 block">
                Avtomatik sinxronizasiya (5 dəq.)
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Proqram açıq olduqda yeni Columba sifarişlərini və stoku avtomatik yeniləyir.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={syncStockToProducts}
              onChange={(e) => setSyncStockToProducts(e.target.checked)}
              className="mt-0.5 rounded text-amber-600 focus:ring-0"
            />
            <div className="text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200 block">
                Məhsul stokunu Columba anbarı ilə eyniləşdir
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Aktiv olduqda Məhsullar bölməsindəki əsas stok sayı da birbaşa Columba.az sayına bərabər olur.
              </span>
            </div>
          </label>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={syncingMode !== null}
            onClick={() => runSync("full")}
            className="flex-1 sm:flex-none px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-extrabold transition-all active:scale-95 flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${syncingMode === "full" ? "animate-spin" : ""}`} />
            {syncingMode === "full"
              ? "Sinxronizasiya edilir..."
              : "Sifarişləri və Anbarı Sinxronlaşdır"}
          </button>

          <button
            type="button"
            disabled={syncingMode !== null}
            onClick={() => runSync("stock")}
            className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            <Package className={`w-4 h-4 text-amber-500 ${syncingMode === "stock" ? "animate-spin" : ""}`} />
            {syncingMode === "stock" ? "Yenilənir..." : "Yalnız Anbar Stoku"}
          </button>

          <button
            type="submit"
            disabled={savingCreds}
            className="px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {savingCreds ? "Saxlanılır..." : "Yadda Saxla"}
          </button>
        </div>

        {settings.columbaLastSyncAt && (
          <p className="text-[10px] text-slate-400 font-mono">
            Son sinxronizasiya:{" "}
            {new Date(settings.columbaLastSyncAt).toLocaleString("az-AZ", {
              timeZone: "Asia/Baku",
            })}
          </p>
        )}
      </form>

      {/* Sync Report */}
      {report && (
        <div
          className={`rounded-2xl p-4 border space-y-3 ${
            report.ok
              ? "bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50"
              : "bg-rose-50/80 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800/50"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              {report.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span
                className={`text-xs font-bold ${
                  report.ok
                    ? "text-emerald-800 dark:text-emerald-300"
                    : "text-rose-800 dark:text-rose-300"
                }`}
              >
                {report.ok
                  ? `Columba.az sinxronizasiyası uğurludur (${report.mode === "direct" ? "Birbaşa Mobil" : "Server"})`
                  : report.error || "Xəta baş verdi"}
              </span>
            </div>
          </div>

          {report.ok && (
            <>
              {/* Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 border border-emerald-100 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Anbar Stoku</span>
                  <strong className="text-sm font-black font-mono text-amber-600 dark:text-amber-400">
                    {report.totalWarehouseStock} ədəd
                  </strong>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 border border-emerald-100 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Yeni Sifariş</span>
                  <strong className="text-sm font-black font-mono text-emerald-600">
                    +{report.ordersAdded}
                  </strong>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 border border-emerald-100 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Status Yeniləndi</span>
                  <strong className="text-sm font-black font-mono text-indigo-600">
                    {report.ordersUpdated}
                  </strong>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 border border-emerald-100 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Artıq Mövcud</span>
                  <strong className="text-sm font-black font-mono text-slate-600 dark:text-slate-300">
                    {report.ordersSkipped}
                  </strong>
                </div>
              </div>

              {/* Warehouse Products Table */}
              {report.products.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    Columba.az Anbar Məhsulları
                  </h4>
                  <div className="space-y-1">
                    {report.products.map((cp) => (
                      <div
                        key={cp.id}
                        className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-100 dark:border-slate-800 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-slate-800 dark:text-slate-100 truncate block">
                            {cp.name}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {cp.systemCode} • {formatCurrency(cp.price)}
                          </span>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono font-extrabold text-xs shrink-0">
                          {cp.stock} ədəd
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Matched Orders Preview */}
              {report.details.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    Tapılan Sifarişlər ({report.details.length})
                  </h4>
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                    {report.details.map((o) => (
                      <div
                        key={o.id}
                        className="bg-white dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-100 dark:border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                              {o.orderNo}
                            </span>
                            <span className="font-bold text-slate-800 dark:text-slate-100">
                              {o.buyerName}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {o.buyerPhone}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {o.items.length > 0
                              ? o.items.map((i) => `${i.name} ×${i.qty}`).join(", ")
                              : "Məhsul"}
                            {o.region ? ` • ${o.region}` : ""}
                            {o.createdDateStr ? ` • ${o.createdDateStr}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-extrabold text-slate-800 dark:text-slate-100">
                            {formatCurrency(o.totalAmount)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${
                              o.mappedStatus === "çatdırılıb"
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                                : o.mappedStatus === "ləğv edilib"
                                ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                                : "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
                            }`}
                          >
                            {o.mappedStatus}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
