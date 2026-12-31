package com.ayvelin.hesabat;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Play-Protect-safe Capacitor plugin that launches the device's own WhatsApp / WhatsApp Business
 * directly via native Intent and emits an explicit broadcast for MacroDroid
 * (action: com.ayvelin.hesabat.WHATSAPP_SEND) to press Send and return to Ayvelin automatically.
 *
 * Uses NO AccessibilityService and NO sensitive permissions.
 */
@CapacitorPlugin(name = "WhatsAppMacro")
public class WhatsAppMacroPlugin extends Plugin {
    public static final String PKG_WHATSAPP = "com.whatsapp";
    public static final String PKG_WHATSAPP_BUSINESS = "com.whatsapp.w4b";
    public static final String PKG_MACRODROID = "com.arlosoft.macrodroid";
    public static final String ACTION_WHATSAPP_SEND = "com.ayvelin.hesabat.WHATSAPP_SEND";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private boolean isInstalled(Context ctx, String pkg) {
        try {
            ctx.getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    private String resolveWhatsAppPackage(Context ctx, String preference) {
        boolean hasStandard = isInstalled(ctx, PKG_WHATSAPP);
        boolean hasBusiness = isInstalled(ctx, PKG_WHATSAPP_BUSINESS);

        if ("whatsapp".equalsIgnoreCase(preference) || PKG_WHATSAPP.equalsIgnoreCase(preference)) {
            return hasStandard ? PKG_WHATSAPP : (hasBusiness ? PKG_WHATSAPP_BUSINESS : null);
        }
        if ("business".equalsIgnoreCase(preference) || PKG_WHATSAPP_BUSINESS.equalsIgnoreCase(preference)) {
            return hasBusiness ? PKG_WHATSAPP_BUSINESS : (hasStandard ? PKG_WHATSAPP : null);
        }
        if (hasStandard) return PKG_WHATSAPP;
        if (hasBusiness) return PKG_WHATSAPP_BUSINESS;
        return null;
    }

    @PluginMethod
    public void getEnvironment(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("whatsappInstalled", isInstalled(ctx, PKG_WHATSAPP));
        ret.put("businessInstalled", isInstalled(ctx, PKG_WHATSAPP_BUSINESS));
        ret.put("macroDroidInstalled", isInstalled(ctx, PKG_MACRODROID));
        ret.put("broadcastAction", ACTION_WHATSAPP_SEND);
        call.resolve(ret);
    }

    @PluginMethod
    public void openMacroDroid(PluginCall call) {
        Context ctx = getContext();
        try {
            if (isInstalled(ctx, PKG_MACRODROID)) {
                Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(PKG_MACRODROID);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(launch);
                    call.resolve();
                    return;
                }
            }
            // Open Google Play Store page for MacroDroid
            try {
                Intent market = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + PKG_MACRODROID));
                market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(market);
            } catch (Exception ex) {
                Intent web = new Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("https://play.google.com/store/apps/details?id=" + PKG_MACRODROID)
                );
                web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(web);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("MacroDroid açıla bilmədi: " + e.getMessage());
        }
    }

    @PluginMethod
    public void sendBroadcastTest(PluginCall call) {
        Context ctx = getContext();
        dispatchMacroBroadcast(ctx, "", "", "Test", 1, 1, PKG_WHATSAPP);
        JSObject ret = new JSObject();
        ret.put("sent", true);
        ret.put("action", ACTION_WHATSAPP_SEND);
        call.resolve(ret);
    }

    @PluginMethod
    public void openWhatsAppAndTrigger(PluginCall call) {
        Context ctx = getContext();
        String phone = call.getString("phone", "").replaceAll("\\D", "");
        String message = call.getString("message", "");
        String name = call.getString("name", "");
        String targetApp = call.getString("targetApp", "auto");
        int index = call.getInt("index", 1);
        int total = call.getInt("total", 1);
        boolean triggerMacro = call.getBoolean("triggerMacro", true);

        if (phone.isEmpty()) {
            call.reject("Telefon nömrəsi boşdur.");
            return;
        }

        String resolvedPkg = resolveWhatsAppPackage(ctx, targetApp);
        if (resolvedPkg == null) {
            call.reject("Cihazda WhatsApp və ya WhatsApp Business quraşdırılmayıb.");
            return;
        }

        try {
            String url = "https://api.whatsapp.com/send?phone="
                + Uri.encode(phone)
                + "&text="
                + Uri.encode(message);
            Intent waIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            waIntent.setPackage(resolvedPkg);
            waIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            ctx.startActivity(waIntent);

            if (triggerMacro) {
                // Delay 250ms so WhatsApp intent is already launching before MacroDroid triggers
                final String finalPkg = resolvedPkg;
                mainHandler.postDelayed(
                    () -> dispatchMacroBroadcast(ctx.getApplicationContext(), phone, message, name, index, total, finalPkg),
                    250L
                );
            }

            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("targetPackage", resolvedPkg);
            ret.put("macroTriggered", triggerMacro);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("WhatsApp açıla bilmədi: " + e.getMessage());
        }
    }

    private void dispatchMacroBroadcast(
        Context ctx,
        String phone,
        String message,
        String name,
        int index,
        int total,
        String whatsappPkg
    ) {
        try {
            // 1. Explicit broadcast directly to MacroDroid (bypasses Android 8+ implicit limits)
            if (isInstalled(ctx, PKG_MACRODROID)) {
                Intent explicit = new Intent(ACTION_WHATSAPP_SEND);
                explicit.setPackage(PKG_MACRODROID);
                explicit.putExtra("phone", phone);
                explicit.putExtra("message", message);
                explicit.putExtra("name", name);
                explicit.putExtra("index", index);
                explicit.putExtra("total", total);
                explicit.putExtra("whatsappPackage", whatsappPkg);
                explicit.putExtra("sendViewId", whatsappPkg + ":id/send");
                ctx.sendBroadcast(explicit);
            }
            // 2. Also send general broadcast for any other dynamic listener (e.g., Tasker/Automate)
            Intent general = new Intent(ACTION_WHATSAPP_SEND);
            general.putExtra("phone", phone);
            general.putExtra("message", message);
            general.putExtra("name", name);
            general.putExtra("index", index);
            general.putExtra("total", total);
            general.putExtra("whatsappPackage", whatsappPkg);
            general.putExtra("sendViewId", whatsappPkg + ":id/send");
            ctx.sendBroadcast(general);
        } catch (Exception ignored) {
            // Non-fatal
        }
    }
}
