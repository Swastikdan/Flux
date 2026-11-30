package app.flux.tv.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.tv.material3.LocalContentColor
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Typography
import androidx.tv.material3.darkColorScheme
import app.flux.tv.R
import app.flux.tv.core.Device

/** Flux's brand faces: Archivo for UI, Anton for uppercase display titles (as on web). */
val Archivo = FontFamily(
    Font(R.font.archivo_regular, FontWeight.Normal),
    Font(R.font.archivo_medium, FontWeight.Medium),
    Font(R.font.archivo_bold, FontWeight.SemiBold),
    Font(R.font.archivo_bold, FontWeight.Bold),
    Font(R.font.archivo_black, FontWeight.Black),
)
val Anton = FontFamily(Font(R.font.anton_regular, FontWeight.Normal))

/** Monochrome accent like the mobile app: white on dark so artwork carries the colour. */
object FluxColors {
    val Background = Color(0xFF000000)
    val Surface = Color(0xFF141414)
    val Elevated = Color(0xFF1F1F1F)
    val Placeholder = Color(0xFF1A1A1A)
    val Muted = Color(0xFFA3A3A3)
    val Faint = Color(0x29FFFFFF)
    val Line = Color(0x33FFFFFF)
    /** Glow behind the brand mark (matches the web splash). */
    val Mark = Color(0xFF0485F7)
    val Danger = Color(0xFFF87171)
}

/** Motion scale shared with mobile: ease-out curve, quick exits, slightly longer entries. */
object Motion {
    val EaseOut = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    val fast get() = if (Device.lowRam) 90 else 140
    val enter get() = if (Device.lowRam) 140 else 260
    val exit get() = if (Device.lowRam) 70 else 110
}

private fun TextStyle.archivo(weight: FontWeight? = null) =
    copy(fontFamily = Archivo, fontWeight = weight ?: fontWeight, letterSpacing = 0.sp)

private val FluxTypography = Typography().run {
    Typography(
        displayLarge = displayLarge.archivo(FontWeight.Black),
        displayMedium = displayMedium.archivo(FontWeight.Black),
        displaySmall = displaySmall.archivo(FontWeight.Bold),
        headlineLarge = headlineLarge.archivo(FontWeight.Bold),
        headlineMedium = headlineMedium.archivo(FontWeight.Bold),
        headlineSmall = headlineSmall.archivo(FontWeight.Bold),
        titleLarge = titleLarge.archivo(FontWeight.Bold),
        titleMedium = titleMedium.archivo(FontWeight.Bold),
        titleSmall = titleSmall.archivo(FontWeight.Medium),
        bodyLarge = bodyLarge.archivo(FontWeight.Normal),
        bodyMedium = bodyMedium.archivo(FontWeight.Normal),
        bodySmall = bodySmall.archivo(FontWeight.Normal),
        labelLarge = labelLarge.archivo(FontWeight.Medium),
        labelMedium = labelMedium.archivo(FontWeight.Medium),
        labelSmall = labelSmall.archivo(FontWeight.Medium),
    )
}

/** Hero title when a title has no logo artwork. */
val DisplayTitle = TextStyle(fontFamily = Anton, fontSize = 52.sp, lineHeight = 50.sp, letterSpacing = 0.3.sp)

@Composable
fun FluxTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Color.White,
            onPrimary = Color.Black,
            background = FluxColors.Background,
            surface = FluxColors.Surface,
            onSurface = Color.White,
            onBackground = Color.White,
            border = Color.White,
        ),
        typography = FluxTypography,
    ) {
        CompositionLocalProvider(LocalContentColor provides Color.White, content = content)
    }
}
