# Ayvelin Hesabat — Android Quraşdırma və İstifadə Bələdçisi

Bu repozitori **Android telefon və planşetlər** (`minSdk 24` / Android 7.0 – `targetSdk 36` / Android 16) üçün **Capacitor 8** ilə hazırlanmışdır. Bütün əsas biznes bölmələri (Dashboard, Satışlar, Məhsullar, Müştərilər, Kuryerlər, Çatdırılma, Xərclər, Statistika, Audit, Loyallıq, Qara Siyahı, Menencer, Ayarlar) birbaşa **Firebase Firestore** ilə işləyir və oflayn keşləməni dəstəkləyir.

---

## 1. APK faylını yükləyib telefon / planşetə quraşdırmaq

### Variant A: GitHub Actions-dan hazır APK yükləmək (tövsiyə olunur)
1. Repozitoridə **Actions** bölməsinə keçin.
2. Ən son uğurlu **Android APK Build** işini açın.
3. **Artifacts** bölməsindən **`Ayvelin-Android-Debug-APK`** arxivini yükləyin və içindəki `.apk` faylını açın.
4. `v1.0.0` kimi tag əlavə etdikdə APK avtomatik olaraq **Releases** bölməsində də paylaşılır.

### Quraşdırma addımları (Android telefon / planşet)
1. `.apk` faylına toxunun.
2. Brauzer və ya Fayl Meneceri üçün **"Naməlum mənbələrdən quraşdırmaya icazə ver"** seçimini aktiv edin.
3. **Quraşdır (Install)** düyməsinə basın və tətbiqi açın.

---

## 2. Server bağlantısı (AI və Telegram funksiyaları üçün)

- Əsas hesabat, sifariş, müştəri, kuryer və xərc funksiyaları **heç bir əlavə ayar olmadan** birbaşa Firebase Firestore üzərindən işləyir.
- Əlavə Express server tələb edən funksiyalar (**AI Analitik**, **Master AI Agent**, **Xəritə AI**, **Canlı Səsli Köməkçi**, **Telegram Bot**) üçün tətbiq:
  1. Əgər server URL əvvəlki kimi Firestore-da (`settings/telegram_polling.appUrl`) qeyd olunubsa, onu **avtomatik tapır**.
  2. İstəsəniz tətbiqdə **Səlahiyyətli İdarəetmə → Android / Mobil Server Bağlantısı** bölməsindən fərdi server ünvanınızı (`https://...`) əl ilə daxil edib **Bağlantını Yoxla** düyməsi ilə test edə bilərsiniz.

---

## 3. Lokal kompüterdə APK yığmaq

Tələblər: **Node.js 22+**, **Java 21**, **Android SDK (`ANDROID_HOME`)**.

```bash
npm install --legacy-peer-deps
npm run android:build:apk
```

Yaranan APK faylı:
`android/app/build/outputs/apk/debug/app-debug.apk`

Android Studio-da açmaq üçün:
```bash
npm run android:open
```

Web dəyişikliklərini Android layihəsinə köçürmək üçün:
```bash
npm run android:sync
```

---

## 4. Google Play / İmzalı Release APK & AAB

Release açarı (keystore) yaratmaq üçün:

```bash
keytool -genkey -v -keystore ayvelin-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias ayvelin
```

GitHub repozitoridə **Settings → Secrets and variables → Actions** bölməsinə aşağıdakı secret-ləri əlavə etdikdə, workflow avtomatik olaraq **imzalı APK və AAB (Google Play)** fayllarını yaradacaq:

- `ANDROID_KEYSTORE_BASE64` (`base64 -w0 ayvelin-release.jks` nəticəsi)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- *(İstəyə bağlı)* `VITE_API_BASE_URL` — build zamanı sabit server ünvanı

> **Təhlükəsizlik qeydi:** `.jks` / `.keystore` fayllarını heç vaxt Git-ə əlavə etməyin (artıq `.gitignore`-da bloklanıb).
