package io.github.quaint666.gom.core

import android.app.usage.StorageStatsManager
import android.content.Context
import android.os.Process
import android.os.StatFs
import android.os.storage.StorageManager
import java.io.File
import java.io.IOException

/** The phone's storage: all of it, what is free, and what Gom takes of it, the app itself included. */
data class PhoneRoom(val total: Long, val free: Long, val gom: Long) {
    companion object {
        /** Blocks: never on the main thread. */
        fun of(context: Context): PhoneRoom {
            val disk = StatFs(context.filesDir.path)
            // An app may ask this of itself without any permission.
            val taken = try {
                context.getSystemService(StorageStatsManager::class.java)
                    .queryStatsForPackage(StorageManager.UUID_DEFAULT, context.packageName, Process.myUserHandle())
                    .let { it.appBytes + it.dataBytes }
            } catch (_: IOException) {
                0L
            }
            return PhoneRoom(disk.totalBytes, disk.availableBytes, taken)
        }
    }
}

/** How much room the files of [folder] take, those inside its folders too. */
fun roomOf(folder: File): Long = folder.walkBottomUp().filter { it.isFile }.sumOf { it.length() }

/** Empties [folder], which stays. */
fun empty(folder: File) {
    for (file in folder.listFiles().orEmpty()) file.deleteRecursively()
}
