package com.ayvelin.hesabat;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Capacitor plugin exposing 1-click sequential WhatsApp auto-sending to the WebView UI.
 */
@CapacitorPlugin(name = "WhatsAppAutoSender")
public class WhatsAppAutoSenderPlugin extends Plugin implements WhatsAppQueueManager.StatusListener {

    @Override
    public void load() {
        super.load();
        WhatsAppQueueManager.getInstance().setListener(this);
    }

    @PluginMethod
    public void checkStatus(PluginCall call) {
        Context ctx = getContext();
        WhatsAppQueueManager manager = WhatsAppQueueManager.getInstance();

        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("accessibilityEnabled", WhatsAppAutoSenderService.isServiceEnabled(ctx));
        ret.put("serviceBound", WhatsAppAutoSenderService.getActiveInstance() != null);
        ret.put("whatsappInstalled", WhatsAppQueueManager.isPackageInstalled(ctx, WhatsAppQueueManager.PKG_WHATSAPP));
        ret.put("businessInstalled", WhatsAppQueueManager.isPackageInstalled(ctx, WhatsAppQueueManager.PKG_WHATSAPP_BUSINESS));
        ret.put("running", manager.isRunning());
        ret.put("currentIndex", manager.getCurrentIndex());
        ret.put("total", manager.getTotalCount());
        ret.put("sentCount", manager.getSentCount());
        ret.put("failedCount", manager.getFailedCount());
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Əlçatanlıq parametrləri açılmadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openAppInfoSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Tətbiq məlumatları açılmadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void startBulkSend(PluginCall call) {
        Context ctx = getContext();
        if (!WhatsAppAutoSenderService.isServiceEnabled(ctx)) {
            call.reject("Əvvəlcə Android Parametrlər → Əlçatanlıq bölməsindən 'Ayvelin Avto-Göndərici' xidmətini aktivləşdirin.");
            return;
        }

        JSArray rawItems = call.getArray("items");
        if (rawItems == null || rawItems.length() == 0) {
            call.reject("Göndəriləcək müştəri siyahısı boşdur.");
            return;
        }

        List<WhatsAppQueueManager.QueueItem> items = new ArrayList<>();
        try {
            for (int i = 0; i < rawItems.length(); i++) {
                JSONObject obj = rawItems.getJSONObject(i);
                String id = obj.optString("id", String.valueOf(i));
                String name = obj.optString("name", "");
                String phone = obj.optString("phone", "").replaceAll("\\D", "");
                String message = obj.optString("message", "");
                if (!phone.isEmpty() && !message.trim().isEmpty()) {
                    items.add(new WhatsAppQueueManager.QueueItem(id, name, phone, message));
                }
            }
        } catch (Exception e) {
            call.reject("Siyahı oxunarkən xəta: " + e.getMessage());
            return;
        }

        if (items.isEmpty()) {
            call.reject("Düzgün telefon nömrəsi və ya mesaj mətni tapılmadı.");
            return;
        }

        int minDelaySec = call.getInt("minDelaySec", 5);
        int maxDelaySec = call.getInt("maxDelaySec", 8);
        String targetApp = call.getString("targetApp", "auto");

        String pkg = WhatsAppQueueManager.resolveTargetPackage(ctx, targetApp);
        if (pkg == null) {
            call.reject("Cihazda WhatsApp və ya WhatsApp Business quraşdırılmayıb.");
            return;
        }

        WhatsAppQueueManager manager = WhatsAppQueueManager.getInstance();
        manager.setListener(this);
        boolean started = manager.startCampaign(ctx, items, minDelaySec, maxDelaySec, targetApp);

        JSObject ret = new JSObject();
        ret.put("started", started);
        ret.put("total", items.size());
        ret.put("targetPackage", pkg);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopBulkSend(PluginCall call) {
        WhatsAppQueueManager.getInstance().stopCampaign("İstifadəçi tərəfindən dayandırıldı");
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @Override
    public void onStatusEvent(
        String eventType,
        int index,
        int total,
        int sentCount,
        int failedCount,
        WhatsAppQueueManager.QueueItem item,
        String detail
    ) {
        JSObject payload = new JSObject();
        payload.put("eventType", eventType);
        payload.put("index", index);
        payload.put("total", total);
        payload.put("sentCount", sentCount);
        payload.put("failedCount", failedCount);
        payload.put("detail", detail != null ? detail : "");
        if (item != null) {
            payload.put("itemId", item.id);
            payload.put("itemName", item.name);
            payload.put("itemPhone", item.phone);
        }
        notifyListeners("whatsappAutoStatus", payload);
    }
}
