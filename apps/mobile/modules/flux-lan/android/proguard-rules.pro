# java.security instantiates the factory by class name.
-keep class expo.modules.fluxlan.PinnedTrustManagerFactory { <init>(); }
# X509TrustManagerExtensions finds this hostname-aware overload by reflection.
-keepclassmembers class expo.modules.fluxlan.PinnedTrustManager {
    public java.util.List checkServerTrusted(java.security.cert.X509Certificate[], java.lang.String, java.lang.String);
}
