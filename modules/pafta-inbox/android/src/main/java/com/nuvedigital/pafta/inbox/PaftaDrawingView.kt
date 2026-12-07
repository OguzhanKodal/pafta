package com.nuvedigital.pafta.inbox

import android.content.Context
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.ByteArrayInputStream
import java.io.File

private const val origin = "https://appassets.androidplatform.net"
private const val page = "$origin/pafta/index.html"
private const val maxBytes = 30L * 1024 * 1024

class PaftaDrawingView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onMessage by EventDispatcher<Map<String, String>>()
  private val onFailure by EventDispatcher<Map<String, String>>()
  private var webView: WebView? = null

  fun open(id: String) {
    if (webView != null) return
    if (!id.matches(Regex("[a-z0-9-]+"))) {
      onFailure(mapOf("reason" to "read", "detail" to "Çizim kimliği geçersiz."))
      return
    }

    val drawing = File(context.filesDir, "pafta/$id/drawing.cad")
    val mimeTypes = mapOf(
      "index.html" to "text/html",
      "viewer.js" to "text/javascript",
      "parser.js" to "text/javascript",
      "libredwg-web.wasm" to "application/wasm",
    )

    try {
      val browser = WebView(context)
      webView = browser
      // Keep Canvas2D off the WebView GL functor, which can block Android input on driver stalls.
      browser.setLayerType(LAYER_TYPE_SOFTWARE, null)
      browser.setBackgroundColor(0xff0e0f12.toInt())
      browser.overScrollMode = OVER_SCROLL_NEVER
      with(browser.settings) {
        javaScriptEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        domStorageEnabled = false
      }
      browser.addJavascriptInterface(object {
        @JavascriptInterface
        fun postMessage(data: String) {
          if (data.length > 512_000) return
          browser.post { if (webView === browser) onMessage(mapOf("data" to data)) }
        }
      }, "PaftaBridge")
      browser.webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
          request.url.toString() != page

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
          val uri = request.url
          // Serve only bundled assets and the current private drawing at a synthetic HTTPS origin.
          val url = uri.toString()
          if (request.method == "GET" && url.startsWith("$origin/pafta/")) {
            val path = url.removePrefix("$origin/pafta/")
            try {
              if (path == "drawing.cad" && drawing.length() in 1L..maxBytes) {
                return WebResourceResponse("application/octet-stream", null, drawing.inputStream())
              }
              mimeTypes[path]?.let { mime ->
                return WebResourceResponse(mime, if (mime.startsWith("text/")) "UTF-8" else null,
                  context.assets.open("pafta/$path", android.content.res.AssetManager.ACCESS_STREAMING))
              }
            } catch (_: java.io.IOException) {
              // A missing or unreadable file is reported as an HTTP failure.
            }
          }
          return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(),
            ByteArrayInputStream(byteArrayOf()))
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
          if (request.isForMainFrame && webView === view) {
            onFailure(mapOf("reason" to "unknown", "detail" to "WebView ${error.errorCode}: ${error.description}"))
          }
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
          if (request.isForMainFrame && webView === view) {
            onFailure(mapOf("reason" to "unknown", "detail" to "WebView HTTP ${response.statusCode}"))
          }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
          if (webView === view) {
            dispose()
            onFailure(mapOf("reason" to "renderer",
              "detail" to "Android WebView renderer exited (didCrash=${detail.didCrash()}, priority=${detail.rendererPriorityAtExit()})"))
          }
          return true
        }
      }
      addView(browser, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      browser.loadUrl(page)
    } catch (error: RuntimeException) {
      dispose()
      onFailure(mapOf("reason" to "unknown", "detail" to error.toString()))
    }
  }

  fun send(command: String) {
    webView?.evaluateJavascript("window.pafta?.command($command);true;", null)
  }

  fun dispose() {
    val browser = webView ?: return
    webView = null
    removeView(browser)
    browser.destroy()
  }
}
