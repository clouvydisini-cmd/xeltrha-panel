# Keep WebView JS/Android interfaces and Kotlin runtime classes intact
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
