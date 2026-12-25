@echo off
title Light Wars AR - APK Tayyorlash (Capacitor)
echo ============================================
echo   LIGHT WARS AR - Android APK papkasi tayyorlanmoqda...
echo ============================================
if not exist www mkdir www
copy /Y index.html www\ >nul
copy /Y manifest.json www\ >nul
copy /Y sw.js www\ >nul
copy /Y icon.svg www\ >nul
copy /Y icon-192.png www\ >nul
copy /Y icon-512.png www\ >nul
echo [OK] www\ papkasi tayyor!
echo.
echo Keyingi buyruqlar (Android Studio bilan APK qilish uchun):
echo   npm install
echo   npx cap add android
echo   npx cap sync android
echo   npx cap open android
echo.
echo Yoki eng oson yo'l: Render.com HTTPS havolasini pwabuilder.com ga kiriting!
pause
