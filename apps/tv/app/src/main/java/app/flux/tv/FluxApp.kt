package app.flux.tv

import android.app.Application
import app.flux.tv.core.Device
import app.flux.tv.core.Http
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache

class FluxApp : Application(), ImageLoaderFactory {
    override fun onCreate() {
        super.onCreate()
        Device.init(this)
        Flux.init(this)
    }

    /**
     * Bitmaps are the biggest heap cost on TV. Low-RAM devices get a small
     * memory cache and RGB_565 decoding (half the bytes per pixel); Coil
     * already trims the memory cache on onTrimMemory.
     */
    override fun newImageLoader(): ImageLoader = ImageLoader.Builder(this)
        .okHttpClient(Http.client)
        .memoryCache {
            MemoryCache.Builder(this).maxSizePercent(if (Device.lowRam) 0.12 else 0.2).build()
        }
        .diskCache {
            DiskCache.Builder()
                .directory(cacheDir.resolve("images"))
                .maxSizeBytes(if (Device.lowRam) 64L * 1024 * 1024 else 192L * 1024 * 1024)
                .build()
        }
        .allowRgb565(Device.lowRam)
        .crossfade(!Device.lowRam)
        .respectCacheHeaders(false)
        .build()
}
