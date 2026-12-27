package io.github.quaint666.gom.core.screens

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Size
import android.view.Surface
import android.view.TextureView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

/** How often a frame is read, as the web's. */
private const val FRAME_MS = 250L
private const val WIDE = 1280
private const val HIGH = 960

/** Asks for the camera when first shown, and runs it only while this is on screen and in front; nothing it sees is kept. */
@Composable
internal fun CameraScanner(found: (String) -> Unit, failed: () -> Unit) {
    val context = LocalContext.current
    var granted by remember { mutableStateOf(context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) granted = true else failed() }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }
    if (!granted) return
    val read by rememberUpdatedState(found)
    val refused by rememberUpdatedState(failed)
    var texture by remember { mutableStateOf<SurfaceTexture?>(null) }
    AndroidView(
        factory = {
            TextureView(it).apply {
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
                        texture = surface
                    }

                    override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {}

                    override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                        texture = null
                        return true
                    }

                    override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}
                }
            }
        },
        modifier = Modifier.fillMaxWidth().aspectRatio(HIGH.toFloat() / WIDE),
    )
    LifecycleResumeEffect(texture) {
        val camera = texture?.let { CameraReading(context, it, { code -> read(code) }, { refused() }) }
        camera?.open()
        onPauseOrDispose { camera?.close() }
    }
}

/** One run of the back camera: a preview into [texture], and its frames looked through for a QR code. */
private class CameraReading(private val context: Context, private val texture: SurfaceTexture, private val found: (String) -> Unit,
    private val failed: () -> Unit) {
    private val thread = HandlerThread("gom-scan").apply { start() }
    private val handler = Handler(thread.looper)
    private var device: CameraDevice? = null
    private var reader: ImageReader? = null
    private var preview: Surface? = null
    private var closed = false
    private var last = 0L

    fun open() {
        if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return failed()
        try {
            val manager = context.getSystemService(CameraManager::class.java)
            val id = manager.cameraIdList.firstOrNull {
                manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: manager.cameraIdList.firstOrNull() ?: return failed()
            val sizes = manager.getCameraCharacteristics(id).get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                ?.getOutputSizes(ImageFormat.YUV_420_888).orEmpty()
            val size: Size = sizes.filter { it.width <= WIDE && it.width * HIGH == it.height * WIDE }.maxByOrNull { it.width }
                ?: sizes.filter { it.width <= WIDE }.maxByOrNull { it.width * it.height } ?: return failed()
            texture.setDefaultBufferSize(size.width, size.height)
            preview = Surface(texture)
            reader = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2).apply {
                setOnImageAvailableListener({ from -> from.acquireLatestImage()?.use(::look) }, handler)
            }
            manager.openCamera(id, context.mainExecutor, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    if (closed) return camera.close()
                    device = camera
                    start(camera)
                }

                override fun onDisconnected(camera: CameraDevice) = camera.close()

                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    if (!closed) failed()
                }
            })
        } catch (_: CameraAccessException) {
            failed()
        }
    }

    private fun start(camera: CameraDevice) {
        val shown = preview ?: return
        val frames = reader?.surface ?: return
        val session = object : CameraCaptureSession.StateCallback() {
            override fun onConfigured(session: CameraCaptureSession) {
                if (closed) return
                try {
                    val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                        addTarget(shown)
                        addTarget(frames)
                        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                    }
                    session.setRepeatingRequest(request.build(), null, handler)
                } catch (_: CameraAccessException) {
                    failed()
                }
            }

            override fun onConfigureFailed(session: CameraCaptureSession) {
                if (!closed) failed()
            }
        }
        try {
            camera.createCaptureSession(SessionConfiguration(SessionConfiguration.SESSION_REGULAR,
                listOf(OutputConfiguration(shown), OutputConfiguration(frames)), context.mainExecutor, session))
        } catch (_: CameraAccessException) {
            failed()
        }
    }

    private fun look(image: Image) {
        val now = SystemClock.elapsedRealtime()
        if (now - last < FRAME_MS) return
        last = now
        // The first plane is the picture in grey, a row every `rowStride` bytes.
        val plane = image.planes[0]
        val grey = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it) }
        val source = PlanarYUVLuminanceSource(grey, plane.rowStride, image.height, 0, 0, image.width, image.height, false)
        val code = try {
            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source))).text
        } catch (_: ReaderException) {
            return
        }
        context.mainExecutor.execute { if (!closed) found(code) }
    }

    fun close() {
        closed = true
        device?.close()
        preview?.release()
        // On its own thread, after the frame it may be reading.
        handler.post { reader?.close() }
        thread.quitSafely()
    }
}
