# Light Wars AR — Ishga tushirish, Ulanib o'ynash va APK qilish qo'llanmasi

Bu loyiha **Android**, **Apple (iPhone/iPad/Mac)** va **Noutbuk/PC** qurilmalarida ishlaydigan, **AR Laser Tag** janridagi ko'p o'yinchili (multiplayer) o'yin.

> **Eslatma:** Play Marketdagi tijorat ilovaning yopiq kodi/fayllarini 1-ga-1 ko'chirish mumkin emas; bu — uning asosiy mexanikalari (AR kamera, giroskop, xona kodi bilan 4/6 o'yinchili jang, solo dronlar va boss, modulli blaster ustaxonasi, kiyim rangi skaneri, flash-bang/sovitgich, Kiber Pass) asosida yaratilgan mustaqil kross-platforma versiya.

---

## 1. Hamma qurilmada (Wi-Fi orqali) birga ulanib o'ynash

Hech qanday `npm install` kerak emas (`server.js` sof Node.js da yozilgan).

1. Terminalda shu papkaga kiring:
   ```bash
   cd game
   node server.js
   ```
2. Terminalda quyidagiga o'xshash manzil chiqadi:
   ```text
   Kompyuter: http://localhost:3000
   Wi-Fi (Android/iPhone/Noutbuk): http://192.168.1.25:3000
   ```
3. Barcha do'stlaringiz (Android, iPhone, noutbuk) **bitta Wi-Fi** ga ulanib, o'sha `http://192.168.x.x:3000` manzilini brauzerda ochadi.
4. **"Ulanish"** bo'limida:
   - Bir kishi **"Xona yaratish"** tugmasini bosadi → 5 belgili **Xona kodi** chiqadi.
   - Boshqalar o'sha kodni kiritib **"Qo'shilish"** bosadi.
   - Xona yaratuvchisi **"Jangni boshlash"** bosadi.

> **Muhim (AR Kamera va Giroskop):** Telefon brauzerlari kamerani faqat **`https://`** yoki **`localhost`** da ochadi. Oddiy `http://192.168.x.x` da ochilsa, o'yin avtomatik ravishda **Virtual Kiber-Arena** rejimida silliq ishlayveradi. Kamera AR va giroskopni barcha telefonlarda yoqish uchun serverni HTTPS hostingga joylang (pastga qarang).

---

## 2. Dunyoning istalgan joyidan ulanib o'ynash (HTTPS Hosting)

`game` papkasini **GitHub** ga yuklab, quyidagi platformalardan birida bepul/oson joylang:
- **Render.com** (Web Service → Build Command bo'sh, Start Command: `node server.js`)
- **Railway.app** (Deploy from GitHub → avtomatik `node server.js`)
- **VPS (Ubuntu + Nginx + Certbot SSL)**

HTTPS havola tayyor bo'lgach (`https://sizning-oyin.onrender.com`):
- **Android / iPhone / Noutbuk** shu havoladan kiradi.
- **Jonli AR Kamera**, **Giroskop** va **Rang skaneri** hammasi ishlaydi!
- **PWA** sifatida o'rnatiladi (brauzersiz to'liq ekranda).

---

## 3. Android uchun `.apk` formatiga o'tkazish

### Usul A: Eng oson yo'l (Android Studio kerak emas — PWABuilder)
1. Loyihani HTTPS saytga joylang (yuqoridagi 2-qadam).
2. [pwabuilder.com](https://www.pwabuilder.com) saytiga kiring va HTTPS havolangizni yozing.
3. Sayt `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png` fayllarini avtomatik aniqlaydi.
4. **"Package for stores" → "Android"** tugmasini bosing → **Signed APK / AAB** yuklab oling!

### Usul B: Capacitor + Android Studio (offline APK ichida hammasi bilan)
Bu papkada `package.json` va `capacitor.config.json` allaqachon tayyorlangan:

```bash
cd game
mkdir www
cp index.html manifest.json sw.js icon.svg icon-192.png icon-512.png www/
npm install
npx cap add android
npx cap sync android
npx cap open android
```

Android Studio da:
1. `android/app/src/main/AndroidManifest.xml` fayliga kamera ruxsatini qo'shing:
   ```xml
   <uses-permission android:name="android.permission.CAMERA" />
   <uses-permission android:name="android.permission.INTERNET" />
   <uses-permission android:name="android.permission.VIBRATE" />
   ```
2. **Build → Build Bundle(s) / APK(s) → Build APK(s)** bosing.
3. Tayyor `.apk` fayl `android/app/build/outputs/apk/debug/app-debug.apk` da yaratiladi!
4. APK ichidagi o'yinda **"Ulanish"** → **Server manzili** ga o'z HTTPS WebSocket manzilingizni kiriting (masalan: `wss://sizning-oyin.onrender.com/ws`).

---

## 4. Apple iPhone / iPad da o'rnatish
1. Safari brauzerida o'yinning **HTTPS** havolasini oching.
2. Pastdagi **Ulashish (Share)** tugmasini bosing.
3. **"Bosh ekranga qo'shish" (Add to Home Screen)** ni tanlang.
4. Ilova iPhone ekranida **Light Wars AR** belgisi bilan paydo bo'ladi va to'liq ekranda ishlaydi.

---

## 5. Boshqaruv
- **Android / iPhone:** Giroskop (🧭 tugmasi) yoki ekranni barmoq bilan surish — nishon; **OTISH** tugmasi — lazer; **SOVIT** — tez sovutish; **FLASH** — chaqnash; **SOVUSH** — qo'lda sovutish.
- **Noutbuk / PC:** Sichqoncha — nishon; `WASD` / `←↑↓→` — harakat; `Space` / Chap tugma — otish; `R` — sovutish; `Q` — Sovitgich; `E` — Flash-bang.
