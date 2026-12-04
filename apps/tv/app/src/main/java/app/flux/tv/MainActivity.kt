package app.flux.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import app.flux.tv.ui.FluxTheme
import app.flux.tv.ui.screens.App

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            FluxTheme {
                // The window background (themes.xml) already paints the app colour.
                App()
            }
        }
    }
}
