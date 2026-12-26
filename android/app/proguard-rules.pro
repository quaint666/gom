# What R8 must not rename or remove in a release build.

# Play turns a crash's renamed lines back with the mapping file in the bundle; these keep the line numbers to turn back.
-keepattributes SourceFile,LineNumberTable
