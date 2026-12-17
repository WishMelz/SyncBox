package com.theo.syncbox

import android.app.Activity
import android.content.Intent
import android.net.Uri
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    companion object {
        private const val REQUEST_SAVE_DOCUMENT = 7301
    }

    private var pending: MethodChannel.Result? = null
    private var bytes: ByteArray? = null
    private var pickerPauseSeen: Boolean = false
    private var linksChannel: MethodChannel? = null
    private var filesChannel: MethodChannel? = null

    private fun clearPendingSave(notifyCancelled: Boolean) {
        val stale = pending
        pending = null
        bytes = null
        pickerPauseSeen = false
        if (notifyCancelled && stale != null) {
            runCatching { stale.success(false) }
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        linksChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "syncbox/links").apply {
            setMethodCallHandler { call, result ->
                when (call.method) {
                    "open" -> {
                        try {
                            val uri = Uri.parse(call.arguments as? String ?: "")
                            if (uri.scheme?.lowercase() !in listOf("http", "https") || uri.host.isNullOrEmpty()) {
                                result.error("invalid", "无效链接", null)
                            } else {
                                startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                                result.success(true)
                            }
                        } catch (e: Exception) {
                            result.error("open", "无法打开链接", null)
                        }
                    }
                    "openOtpauth" -> {
                        try {
                            val uri = Uri.parse(call.arguments as? String ?: "")
                            if (uri.scheme?.lowercase() != "otpauth") {
                                result.error("invalid", "无效验证器链接", null)
                            } else {
                                startActivity(Intent(Intent.ACTION_VIEW, uri))
                                result.success(true)
                            }
                        } catch (e: Exception) {
                            result.error("unavailable", "未找到验证器应用", null)
                        }
                    }
                    else -> result.notImplemented()
                }
            }
        }
        filesChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "syncbox/files").apply {
            setMethodCallHandler { call, result ->
                if (call.method != "save") {
                    result.notImplemented()
                    return@setMethodCallHandler
                }
                if (pending != null) {
                    if (pickerPauseSeen) {
                        // A previous picker returned to this activity without delivering
                        // onActivityResult; release stale state instead of staying busy forever.
                        clearPendingSave(notifyCancelled = true)
                    } else {
                        result.error("busy", "请先完成上次保存", null)
                        return@setMethodCallHandler
                    }
                }
                val data = call.argument<ByteArray>("bytes")
                if (data == null) {
                    result.error("invalid", "文件内容无效", null)
                    return@setMethodCallHandler
                }
                pending = result
                bytes = data
                pickerPauseSeen = false
                try {
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "application/octet-stream"
                        putExtra(Intent.EXTRA_TITLE, call.argument<String>("name") ?: "attachment")
                    }
                    startActivityForResult(intent, REQUEST_SAVE_DOCUMENT)
                } catch (e: Throwable) {
                    clearPendingSave(notifyCancelled = false)
                    result.error("save", e.message ?: "无法打开保存窗口", null)
                }
            }
        }
    }

    override fun onPause() {
        super.onPause()
        if (pending != null) {
            pickerPauseSeen = true
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_SAVE_DOCUMENT) return
        val result = pending
        val payload = bytes
        pending = null
        bytes = null
        pickerPauseSeen = false
        if (result == null) return
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null || payload == null) {
            runCatching { result.success(false) }
            return
        }
        Thread {
            try {
                val output = contentResolver.openOutputStream(uri) ?: throw Exception("无法写入文件")
                output.use { it.write(payload) }
                runOnUiThread { runCatching { result.success(true) } }
            } catch (e: Throwable) {
                runOnUiThread { runCatching { result.error("save", e.message ?: "文件写入失败", null) } }
            }
        }.start()
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        clearPendingSave(notifyCancelled = false)
        linksChannel?.setMethodCallHandler(null)
        filesChannel?.setMethodCallHandler(null)
        linksChannel = null
        filesChannel = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun onDestroy() {
        clearPendingSave(notifyCancelled = false)
        super.onDestroy()
    }
}
