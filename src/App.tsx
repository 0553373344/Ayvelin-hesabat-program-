import React, { useState, useEffect, Suspense, useRef } from "react";
import { HashRouter as Router, useNavigate, useLocation } from "react-router-dom";
import { DataProvider, useData } from "./context/DataContext";
import ProfileMenu from "./components/ProfileMenu";
import BottomNavBar from "./components/BottomNavBar";
import GlobalSearchBar from "./components/GlobalSearchBar";
import AllSectionsPopover from "./components/AllSectionsPopover";
import NotificationCenter from "./components/NotificationCenter";
import AppLockOverlay from "./components/AppLockOverlay";
import { isAppPinEnabled } from "./utils/appLock";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { discoverBackendUrlFromFirestore } from "./utils/apiConfig";
import { hideSplashScreen, registerAndroidBackHandler } from "./utils/androidBridge";

// Lazy-loaded views for instant initial load & code-splitting
const DashboardView = React.lazy(() => import("./components/DashboardView"));
const SalesView = React.lazy(() => import("./components/SalesView"));
const ProductsView = React.lazy(() => import("./components/ProductsView"));
const CustomersView = React.lazy(() => import("./components/CustomersView"));
const CouriersView = React.lazy(() => import("./components/CouriersView"));
const CourierAnalyticsView = React.lazy(() => import("./components/CourierAnalyticsView"));
const ExpensesView = React.lazy(() => import("./components/ExpensesView"));
const StatisticsView = React.lazy(() => import("./components/StatisticsView"));
const ManagerPanelView = React.lazy(() => import("./components/ManagerPanelView"));
const SettingsView = React.lazy(() => import("./components/SettingsView"));
const AiAnalystView = React.lazy(() => import("./components/AiAnalystView"));
const SalesAuditView = React.lazy(() => import("./components/SalesAuditView"));
const LoyaltyProgramView = React.lazy(() => import("./components/LoyaltyProgramView"));
const BlacklistView = React.lazy(() => import("./components/BlacklistView"));
const MonitoringAgentsView = React.lazy(() => import("./components/MonitoringAgentsView"));
const WhatsAppCenterView = React.lazy(() => import("./components/WhatsAppCenterView"));

import { 
  Building2, 
  Menu, 
  X, 
  Home, 
  ShoppingCart, 
  Package, 
  Users, 
  Bike, 
  TrendingUp, 
  ArrowDownCircle, 
  BarChart4, 
  Map, 
  Search, 
  Ticket, 
  Gift,
  Bell, 
  Sliders, 
  Settings,
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  Clock,
  Plus,
  Sparkles,
  CreditCard,
  ClipboardList,
  ShoppingBag,
  User,
  AlertTriangle,
  ShieldAlert,
  Bot,
  MessageCircle
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

import { useTheme } from "./context/ThemeContext";

// Live Online / Offline Cloud Database connection indicator
const NetworkStatusBadge = React.memo(function NetworkStatusBadge() {
  const [isOnline, setIsOnline] = useState(() => typeof navigator !== "undefined" ? navigator.onLine : true);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return (
    <div 
      className={`h-10 px-2.5 lg:px-3 rounded-full flex items-center gap-1.5 text-[11px] font-semibold select-none bg-white dark:bg-[#17191b] shrink-0 ${isOnline ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}
      title={
        isOnline
          ? "🟢 Online Baza: Firebase Firestore bulud serveri ilə birbaşa əlaqədədir. Daxil edilən bütün sifariş, müştəri və məhsul qeydləri dərhal online buluda yazılır və digər cihazlarla sinxronlaşdırılır."
          : "🟡 Oflayn Rejim: İnternet bağlantısı yoxdur. Qeydlər yerli cihazınızda saxlanılır və internet bərpa olunan kimi avtomatik online bulud bazasına köçürüləcək."
      }
    >
      <span className="relative flex h-2 w-2">
        {isOnline && (
          <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
        )}
        <span className={`relative inline-flex rounded-full h-2 w-2 ${isOnline ? "bg-emerald-500" : "bg-amber-500"}`}></span>
      </span>
      <span className="hidden lg:inline font-mono tracking-tight">{isOnline ? "Online Baza" : "Oflayn"}</span>
    </div>
  );
});

// Isolated Digital Clock prevents MainAppShell from re-rendering every 1 second
const HeaderClock = React.memo(function HeaderClock() {
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="bg-white dark:bg-[#17191b] h-10 px-3.5 rounded-full hidden xl:flex items-center gap-2 text-[11px] shrink-0">
      <Clock className="w-3.5 h-3.5 text-ink dark:text-slate-200" />
      <span className="text-ink dark:text-slate-200 font-medium whitespace-nowrap">
        {currentTime.toLocaleTimeString("az-AZ", { hour12: false })}{" - "}
        {currentTime.toLocaleDateString("az-AZ", { day: "2-digit", month: "long", year: "numeric" })}
      </span>
    </div>
  );
});

// View component map for instant preserved tab switching
const viewComponents: Record<string, React.LazyExoticComponent<React.ComponentType<any>>> = {
  dashboard: DashboardView,
  agents: MonitoringAgentsView,
  whatsapp: WhatsAppCenterView,
  "ai-analyst": AiAnalystView,
  sales: SalesView,
  "sales-audit": SalesAuditView,
  products: ProductsView,
  customers: CustomersView,
  blacklist: BlacklistView,
  loyalty: LoyaltyProgramView,
  delivery: CouriersView,
  "courier-analytics": CourierAnalyticsView,
  expenses: ExpensesView,
  statistics: StatisticsView,
  manager: ManagerPanelView,
  settings: SettingsView
};

const viewImports: Record<string, () => Promise<any>> = {
  dashboard: () => import("./components/DashboardView"),
  agents: () => import("./components/MonitoringAgentsView"),
  whatsapp: () => import("./components/WhatsAppCenterView"),
  "ai-analyst": () => import("./components/AiAnalystView"),
  sales: () => import("./components/SalesView"),
  "sales-audit": () => import("./components/SalesAuditView"),
  products: () => import("./components/ProductsView"),
  customers: () => import("./components/CustomersView"),
  blacklist: () => import("./components/BlacklistView"),
  loyalty: () => import("./components/LoyaltyProgramView"),
  delivery: () => import("./components/CouriersView"),
  "courier-analytics": () => import("./components/CourierAnalyticsView"),
  expenses: () => import("./components/ExpensesView"),
  statistics: () => import("./components/StatisticsView"),
  manager: () => import("./components/ManagerPanelView"),
  settings: () => import("./components/SettingsView")
};

function MainAppShell() {
  const {
    settings,
    sales,
    products,
    customers,
    couriers,
    updateSaleStatus,
    isNewOrderOpen,
    setIsNewOrderOpen,
    addToast,
  } = useData();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();

  const [isMobileOrTablet, setIsMobileOrTablet] = useState(false);
  const [isLocked, setIsLocked] = useState(() => isAppPinEnabled());
  const backgroundedAtRef = useRef<number | null>(null);

  // Keep latest snapshots in refs for Columba background auto-sync
  const columbaCtxRef = useRef({ sales, products, customers, couriers, settings, updateSaleStatus });
  columbaCtxRef.current = { sales, products, customers, couriers, settings, updateSaleStatus };

  useEffect(() => {
    if (!settings.columbaAutoSync || !settings.columbaEmail || !settings.columbaPassword) {
      return;
    }
    let cancelled = false;
    let running = false;

    const triggerSilentSync = async () => {
      if (cancelled || running) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      running = true;
      try {
        const { syncColumbaToFirestore } = await import("./utils/columbaService");
        const snap = columbaCtxRef.current;
        const res = await syncColumbaToFirestore({
          email: snap.settings.columbaEmail || "",
          password: snap.settings.columbaPassword || "",
          dateFilter: snap.settings.columbaDateFilter || "today_all",
          syncOrders: true,
          syncStock: true,
          syncStockToProducts: Boolean(snap.settings.columbaSyncStockToProducts),
          sales: snap.sales,
          products: snap.products,
          customers: snap.customers,
          couriers: snap.couriers,
          settings: snap.settings,
          updateSaleStatus: snap.updateSaleStatus,
        });
        if (!cancelled && res.ok && (res.ordersAdded > 0 || res.ordersUpdated > 0)) {
          addToast({
            type: "info",
            title: "Columba.az Avto-Sinxronizasiya",
            content: `${res.ordersAdded} yeni sifariş əlavə edildi, ${res.ordersUpdated} yeniləndi. Anbar: ${res.totalWarehouseStock} ədəd.`,
          });
        }
      } catch (err) {
        console.debug("[Columba AutoSync] Background sync skipped:", err);
      } finally {
        running = false;
      }
    };

    const initialTimer = setTimeout(triggerSilentSync, 8000);
    const interval = setInterval(triggerSilentSync, 5 * 60 * 1000);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [settings.columbaAutoSync, settings.columbaEmail, settings.columbaPassword]);

  useEffect(() => {
    const onLockNow = () => {
      if (isAppPinEnabled()) {
        setIsLocked(true);
      }
    };
    window.addEventListener("ayvelin-lock-now", onLockNow);

    let handlePromise: Promise<{ remove: () => Promise<void> }> | null = null;
    if (Capacitor.isNativePlatform()) {
      handlePromise = CapApp.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) {
          backgroundedAtRef.current = Date.now();
        } else if (isAppPinEnabled() && backgroundedAtRef.current) {
          if (Date.now() - backgroundedAtRef.current > 60 * 1000) {
            setIsLocked(true);
          }
          backgroundedAtRef.current = null;
        }
      });
    }

    return () => {
      window.removeEventListener("ayvelin-lock-now", onLockNow);
      if (handlePromise) {
        handlePromise.then((h) => h.remove()).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    const handleResize = () => {
      setIsMobileOrTablet(window.innerWidth < 1024);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Tabs layout registries - soldan sağa məntiqi ardıcıllıqla sıralanmış
  const tabRegistry = [
    { id: "dashboard", label: "Dashboard", category: "Biznes", icon: Home },
    { id: "agents", label: "Nəzarət Agentləri", category: "Biznes", icon: Bot },
    { id: "whatsapp", label: "WhatsApp Mesajlar", category: "Biznes", icon: MessageCircle },
    { id: "sales", label: "Satışlar (Sifarişlər)", category: "Biznes", icon: ShoppingCart },
    { id: "products", label: "Anbar Məhsulları", category: "Biznes", icon: Package },
    { id: "customers", label: "Müştəri Portfeli", category: "Biznes", icon: Users },
    { id: "delivery", label: "Çatdırılma", category: "Kuryer", icon: Bike },
    { id: "courier-analytics", label: "Kuryer Analitikası", category: "Kuryer", icon: TrendingUp },
    { id: "expenses", label: "Xərclər və İtirilənlər", category: "Maliyyə", icon: ArrowDownCircle },
    { id: "statistics", label: "Maliyyə Statistika", category: "Maliyyə", icon: BarChart4 },
    { id: "sales-audit", label: "Sifariş Auditi", category: "Biznes", icon: AlertTriangle },
    { id: "loyalty", label: "Loyallıq Proqramı", category: "Biznes", icon: Gift },
    { id: "blacklist", label: "Qara Siyahı (Blacklist)", category: "Biznes", icon: ShieldAlert },
    { id: "ai-analyst", label: "Ağıllı Köməkçi (AI)", category: "Biznes", icon: Sparkles },
    { id: "manager", label: "Menencer Ayarları", category: "Sistem", icon: Sliders },
    { id: "settings", label: "Səlahiyyətli İdarəetmə", category: "Sistem", icon: Settings }
  ];

  // Derive activeTab from router's pathname
  const rawPath = location.pathname.substring(1);
  const activeTab = tabRegistry.some(t => t.id === rawPath) ? rawPath : "dashboard";

  useEffect(() => {
    void discoverBackendUrlFromFirestore();
    void hideSplashScreen();
  }, []);

  useEffect(() => {
    return registerAndroidBackHandler(
      () => {
        if (activeTab !== "dashboard") {
          const histIdx = typeof window !== "undefined" ? (window.history.state?.idx ?? 0) : 0;
          if (histIdx > 0) {
            navigate(-1);
          } else {
            navigate("/dashboard", { replace: true });
          }
          return true;
        }
        return false;
      },
      () => {
        addToast({
          type: "info",
          title: "Tətbiqdən Çıxış",
          content: "Çıxmaq üçün geri düyməsinə yenidən basın."
        });
      }
    );
  }, [activeTab, navigate, addToast]);

  useEffect(() => {
    if (location.pathname === "/" || location.pathname === "") {
      navigate("/dashboard", { replace: true });
    }
  }, [location.pathname, navigate]);

  // Auto-scroll the active tab into view in the top navigation bar
  const navScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (navScrollRef.current) {
      const activeEl = navScrollRef.current.querySelector<HTMLElement>('[data-active="true"]');
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    }
  }, [activeTab]);

  const activeItem = tabRegistry.find(t => t.id === activeTab);
  const ActiveIcon = activeItem?.icon;

  return (
    <div
      className="h-dvh w-full bg-canvas text-ink flex overflow-hidden font-sans select-none antialiased"
      style={{
        paddingTop: "var(--app-safe-top)",
        paddingLeft: "var(--app-safe-left)",
        paddingRight: "var(--app-safe-right)",
      }}
    >
      <div className="flex-1 flex flex-col h-full overflow-hidden w-full">

        {/* Header */}
        <header className="h-16 flex items-center justify-between px-2.5 sm:px-6 z-20 shrink-0 gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate("/dashboard")}
            className="flex items-center gap-2 shrink-0 text-left"
            title="Ana səhifə"
          >
            <div className="w-10 h-10 bg-ink rounded-2xl flex items-center justify-center font-semibold text-lime overflow-hidden shrink-0 text-sm">
              {settings.logoUrl ? (
                <img src={settings.logoUrl} alt="Logo" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                (settings.businessName || "Ayvel").slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="hidden md:flex flex-col leading-tight">
              <span className="text-[11px] text-slate-500">Salam,</span>
              <span className="text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap">
                {ActiveIcon && <ActiveIcon className="w-4 h-4 shrink-0" />}
                <span className="max-w-[140px] truncate">{activeItem?.label || "Dashboard"}</span>
              </span>
            </div>
          </button>

          <div className="flex-1 min-w-0 max-w-xs md:max-w-md mx-0.5 sm:mx-3">
            <GlobalSearchBar />
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <AllSectionsPopover />
            <NotificationCenter />
            <button
              type="button"
              aria-label="Mövzunu dəyiş"
              onClick={toggleTheme}
              title="Mövzunu dəyiş"
              className="w-10 h-10 flex items-center justify-center bg-white dark:bg-[#17191b] rounded-full text-ink dark:text-slate-100 shadow-xs shrink-0"
            >
              {theme === "light" ? <Moon className="w-[18px] h-[18px]" /> : <Sun className="w-[18px] h-[18px]" />}
            </button>
            <NetworkStatusBadge />
            <HeaderClock />
            <ProfileMenu onNavigate={(tabId) => navigate("/" + tabId)} />
          </div>
        </header>

        {/* Section chips */}
        <nav
          aria-label="Əsas Bölmələr"
          className="px-3 sm:px-6 pb-3 flex items-center z-10 shrink-0 overflow-x-auto scrollbar-none"
        >
          <div ref={navScrollRef} className="flex items-center gap-2 shrink-0">
            {tabRegistry.map((tab) => {
              const isActive = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-active={isActive}
                  onPointerEnter={() => viewImports[tab.id]?.()}
                  onClick={() => { if (!isActive) navigate("/" + tab.id); }}
                  className="chip whitespace-nowrap shrink-0 active:scale-95 transition-transform"
                  title={tab.label}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? "text-lime dark:text-ink" : ""}`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Active view */}
        <main
          className="flex-1 overflow-y-auto px-3 sm:px-6 pb-[calc(6.5rem+var(--app-safe-bottom))] lg:pb-[calc(2rem+var(--app-safe-bottom))]"
          style={{ scrollPaddingBottom: "calc(6rem + var(--app-safe-bottom))" }}
        >
          <Suspense
            fallback={
              <div className="flex flex-col items-center justify-center min-h-[300px] w-full text-slate-500 gap-3 py-16">
                <div className="w-7 h-7 border-[3px] border-ink dark:border-slate-600 border-t-lime rounded-full animate-spin" />
                <span className="text-xs font-medium">Yüklənir...</span>
              </div>
            }
          >
            {(() => {
              const ActiveComponent = viewComponents[activeTab] || DashboardView;
              return (
                <div key={activeTab} className="w-full">
                  <ActiveComponent />
                </div>
              );
            })()}
          </Suspense>
        </main>

        <BottomNavBar />
      </div>

      <DataProviderToastPortal />

      {isLocked && (
        <AppLockOverlay
          businessName={settings.businessName || "Ayvelin"}
          logoUrl={settings.logoUrl}
          onUnlock={() => setIsLocked(false)}
        />
      )}
    </div>
  );
}

// Microsubcomponent linking global toasts to context logs
function DataProviderToastPortal() {
  const { toasts, removeToast } = useData();

  return (
    <div
      className="fixed bottom-24 lg:bottom-4 right-3 left-3 sm:left-auto sm:right-4 z-50 pointer-events-none space-y-2 flex flex-col items-end"
      style={{
        marginBottom: "var(--app-safe-bottom)",
        marginRight: "var(--app-safe-right)",
      }}
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9, y: -10 }}
            transition={{ type: "spring", damping: 15, stiffness: 200 }}
            className="pointer-events-auto w-full sm:w-auto max-w-[min(22rem,calc(100vw-1.5rem))] toast-item-neumorphic border border-slate-200/70 dark:border-[#2a2d31] p-3.5 sm:p-4 flex items-start gap-3 overflow-hidden"
          >
            <div className={`p-1.5 rounded-lg text-xs shrink-0 ${
              t.type === "error" ? "bg-rose-500/10 text-rose-500 border border-rose-500/20" :
              t.type === "warning" ? "bg-amber-500/10 text-amber-500 border border-amber-500/20" :
              t.type === "success" ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20" :
              "bg-indigo-500/10 text-indigo-500 border border-indigo-500/20"
            }`}>
              <Bell className="w-4 h-4" />
            </div>

            <div className="flex-1 min-w-0 space-y-1">
              <h5 className="font-bold text-xs break-words">{t.title}</h5>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed break-words [overflow-wrap:anywhere]">{t.content}</p>
            </div>

            <button 
              onClick={() => removeToast(t.id)}
              className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
              aria-label="Dismiss toast"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

import { ThemeProvider } from "./context/ThemeContext";

// Wrap complete app workspace in central context and router
export default function App() {
  return (
    <ThemeProvider>
      <Router>
        <DataProvider>
          <MainAppShell />
        </DataProvider>
      </Router>
    </ThemeProvider>
  );
}
