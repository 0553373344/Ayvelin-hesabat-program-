import React, { useState, useEffect } from "react";
import { Lock, Delete, ShieldCheck } from "lucide-react";
import { verifyAppPin } from "../utils/appLock";

interface AppLockOverlayProps {
  businessName: string;
  logoUrl?: string;
  onUnlock: () => void;
}

export default function AppLockOverlay({ businessName, logoUrl, onUnlock }: AppLockOverlayProps) {
  const [digits, setDigits] = useState("");
  const [error, setError] = useState(false);
  const [checking, setChecking] = useState(false);

  const handleDigit = (d: string) => {
    if (checking || digits.length >= 4) return;
    setError(false);
    setDigits((prev) => prev + d);
  };

  const handleBackspace = () => {
    if (checking) return;
    setError(false);
    setDigits((prev) => prev.slice(0, -1));
  };

  useEffect(() => {
    if (digits.length === 4) {
      setChecking(true);
      verifyAppPin(digits)
        .then((ok) => {
          if (ok) {
            onUnlock();
          } else {
            setError(true);
            setTimeout(() => {
              setDigits("");
              setChecking(false);
            }, 420);
          }
        })
        .catch(() => {
          setError(true);
          setDigits("");
          setChecking(false);
        });
    }
  }, [digits, onUnlock]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        handleDigit(e.key);
      } else if (e.key === "Backspace") {
        handleBackspace();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];

  return (
    <div
      className="fixed inset-0 z-[100] bg-canvas dark:bg-[#0b0c0d] flex flex-col items-center justify-center p-6 select-none"
      style={{
        paddingTop: "calc(1.5rem + var(--app-safe-top))",
        paddingBottom: "calc(1.5rem + var(--app-safe-bottom))",
      }}
    >
      <div className="w-full max-w-xs bg-white dark:bg-[#17191b] border border-slate-200/80 dark:border-[#2a2d31] rounded-3xl p-6 shadow-xl flex flex-col items-center gap-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="w-14 h-14 bg-ink rounded-2xl flex items-center justify-center text-lime font-bold overflow-hidden shadow-md">
            {logoUrl ? (
              <img src={logoUrl} alt="Logo" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            ) : (
              <Lock className="w-6 h-6" />
            )}
          </div>
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {businessName || "Ayvelin"} Kilidi
          </h2>
          <p className={`text-xs ${error ? "text-rose-500 font-semibold" : "text-slate-500 dark:text-slate-400"}`}>
            {error ? "Yanlış PIN kod. Yenidən cəhd edin." : "Davam etmək üçün 4 rəqəmli PIN kodu daxil edin"}
          </p>
        </div>

        {/* PIN Dots */}
        <div className="flex items-center gap-4 py-1">
          {[0, 1, 2, 3].map((i) => {
            const filled = i < digits.length;
            return (
              <div
                key={i}
                className={`w-4 h-4 rounded-full border-2 transition-all duration-150 ${
                  error
                    ? "bg-rose-500 border-rose-500 scale-110"
                    : filled
                    ? "bg-ink dark:bg-lime border-ink dark:border-lime scale-110"
                    : "bg-transparent border-slate-300 dark:border-slate-600"
                }`}
              />
            );
          })}
        </div>

        {/* Keypad */}
        <div className="grid grid-cols-3 gap-3 w-full">
          {keys.map((k, idx) => {
            if (k === "") {
              return <div key={`empty-${idx}`} />;
            }
            if (k === "del") {
              return (
                <button
                  key="del"
                  type="button"
                  onClick={handleBackspace}
                  aria-label="Sil"
                  className="h-14 rounded-2xl bg-slate-100 dark:bg-[#1f2225] hover:bg-slate-200 dark:hover:bg-[#2a2d31] text-slate-700 dark:text-slate-200 flex items-center justify-center active:scale-95 transition-transform"
                >
                  <Delete className="w-5 h-5" />
                </button>
              );
            }
            return (
              <button
                key={k}
                type="button"
                onClick={() => handleDigit(k)}
                className="h-14 rounded-2xl bg-slate-50 dark:bg-[#1f2225] hover:bg-slate-100 dark:hover:bg-[#25282c] border border-slate-200/70 dark:border-[#2a2d31] text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center justify-center active:scale-95 transition-transform"
              >
                {k}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
          <span>Yerli cihaz mühafizəsi aktivdir</span>
        </div>
      </div>
    </div>
  );
}
