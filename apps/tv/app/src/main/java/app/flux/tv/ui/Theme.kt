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

/** Flux's one brand face on every app: Schibsted Grotesk, with Black for display titles. */
val SchibstedGrotesk = FontFamily(
    Font(R.font.schibsted_grotesk_regular, FontWeight.Normal),
    Font(R.font.schibsted_grotesk_medium, FontWeight.Medium),
    Font(R.font.schibsted_grotesk_bold, FontWeight.SemiBold),
    Font(R.font.schibsted_grotesk_bold, FontWeight.Bold),
    Font(R.font.schibsted_grotesk_black, FontWeight.Black),
)

/**
 * The HeroUI dark tokens every Flux app draws with (mobile `global.css`, web
 * `styles.css`, macOS `theme.rs`). Monochrome accent: white on dark so the
 * artwork carries the colour.
 */
object FluxColors {
    /** `--background` */
    val Background = Color(0xFF060607)
    /** `--foreground` */
    val Ink = Color(0xFFFCFCFC)
    /** `--surface` */
    val Surface = Color(0xFF18181B)
    /** `--surface-secondary` */
    val Elevated = Color(0xFF232325)
    /** Artwork placeholder: the secondary surface, as on mobile cards. */
    val Placeholder = Elevated
    /** `--muted` */
    val Muted = Color(0xFF9F9FA9)
    /** Secondary control fill: foreground at 12%, as mobile's `bg-foreground/12`. */
    val Faint = Color(0x1FFCFCFC)
    /** Selected-but-unfocused control fill. */
    val Selected = Color(0x40FCFCFC)
    val Line = Color(0x14FCFCFC)
    /** The Flux mark's blue: the brand glyph and the splash loading bar. */
    val Mark = Color(0xFF0485F7)
    /** `--danger` */
    val Danger = Color(0xFFDB3B3E)
    /** Canvas at a given opacity, for scrims over artwork. */
    fun scrim(alpha: Float) = Background.copy(alpha = alpha)
}

/** Motion scale shared with mobile: ease-out curve, quick exits, slightly longer entries. */
object Motion {
    val EaseOut = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    val fast get() = if (Device.lowRam) 90 else 140
    val enter get() = if (Device.lowRam) 140 else 260
    val exit get() = if (Device.lowRam) 70 else 110
}

private fun TextStyle.schibstedGrotesk(weight: FontWeight? = null) =
    copy(fontFamily = SchibstedGrotesk, fontWeight = weight ?: fontWeight, letterSpacing = 0.sp)

private val FluxTypography = Typography().run {
    Typography(
        displayLarge = displayLarge.schibstedGrotesk(FontWeight.Black),
        displayMedium = displayMedium.schibstedGrotesk(FontWeight.Black),
        displaySmall = displaySmall.schibstedGrotesk(FontWeight.Bold),
        headlineLarge = headlineLarge.schibstedGrotesk(FontWeight.Bold),
        headlineMedium = headlineMedium.schibstedGrotesk(FontWeight.Bold),
        headlineSmall = headlineSmall.schibstedGrotesk(FontWeight.Bold),
        titleLarge = titleLarge.schibstedGrotesk(FontWeight.Bold),
        titleMedium = titleMedium.schibstedGrotesk(FontWeight.Bold),
        titleSmall = titleSmall.schibstedGrotesk(FontWeight.Medium),
        bodyLarge = bodyLarge.schibstedGrotesk(FontWeight.Normal),
        bodyMedium = bodyMedium.schibstedGrotesk(FontWeight.Normal),
        bodySmall = bodySmall.schibstedGrotesk(FontWeight.Normal),
        labelLarge = labelLarge.schibstedGrotesk(FontWeight.Medium),
        labelMedium = labelMedium.schibstedGrotesk(FontWeight.Medium),
        labelSmall = labelSmall.schibstedGrotesk(FontWeight.Medium),
    )
}

/** Hero title when a title has no logo artwork: Schibsted Grotesk Black, tight, title case. */
val DisplayTitle = TextStyle(fontFamily = SchibstedGrotesk, fontWeight = FontWeight.Black, fontSize = 48.sp, lineHeight = 52.sp, letterSpacing = (-1.2).sp)

@Composable
fun FluxTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = FluxColors.Ink,
            onPrimary = FluxColors.Background,
            background = FluxColors.Background,
            surface = FluxColors.Surface,
            surfaceVariant = FluxColors.Elevated,
            onSurface = FluxColors.Ink,
            onSurfaceVariant = FluxColors.Muted,
            onBackground = FluxColors.Ink,
            error = FluxColors.Danger,
            border = FluxColors.Ink,
        ),
        typography = FluxTypography,
    ) {
        CompositionLocalProvider(LocalContentColor provides FluxColors.Ink, content = content)
    }
}
