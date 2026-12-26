package io.github.quaint666.gom.core.send

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import io.github.quaint666.gom.core.Gom
import kotlin.concurrent.thread

private const val UPLOAD_JOB = 1

/** The app's application, which holds the one [Gom]: a job may be what starts the app. */
interface GomHolder {
    val gom: Gom
}

/**
 * Android's background job that sends the tray up, so that it goes on after the app is left (MED-33). Android's own JobScheduler:
 * it runs at once while there is a connection, and again later when an upload could not get through.
 */
class UploadJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        val tray = (application as GomHolder).gom.tray
        thread { jobFinished(params, tray.upload()) }
        return true
    }

    /** Android takes the job back (no connection, or its time is up): what waits is sent when it is given again. */
    override fun onStopJob(params: JobParameters): Boolean {
        (application as GomHolder).gom.tray.stop()
        return true
    }
}

fun scheduleUploads(context: Context) {
    val job = JobInfo.Builder(UPLOAD_JOB, ComponentName(context, UploadJob::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build()
    context.getSystemService(JobScheduler::class.java).schedule(job)
}
