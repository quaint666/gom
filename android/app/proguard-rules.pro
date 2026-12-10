# What R8 must not rename or remove in a release build.

# WebRTC's native code finds its Java classes and methods by name, and the library ships no rules of its own. Without these a call
# crashes as it starts.
-keep class org.webrtc.** { *; }
-keep class org.jni_zero.** { *; }
# The library refers to this class and does not ship it (150.7871.09); an unshrunk build runs without it.
-dontwarn org.jni_zero.JniZeroJni

# Play turns a crash's renamed lines back with the mapping file in the bundle; these keep the line numbers to turn back.
-keepattributes SourceFile,LineNumberTable
