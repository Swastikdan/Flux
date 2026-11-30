# The JavaScript bridge used by the online player.
-keepclassmembers class app.flux.tv.online.WebPlayerBridge {
    @android.webkit.JavascriptInterface <methods>;
}
