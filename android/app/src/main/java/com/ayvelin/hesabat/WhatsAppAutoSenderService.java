package com.ayvelin.hesabat;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.lang.ref.WeakReference;
import java.util.List;
import java.util.Locale;

/**
 * Android AccessibilityService scoped strictly to WhatsApp & WhatsApp Business.
 * Only activates during an active Ayvelin bulk/auto-send campaign to click the Send button
 * and dismiss "not on WhatsApp" dialogs automatically.
 */
public class WhatsAppAutoSenderService extends AccessibilityService {
    private static final String TAG = "WhatsAppAutoSenderSvc";
    private static final long CLICK_HUMAN_DELAY_MS = 450L;

    private static volatile WeakReference<WhatsAppAutoSenderService> activeInstance = new WeakReference<>(null);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public static WhatsAppAutoSenderService getActiveInstance() {
        return activeInstance.get();
    }

    public static boolean isServiceEnabled(Context context) {
        if (activeInstance.get() != null) {
            return true;
        }
        if (context == null) return false;
        try {
            int accessibilityEnabled = Settings.Secure.getInt(
                context.getContentResolver(),
                Settings.Secure.ACCESSIBILITY_ENABLED,
                0
            );
            if (accessibilityEnabled != 1) return false;

            String enabledServices = Settings.Secure.getString(
                context.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (TextUtils.isEmpty(enabledServices)) return false;

            ComponentName expected = new ComponentName(context, WhatsAppAutoSenderService.class);
            String fullFlattened = expected.flattenToString();
            String shortFlattened = expected.flattenToShortString();

            TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
            splitter.setString(enabledServices);
            while (splitter.hasNext()) {
                String comp = splitter.next();
                if (comp.equalsIgnoreCase(fullFlattened) || comp.equalsIgnoreCase(shortFlattened)) {
                    return true;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Error checking accessibility enabled state", e);
        }
        return false;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        activeInstance = new WeakReference<>(this);
        Log.i(TAG, "Ayvelin WhatsApp Auto-Sender AccessibilityService connected.");
    }

    @Override
    public void onInterrupt() {
        // Nothing to interrupt
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        activeInstance = new WeakReference<>(null);
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        activeInstance = new WeakReference<>(null);
        super.onDestroy();
    }

    private final Runnable deferredInspectRunnable = () -> {
        WhatsAppQueueManager manager = WhatsAppQueueManager.getInstance();
        if (manager.isAwaitingSend()) {
            inspectActiveWindow(null);
        }
    };

    public static void triggerInspectionNow() {
        WhatsAppAutoSenderService svc = activeInstance.get();
        if (svc != null) {
            svc.mainHandler.post(() -> svc.inspectActiveWindow(null));
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;

        WhatsAppQueueManager manager = WhatsAppQueueManager.getInstance();
        if (!manager.isAwaitingSend()) {
            return;
        }

        CharSequence pkgSeq = event.getPackageName();
        String pkg = pkgSeq != null ? pkgSeq.toString() : "";
        if (!WhatsAppQueueManager.PKG_WHATSAPP.equals(pkg)
            && !WhatsAppQueueManager.PKG_WHATSAPP_BUSINESS.equals(pkg)) {
            return;
        }

        inspectActiveWindow(pkg);
    }

    private void inspectActiveWindow(String eventPkg) {
        WhatsAppQueueManager manager = WhatsAppQueueManager.getInstance();
        if (!manager.isAwaitingSend()) {
            return;
        }

        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;

        String pkg = eventPkg;
        if (TextUtils.isEmpty(pkg)) {
            CharSequence rootPkg = root.getPackageName();
            pkg = rootPkg != null ? rootPkg.toString() : "";
        }
        if (!WhatsAppQueueManager.PKG_WHATSAPP.equals(pkg)
            && !WhatsAppQueueManager.PKG_WHATSAPP_BUSINESS.equals(pkg)) {
            return;
        }

        try {
            // 1. Check for "phone number isn't on WhatsApp" alert dialog first
            if (handleNotOnWhatsAppDialog(root, pkg)) {
                manager.onItemFailed("Nömrə WhatsApp-da qeydiyyatda deyil");
                return;
            }

            // Respect minimum open settle period, and schedule deferred retry so fast phones never stall
            if (!manager.canAttemptClickNow()) {
                mainHandler.removeCallbacks(deferredInspectRunnable);
                mainHandler.postDelayed(deferredInspectRunnable, 350L);
                return;
            }

            // 2. Verify message text is actually populated in composer before clicking Send
            if (!hasComposerText(root, pkg)) {
                return;
            }

            // 3. Locate the Send button
            AccessibilityNodeInfo sendBtn = findSendButton(root, pkg);
            if (sendBtn == null || !sendBtn.isVisibleToUser() || !sendBtn.isEnabled()) {
                return;
            }

            // Atomically claim click for current item to guarantee single dispatch
            if (!manager.claimClickForCurrentItem()) {
                return;
            }

            mainHandler.removeCallbacks(deferredInspectRunnable);
            final String capturedPkg = pkg;
            mainHandler.postDelayed(() -> performClickSend(capturedPkg), CLICK_HUMAN_DELAY_MS);
        } catch (Exception e) {
            Log.e(TAG, "Accessibility inspection error", e);
        }
    }

    private void performClickSend(String pkg) {
        WhatsAppQueueManager manager = WhatsAppQueueManager.getInstance();
        if (!manager.isRunning()) return;

        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            manager.releaseClickClaimIfFailed();
            return;
        }

        AccessibilityNodeInfo sendBtn = findSendButton(root, pkg);
        if (sendBtn == null || !sendBtn.isVisibleToUser() || !sendBtn.isEnabled()) {
            manager.releaseClickClaimIfFailed();
            return;
        }

        boolean clicked = tryClickNodeOrParent(sendBtn);
        if (clicked) {
            Log.i(TAG, "WhatsApp Send clicked via ACTION_CLICK");
            manager.onSendClicked();
            return;
        }

        // Fallback: dispatch a direct tap gesture at the center of the Send button (API 24+)
        Rect bounds = new Rect();
        sendBtn.getBoundsInScreen(bounds);
        if (!bounds.isEmpty()) {
            float cx = bounds.exactCenterX();
            float cy = bounds.exactCenterY();
            Path tapPath = new Path();
            tapPath.moveTo(cx, cy);
            GestureDescription.StrokeDescription stroke =
                new GestureDescription.StrokeDescription(tapPath, 0, 60);
            GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(stroke)
                .build();

            boolean dispatched = dispatchGesture(gesture, new GestureResultCallback() {
                @Override
                public void onCompleted(GestureDescription gestureDescription) {
                    Log.i(TAG, "WhatsApp Send clicked via dispatchGesture");
                    manager.onSendClicked();
                }

                @Override
                public void onCancelled(GestureDescription gestureDescription) {
                    manager.releaseClickClaimIfFailed();
                }
            }, mainHandler);

            if (!dispatched) {
                manager.releaseClickClaimIfFailed();
            }
        } else {
            manager.releaseClickClaimIfFailed();
        }
    }

    private boolean tryClickNodeOrParent(AccessibilityNodeInfo node) {
        AccessibilityNodeInfo current = node;
        int depth = 0;
        while (current != null && depth < 4) {
            if (current.isClickable() && current.isEnabled()) {
                if (current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    return true;
                }
            }
            current = current.getParent();
            depth++;
        }
        return false;
    }

    private boolean hasComposerText(AccessibilityNodeInfo root, String pkg) {
        // Primary: WhatsApp message input view ID
        List<AccessibilityNodeInfo> entries = root.findAccessibilityNodeInfosByViewId(pkg + ":id/entry");
        if (entries != null && !entries.isEmpty()) {
            for (AccessibilityNodeInfo entry : entries) {
                if (entry == null) continue;
                CharSequence txt = entry.getText();
                if (txt != null && txt.toString().trim().length() > 0) {
                    return true;
                }
            }
            return false;
        }
        // Fallback: if entry ID changed in a newer WhatsApp build, allow if Send button exists directly
        return true;
    }

    private AccessibilityNodeInfo findSendButton(AccessibilityNodeInfo root, String pkg) {
        // Strategy 1: Official view ID used by WhatsApp and WhatsApp Business
        List<AccessibilityNodeInfo> byId = root.findAccessibilityNodeInfosByViewId(pkg + ":id/send");
        if (byId != null && !byId.isEmpty()) {
            for (AccessibilityNodeInfo node : byId) {
                if (node != null && node.isVisibleToUser() && node.isEnabled()) {
                    return node;
                }
            }
        }

        // Strategy 2: Content description matching across EN/AZ/TR/RU locales
        return findSendButtonRecursive(root, 0);
    }

    private AccessibilityNodeInfo findSendButtonRecursive(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > 14) return null;

        CharSequence desc = node.getContentDescription();
        if (desc != null && node.isVisibleToUser() && node.isEnabled()) {
            String low = desc.toString().trim().toLowerCase(Locale.ROOT);
            boolean isVoice = low.contains("voice") || low.contains("səs") || low.contains("ses") || low.contains("голос");
            if (!isVoice && (
                low.equals("send")
                    || low.equals("göndər")
                    || low.equals("gonder")
                    || low.equals("gönder")
                    || low.equals("отправить")
                    || low.startsWith("send ")
                    || low.startsWith("göndər ")
                    || low.startsWith("gönder ")
            )) {
                return node;
            }
        }

        int childCount = node.getChildCount();
        for (int i = 0; i < childCount; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            AccessibilityNodeInfo found = findSendButtonRecursive(child, depth + 1);
            if (found != null) return found;
        }
        return null;
    }

    private boolean handleNotOnWhatsAppDialog(AccessibilityNodeInfo root, String pkg) {
        // Dialogs usually expose android:id/button1 (OK) alongside android:id/message
        List<AccessibilityNodeInfo> okButtons = root.findAccessibilityNodeInfosByViewId("android:id/button1");
        if (okButtons == null || okButtons.isEmpty()) {
            okButtons = root.findAccessibilityNodeInfosByViewId(pkg + ":id/ok");
        }
        if (okButtons == null || okButtons.isEmpty()) {
            return false;
        }

        StringBuilder dialogText = new StringBuilder();
        collectTextRecursive(root, dialogText, 0);
        String low = dialogText.toString().toLowerCase(Locale.ROOT);

        boolean isNotFoundError =
            low.contains("isn't on whatsapp")
                || low.contains("not on whatsapp")
                || low.contains("whatsapp-da deyil")
                || low.contains("whatsapp'ta değil")
                || low.contains("whatsapp'ta yok")
                || low.contains("не зарегистрирован")
                || low.contains("нет в whatsapp")
                || low.contains("couldn't find")
                || low.contains("invalid phone")
                || low.contains("yanlış nömrə")
                || low.contains("qeydiyyatda deyil");

        if (isNotFoundError) {
            for (AccessibilityNodeInfo btn : okButtons) {
                if (btn != null && btn.isVisibleToUser() && btn.isEnabled()) {
                    tryClickNodeOrParent(btn);
                    break;
                }
            }
            return true;
        }
        return false;
    }

    private void collectTextRecursive(AccessibilityNodeInfo node, StringBuilder out, int depth) {
        if (node == null || depth > 8) return;
        CharSequence t = node.getText();
        if (t != null && t.length() > 0) {
            out.append(t).append(' ');
        }
        int count = node.getChildCount();
        for (int i = 0; i < count; i++) {
            collectTextRecursive(node.getChild(i), out, depth + 1);
        }
    }
}
