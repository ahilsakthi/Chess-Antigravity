# R8 rules for release builds (BRD M8 "R8/proguard rules for plugins").
# Capacitor's consumer rules already keep @CapacitorPlugin classes, @PluginMethod methods and
# @ActivityCallback/@PermissionCallback methods (found by reflection). We keep our plugins explicitly
# as defence in depth, plus WorkManager workers (instantiated by class name) and our service.

-keep class org.grandmasterforge.app.** extends com.getcapacitor.Plugin { *; }
-keep class org.grandmasterforge.app.background.LichessSyncWorker { <init>(android.content.Context, androidx.work.WorkerParameters); }
-keep class org.grandmasterforge.app.background.AnalysisService { *; }

# @capacitor-community/sqlite + SQLCipher use JNI and reflection.
-keep class net.zetetic.** { *; }
-keep class com.getcapacitor.community.database.sqlite.** { *; }

# Keep line numbers for readable crash reports the player can share.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Compile-time-only annotations referenced by Tink (via androidx.security-crypto) and other libraries. They are not shipped in the APK;
# R8 fails the release build with "Missing class" unless told to ignore them (first CI release build, 6 Dec 2026).
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn javax.annotation.concurrent.**
