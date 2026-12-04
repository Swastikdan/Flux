package app.flux.tv.online

import app.flux.tv.model.PlayTarget
import org.json.JSONObject

/** Vidy embed URL and bridge parsing, matching the mobile online player. */
object Vidy {
    const val ORIGIN = "https://www.vidy.st"
    private const val COLOR = "DC2626"

    fun url(target: PlayTarget.Online, resume: Int, autoNext: Boolean): String {
        val path = if (target.type == "tv") {
            "/tv/${target.tmdbId}/${target.season ?: 1}/${target.episode ?: 1}"
        } else "/movie/${target.tmdbId}"
        val query = buildList {
            add("autoplay=true")
            add("color=$COLOR")
            if (target.type == "tv") {
                add("nextEpisode=true")
                add("episodeSelector=true")
                add("autoplayNextEpisode=$autoNext")
            }
            if (resume > 0) add("progress=$resume")
        }.joinToString("&")
        return "$ORIGIN$path?$query"
    }

    /** Wrapper page: full-bleed iframe that forwards the player's postMessage events. */
    fun html(url: String): String {
        val safe = url.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;")
        return """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100vw;height:100vh;background:#000;overflow:hidden}iframe{display:block;width:100vw;height:100vh;border:0}</style></head><body><script>window.addEventListener("message",function(e){try{var d=e.data;window.FluxBridge&&FluxBridge.post(typeof d==="string"?d:JSON.stringify(d))}catch(x){}},false);</script><iframe id="p" title="Vidy video player" src="$safe" allow="encrypted-media; autoplay *; fullscreen *" allowfullscreen></iframe><script>document.getElementById("p").addEventListener("load",function(){this.focus()});</script></body></html>"""
    }

    /**
     * The player only shows its controls on pointer movement or seek keys, so a
     * remote's OK/Up/Down did nothing. A synthetic mousemove in the (same-origin)
     * player frame reveals them without seeking.
     */
    const val REVEAL_CONTROLS = "(function(){try{var d=document.getElementById('p').contentDocument;" +
        "var t=d.querySelector('video')||d.body;var w=d.documentElement.clientWidth,h=d.documentElement.clientHeight;" +
        "t.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:w/2+Math.random(),clientY:h/2}))}catch(e){}})()"

    data class Tick(
        val event: String,
        val currentTime: Double,
        val duration: Double,
        val tmdbId: Int,
        val type: String,
        val season: Int?,
        val episode: Int?,
    )

    fun parse(raw: String): Tick? {
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        if (json.optString("type") != "PLAYER_EVENT") return null
        val data = json.optJSONObject("data") ?: return null
        val type = data.optString("mediaType").takeIf { it == "tv" || it == "movie" } ?: return null
        val id = data.optInt("id").takeIf { it > 0 } ?: return null
        return Tick(
            event = data.optString("event", "timeupdate"),
            currentTime = data.optDouble("currentTime", 0.0).takeIf { it.isFinite() }?.coerceAtLeast(0.0) ?: 0.0,
            duration = data.optDouble("duration", 0.0).takeIf { it.isFinite() }?.coerceAtLeast(0.0) ?: 0.0,
            tmdbId = id,
            type = type,
            season = data.optInt("season").takeIf { it > 0 },
            episode = data.optInt("episode").takeIf { it > 0 },
        )
    }
}
