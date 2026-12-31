package com.ayvelin.hesabat;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Coordinates sequential automated WhatsApp bulk sending between the Capacitor plugin
 * and {@link WhatsAppAutoSenderService}.
 */
public class WhatsAppQueueManager {
    private static final String TAG = "WhatsAppQueueManager";
    public static final String PKG_WHATSAPP = "com.whatsapp";
    public static final String PKG_WHATSAPP_BUSINESS = "com.whatsapp.w4b";

    private static final long ITEM_TIMEOUT_MS = 16_000L;
    private static final long MIN_OPEN_SETTLE_MS = 650L;
    private static final long POST_SEND_BACK_DELAY_MS = 950L;

    public static class QueueItem {
        public final String id;
        public final String name;
        public final String phone;
        public final String message;

        public QueueItem(String id, String name, String phone, String message) {
            this.id = id != null ? id : "";
            this.name = name != null ? name : "";
            this.phone = phone != null ? phone : "";
            this.message = message != null ? message : "";
        }
    }

    public interface StatusListener {
        void onStatusEvent(
            String eventType,
            int index,
            int total,
            int sentCount,
            int failedCount,
            QueueItem item,
            String detail
        );
    }

    private static final WhatsAppQueueManager INSTANCE = new WhatsAppQueueManager();

    public static WhatsAppQueueManager getInstance() {
        return INSTANCE;
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Random random = new Random();

    private final List<QueueItem> queue = new ArrayList<>();
    private int currentIndex = 0;
    private int sentCount = 0;
    private int failedCount = 0;
    private boolean running = false;
    private boolean awaitingSend = false;
    private boolean clickDispatchedForCurrent = false;
    private long canClickAfterUptimeMs = 0L;
    private long delayMinMs = 4500L;
    private long delayMaxMs = 7000L;
    private String resolvedPackage = null;

    private WeakReference<StatusListener> listenerRef = new WeakReference<>(null);
    private WeakReference<Context> appContextRef = new WeakReference<>(null);

    private Runnable pendingTimeoutRunnable = null;
    private Runnable pendingNextRunnable = null;
    private Runnable pendingBackRunnable = null;

    private WhatsAppQueueManager() {}

    public synchronized void setListener(StatusListener listener) {
        this.listenerRef = new WeakReference<>(listener);
    }

    public synchronized boolean isRunning() {
        return running;
    }

    public synchronized boolean isAwaitingSend() {
        return running && awaitingSend && !clickDispatchedForCurrent;
    }

    public synchronized boolean canAttemptClickNow() {
        return running && awaitingSend && !clickDispatchedForCurrent
            && SystemClock.uptimeMillis() >= canClickAfterUptimeMs;
    }

    public synchronized boolean claimClickForCurrentItem() {
        if (!running || !awaitingSend || clickDispatchedForCurrent) {
            return false;
        }
        clickDispatchedForCurrent = true;
        return true;
    }

    public synchronized void releaseClickClaimIfFailed() {
        if (running && awaitingSend) {
            clickDispatchedForCurrent = false;
        }
    }

    public synchronized int getCurrentIndex() {
        return currentIndex;
    }

    public synchronized int getTotalCount() {
        return queue.size();
    }

    public synchronized int getSentCount() {
        return sentCount;
    }

    public synchronized int getFailedCount() {
        return failedCount;
    }

    public synchronized QueueItem getCurrentItem() {
        if (currentIndex >= 0 && currentIndex < queue.size()) {
            return queue.get(currentIndex);
        }
        return null;
    }

    public static boolean isPackageInstalled(Context context, String pkg) {
        if (context == null || pkg == null) return false;
        try {
            context.getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    public static String resolveTargetPackage(Context context, String preference) {
        boolean hasStandard = isPackageInstalled(context, PKG_WHATSAPP);
        boolean hasBusiness = isPackageInstalled(context, PKG_WHATSAPP_BUSINESS);

        if ("whatsapp".equalsIgnoreCase(preference) || PKG_WHATSAPP.equalsIgnoreCase(preference)) {
            return hasStandard ? PKG_WHATSAPP : (hasBusiness ? PKG_WHATSAPP_BUSINESS : null);
        }
        if ("business".equalsIgnoreCase(preference) || PKG_WHATSAPP_BUSINESS.equalsIgnoreCase(preference)) {
            return hasBusiness ? PKG_WHATSAPP_BUSINESS : (hasStandard ? PKG_WHATSAPP : null);
        }
        // Auto: prefer standard WhatsApp, otherwise WhatsApp Business
        if (hasStandard) return PKG_WHATSAPP;
        if (hasBusiness) return PKG_WHATSAPP_BUSINESS;
        return null;
    }

    public synchronized boolean startCampaign(
        Context context,
        List<QueueItem> items,
        int minDelaySec,
        int maxDelaySec,
        String targetAppPreference
    ) {
        if (items == null || items.isEmpty()) {
            return false;
        }

        cancelScheduledRunnables();
        appContextRef = new WeakReference<>(context.getApplicationContext());
        queue.clear();
        queue.addAll(items);
        currentIndex = 0;
        sentCount = 0;
        failedCount = 0;
        running = true;
        awaitingSend = false;
        clickDispatchedForCurrent = false;

        int safeMin = Math.max(2, Math.min(minDelaySec, 30));
        int safeMax = Math.max(safeMin, Math.min(maxDelaySec, 40));
        delayMinMs = safeMin * 1000L;
        delayMaxMs = safeMax * 1000L;
        resolvedPackage = resolveTargetPackage(context, targetAppPreference);

        emitEvent("started", 0, queue.size(), 0, 0, queue.get(0), "Kampaniya başladıldı");

        mainHandler.post(() -> dispatchCurrentItem());
        return true;
    }

    public synchronized void stopCampaign(String reason) {
        if (!running) return;
        cancelScheduledRunnables();
        QueueItem current = getCurrentItem();
        int idx = currentIndex;
        int total = queue.size();
        int sent = sentCount;
        int failed = failedCount;

        running = false;
        awaitingSend = false;
        clickDispatchedForCurrent = false;

        emitEvent("stopped", idx, total, sent, failed, current, reason != null ? reason : "İstifadəçi tərəfindən dayandırıldı");
        bringAppToForeground();
    }

    private Context getLaunchContext() {
        WhatsAppAutoSenderService svc = WhatsAppAutoSenderService.getActiveInstance();
        if (svc != null) {
            return svc;
        }
        return appContextRef.get();
    }

    private void dispatchCurrentItem() {
        QueueItem item;
        int idx;
        int total;
        int sent;
        int failed;
        String targetPkg;

        synchronized (this) {
            if (!running) return;
            if (currentIndex >= queue.size()) {
                finishCampaignLocked();
                return;
            }
            item = queue.get(currentIndex);
            idx = currentIndex;
            total = queue.size();
            sent = sentCount;
            failed = failedCount;
            targetPkg = resolvedPackage;
            awaitingSend = true;
            clickDispatchedForCurrent = false;
            canClickAfterUptimeMs = SystemClock.uptimeMillis() + MIN_OPEN_SETTLE_MS;
        }

        Context launchCtx = getLaunchContext();
        if (launchCtx == null) {
            onItemFailed("Tətbiq konteksti tapılmadı");
            return;
        }

        emitEvent("opening", idx, total, sent, failed, item, "WhatsApp açılır...");

        try {
            String url = "https://api.whatsapp.com/send?phone="
                + Uri.encode(item.phone)
                + "&text="
                + Uri.encode(item.message);
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            if (targetPkg != null && !targetPkg.isEmpty()) {
                intent.setPackage(targetPkg);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launchCtx.startActivity(intent);

            // Active fallback probes in case WhatsApp finishes rendering before settle window ends
            mainHandler.postDelayed(WhatsAppAutoSenderService::triggerInspectionNow, 1100L);
            mainHandler.postDelayed(WhatsAppAutoSenderService::triggerInspectionNow, 2500L);
            mainHandler.postDelayed(WhatsAppAutoSenderService::triggerInspectionNow, 4500L);

            // Schedule safety timeout so queue never stalls indefinitely
            final int expectedIndex = idx;
            pendingTimeoutRunnable = () -> {
                boolean shouldFail = false;
                synchronized (WhatsAppQueueManager.this) {
                    if (running && awaitingSend && currentIndex == expectedIndex) {
                        shouldFail = true;
                    }
                }
                if (shouldFail) {
                    onItemFailed("Vaxt bitdi (Göndər düyməsi tapılmadı)");
                }
            };
            mainHandler.postDelayed(pendingTimeoutRunnable, ITEM_TIMEOUT_MS);
        } catch (Exception e) {
            Log.e(TAG, "Failed to open WhatsApp intent", e);
            onItemFailed("WhatsApp açıla bilmədi: " + e.getMessage());
        }
    }

    public void onSendClicked() {
        QueueItem item;
        int idx;
        int total;
        int sent;
        int failed;
        boolean hasMore;
        long nextDelayMs;

        synchronized (this) {
            if (!running || !awaitingSend) return;
            cancelTimeoutOnly();
            item = getCurrentItem();
            idx = currentIndex;
            total = queue.size();
            awaitingSend = false;
            clickDispatchedForCurrent = false;
            sentCount++;
            sent = sentCount;
            failed = failedCount;
            currentIndex++;
            hasMore = currentIndex < queue.size();
            nextDelayMs = computeNextDelayMs();
        }

        emitEvent("itemSent", idx, total, sent, failed, item, "Göndərildi ✓");

        // Exit current chat shortly after sending so next chat opens cleanly
        pendingBackRunnable = () -> {
            WhatsAppAutoSenderService svc = WhatsAppAutoSenderService.getActiveInstance();
            if (svc != null && isRunning()) {
                try {
                    svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK);
                } catch (Exception ignored) {}
            }
        };
        mainHandler.postDelayed(pendingBackRunnable, POST_SEND_BACK_DELAY_MS);

        if (hasMore) {
            long effectiveDelay = Math.max(nextDelayMs, POST_SEND_BACK_DELAY_MS + 900L);
            pendingNextRunnable = this::dispatchCurrentItem;
            mainHandler.postDelayed(pendingNextRunnable, effectiveDelay);
        } else {
            pendingNextRunnable = () -> {
                synchronized (WhatsAppQueueManager.this) {
                    if (running) {
                        finishCampaignLocked();
                    }
                }
            };
            mainHandler.postDelayed(pendingNextRunnable, 1600L);
        }
    }

    public void onItemFailed(String reason) {
        QueueItem item;
        int idx;
        int total;
        int sent;
        int failed;
        boolean hasMore;

        synchronized (this) {
            if (!running) return;
            cancelTimeoutOnly();
            item = getCurrentItem();
            idx = currentIndex;
            total = queue.size();
            awaitingSend = false;
            clickDispatchedForCurrent = false;
            failedCount++;
            sent = sentCount;
            failed = failedCount;
            currentIndex++;
            hasMore = currentIndex < queue.size();
        }

        emitEvent("itemFailed", idx, total, sent, failed, item, reason != null ? reason : "Göndərilə bilmədi");

        if (hasMore) {
            pendingNextRunnable = this::dispatchCurrentItem;
            mainHandler.postDelayed(pendingNextRunnable, 1800L);
        } else {
            pendingNextRunnable = () -> {
                synchronized (WhatsAppQueueManager.this) {
                    if (running) {
                        finishCampaignLocked();
                    }
                }
            };
            mainHandler.postDelayed(pendingNextRunnable, 1200L);
        }
    }

    private void finishCampaignLocked() {
        cancelScheduledRunnables();
        int total = queue.size();
        int sent = sentCount;
        int failed = failedCount;
        running = false;
        awaitingSend = false;
        clickDispatchedForCurrent = false;

        emitEvent("completed", total, total, sent, failed, null, "Bütün mesajlar tamamlandı!");
        mainHandler.postDelayed(this::bringAppToForeground, 350L);
    }

    private long computeNextDelayMs() {
        if (delayMaxMs <= delayMinMs) return delayMinMs;
        long span = delayMaxMs - delayMinMs;
        return delayMinMs + (long) (random.nextDouble() * span);
    }

    private void bringAppToForeground() {
        Context ctx = getLaunchContext();
        if (ctx == null) return;
        try {
            Intent backIntent = new Intent(ctx, MainActivity.class);
            backIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
            );
            ctx.startActivity(backIntent);
        } catch (Exception e) {
            Log.w(TAG, "Unable to bring Ayvelin back to foreground", e);
        }
    }

    private void cancelTimeoutOnly() {
        if (pendingTimeoutRunnable != null) {
            mainHandler.removeCallbacks(pendingTimeoutRunnable);
            pendingTimeoutRunnable = null;
        }
    }

    private void cancelScheduledRunnables() {
        cancelTimeoutOnly();
        if (pendingNextRunnable != null) {
            mainHandler.removeCallbacks(pendingNextRunnable);
            pendingNextRunnable = null;
        }
        if (pendingBackRunnable != null) {
            mainHandler.removeCallbacks(pendingBackRunnable);
            pendingBackRunnable = null;
        }
    }

    private void emitEvent(
        String eventType,
        int index,
        int total,
        int sent,
        int failed,
        QueueItem item,
        String detail
    ) {
        StatusListener listener = listenerRef.get();
        if (listener != null) {
            mainHandler.post(() -> {
                try {
                    listener.onStatusEvent(eventType, index, total, sent, failed, item, detail);
                } catch (Exception e) {
                    Log.w(TAG, "Listener callback failed", e);
                }
            });
        }
    }
}
