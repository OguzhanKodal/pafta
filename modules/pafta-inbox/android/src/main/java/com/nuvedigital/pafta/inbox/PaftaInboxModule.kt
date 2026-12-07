package com.nuvedigital.pafta.inbox

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.ConcurrentLinkedQueue

class PaftaInboxModule : Module() {
  private val queue = ConcurrentLinkedQueue<Uri>()
  private var checkedInitial = false
  private var lastQueuedIntent: Intent? = null
  private val maxBytes = 30L * 1024 * 1024

  override fun definition() = ModuleDefinition {
    Name("PaftaInbox")
    Events("onDocument")

    OnNewIntent { intent ->
      documentUri(intent)?.let {
        synchronized(this@PaftaInboxModule) {
          lastQueuedIntent = intent
          queue.add(it)
        }
        sendEvent("onDocument")
      }
    }

    AsyncFunction("take") {
      val activity = appContext.currentActivity ?: return@AsyncFunction null
      val intent = activity.intent
      val uri = synchronized(this@PaftaInboxModule) {
        val launchUri = if (checkedInitial || intent === lastQueuedIntent) null else documentUri(intent)
        checkedInitial = true
        launchUri ?: queue.poll()
      } ?: return@AsyncFunction null
      val name = if (uri.scheme == "content") {
        try {
          activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
          }
        } catch (_: RuntimeException) {
          null
        }
      } else null
      stage(activity, uri, name ?: uri.lastPathSegment.orEmpty())
    }

    // Use the same bounded streaming copy for the picker. Expo can then return the URI
    // immediately instead of copying its contents in the activity-result callback.
    AsyncFunction("stage") { rawUri: String, name: String ->
      val uri = Uri.parse(rawUri)
      require(isLocal(uri)) { "scheme" }
      stage(requireNotNull(appContext.reactContext), uri, name)
    }
  }

  private fun stage(context: Context, uri: Uri, name: String): Map<String, Any> {
    val cache = File.createTempFile("pafta-inbox-", ".tmp", context.cacheDir)
    try {
      val source = context.contentResolver.openInputStream(uri) ?: error("unreadable")
      source.use { input ->
        cache.outputStream().use { output ->
          val buffer = ByteArray(128 * 1024)
          var total = 0L
          while (true) {
            val length = input.read(buffer)
            if (length < 0) break
            total += length
            require(total <= maxBytes) { "size" }
            output.write(buffer, 0, length)
          }
        }
      }
      return mapOf("uri" to Uri.fromFile(cache).toString(), "name" to name, "size" to cache.length())
    } catch (failure: Exception) {
      cache.delete()
      throw failure
    }
  }

  private fun documentUri(intent: Intent?): Uri? = when (intent?.action) {
    Intent.ACTION_VIEW -> intent.data?.takeIf(::isLocal)
    Intent.ACTION_SEND -> {
      val stream = if (Build.VERSION.SDK_INT >= 33) {
        intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
      } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
      }
      (stream ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri)?.takeIf(::isLocal)
    }
    else -> null
  }
  private fun isLocal(uri: Uri) = uri.scheme == "content" || uri.scheme == "file"
}
