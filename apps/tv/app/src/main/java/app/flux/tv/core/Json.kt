package app.flux.tv.core

import org.json.JSONArray
import org.json.JSONObject

fun JSONObject.str(key: String): String? =
    if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }

fun JSONObject.int(key: String): Int? =
    if (isNull(key) || !has(key)) null else (opt(key) as? Number)?.toInt() ?: optString(key).toIntOrNull()

fun JSONObject.double(key: String): Double? =
    if (isNull(key) || !has(key)) null else (opt(key) as? Number)?.toDouble() ?: optString(key).toDoubleOrNull()

fun JSONObject.bool(key: String): Boolean = optBoolean(key, false)

fun JSONObject.obj(key: String): JSONObject? = if (isNull(key)) null else optJSONObject(key)

inline fun <T> JSONArray?.mapObjects(transform: (JSONObject) -> T?): List<T> {
    if (this == null) return emptyList()
    val out = ArrayList<T>(length())
    for (i in 0 until length()) optJSONObject(i)?.let(transform)?.let(out::add)
    return out
}

fun JSONArray?.strings(): List<String> {
    if (this == null) return emptyList()
    return (0 until length()).mapNotNull { optString(it).takeIf(String::isNotEmpty) }
}
