# LyricsPULP Android app

A small Kotlin app that bundles the LyricsPULP web app (app/src/main/assets/www) in a WebView,
so it works offline and needs no hosting. Content still loads live from lyricspulp.com.

## Build a test APK
1. Install Android Studio and open this folder (File > Open).
2. Let Gradle sync (it downloads what it needs).
3. Plug in a phone with USB debugging, or start an emulator, and press Run.
   Or: Build > Build APK(s). The file lands in app/build/outputs/apk/debug/.

## Publish on Google Play
1. Build > Generate Signed Bundle / APK > Android App Bundle (.aab).
   Create a keystore when asked and back it up; you need it for every future update.
2. Create a Google Play Console developer account (one-time US$25 fee).
3. Create the app, upload the .aab, add a store listing, a privacy policy URL
   (use https://www.lyricspulp.com/p/privacy-policy-for-lyrics-pie-at-lyrics.html) and screenshots.
4. Complete the content rating and data safety forms. The app collects no personal data itself.

## Updating the app's screens
Edit files in app/src/main/assets/www (index.html, app.js, styles.css), then increase
versionCode and versionName in app/build.gradle.kts and rebuild.

## Change name or package
- Name: app/src/main/res/values/strings.xml
- Package id: applicationId and namespace in app/build.gradle.kts (must be unique on Play).
