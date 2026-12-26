package io.github.quaint666.gom.core

/** Seconds to wait before each try of reaching Gom, on both apps' "cannot reach Gom" screens; the last repeats (PLT-17). */
val RETRY_STEPS = intArrayOf(1, 5, 15, 60)
