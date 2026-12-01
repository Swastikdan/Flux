package expo.modules.fluxdownloads

import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

internal data class DownloadProbe(
  val expectedBytes: Long?,
  val ranges: Boolean,
  val etag: String?,
  val contentType: String?,
)

/** Reads content length and byte-range support from the signed URL. */
internal fun probeDownload(client: OkHttpClient, url: String): DownloadProbe {
  var expected: Long? = null
  var ranges = false
  var etag: String? = null
  var contentType: String? = null
  try {
    val head = client.newCall(Request.Builder().url(url).head().build()).execute()
    head.use { response ->
      if (response.isSuccessful) {
        expected = response.header("Content-Length")?.toLongOrNull()?.takeIf { it > 0 }
        ranges = response.header("Accept-Ranges")?.contains("bytes", ignoreCase = true) == true
        etag = response.header("ETag")
        contentType = response.header("Content-Type")
      }
    }
  } catch (_: Exception) {
    // Some signed URLs reject HEAD; try a one-byte GET below.
  }
  if (expected == null || !ranges) {
    try {
      val range = client.newCall(
        Request.Builder().url(url).header("Range", "bytes=0-0").build(),
      ).execute()
      range.use { response ->
        if (response.code == 206) {
          ranges = true
          response.header("Content-Range")
            ?.substringAfter('/', "")
            ?.toLongOrNull()
            ?.takeIf { it > 0 }
            ?.let { expected = it }
        }
        if (contentType == null) contentType = response.header("Content-Type")
        if (etag == null) etag = response.header("ETag")
      }
    } catch (_: Exception) {
      // A plain download will still work.
    }
  }
  return DownloadProbe(expected, ranges, etag, contentType)
}

internal fun validateDownload(file: File, expected: Long?, exact: Boolean): Pair<String, String> {
  if (!file.exists() || file.length() <= 0L) {
    throw IOException("The downloaded file is empty.")
  }
  if (exact && expected != null && file.length() != expected) {
    throw IOException("The download is incomplete (${file.length()} of $expected bytes).")
  }
  val head = ByteArray(64)
  RandomAccessFile(file, "r").use { input ->
    val read = input.read(head)
    if (read <= 0) throw IOException("The downloaded file is empty.")
  }
  val ascii = String(head, Charsets.ISO_8859_1).lowercase()
  if (ascii.contains("<html") || ascii.contains("<!doctype")) {
    throw IOException("The source returned an error page instead of a video.")
  }
  val container = when {
    head[0].toInt() == 0x1a && head[1].toInt() == 0x45 &&
      head[2].toInt() == 0xdf && head[3].toInt() == 0xa3 -> "mkv"
    head[0].toInt() == 0x52 && head[1].toInt() == 0x49 &&
      head[2].toInt() == 0x46 && head[3].toInt() == 0x46 -> "avi"
    head[4].toInt() == 0x66 && head[5].toInt() == 0x74 &&
      head[6].toInt() == 0x79 && head[7].toInt() == 0x70 -> "mp4"
    head[0].toInt() == 0x47 -> "ts"
    else -> throw IOException("The downloaded file is not a supported video container.")
  }
  val extension = if (container == "mkv" && file.name.endsWith(".webm", ignoreCase = true)) {
    "webm"
  } else {
    container
  }
  return container to extension
}
