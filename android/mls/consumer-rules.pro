# For an app that shrinks its code: JNA and UniFFI's bindings are found by name from native code.
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class io.github.quaint666.gom.mls.** { *; }
-dontwarn java.awt.**
