//! Native Mac app variants.
//!
//! One executable is packaged into two bundles: the Beta preview and the
//! stable Flux client. The bundle path selects the variant, so a local build
//! still behaves like Beta while the stable bundle has its own identity and
//! data directory. `FLUX_APP_VARIANT` overrides detection for development.

use std::path::PathBuf;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppVariant {
    Beta,
    Flux,
}

impl AppVariant {
    pub fn detect() -> Self {
        match std::env::var("FLUX_APP_VARIANT")
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "beta" => return Self::Beta,
            "flux" | "unified" => return Self::Flux,
            _ => {}
        }
        let executable = std::env::current_exe().unwrap_or_default();
        let path = executable.to_string_lossy();
        if path.contains("/Flux.app/") {
            Self::Flux
        } else {
            Self::Beta
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Beta => "Flux Beta",
            Self::Flux => "Flux",
        }
    }

    pub fn bundle_id(self) -> &'static str {
        match self {
            Self::Beta => "com.flux.beta",
            Self::Flux => "com.flux.desktop",
        }
    }

    pub fn version(self) -> &'static str {
        match self {
            Self::Beta => env!("CARGO_PKG_VERSION"),
            Self::Flux => option_env!("FLUX_APP_VERSION").unwrap_or("1.1.0"),
        }
    }

    /// Directory below `~/Library/Application Support`.
    pub fn data_subdir(self) -> PathBuf {
        match self {
            Self::Beta => PathBuf::from("Flux Player"),
            // Keep the native catalog separate from the standalone Flux
            // Server store in the parent directory.
            Self::Flux => PathBuf::from("Flux").join("Player"),
        }
    }

    /// The stable client can connect to an external Flux Server.
    pub fn supports_server(self) -> bool {
        matches!(self, Self::Flux)
    }

    pub fn tag_prefix(self) -> &'static str {
        match self {
            Self::Beta => "flux-beta-v",
            Self::Flux => "flux-v",
        }
    }

    pub fn asset_prefix(self) -> &'static str {
        match self {
            Self::Beta => "Flux-Beta",
            Self::Flux => "Flux",
        }
    }

    pub fn user_agent(self) -> &'static str {
        match self {
            Self::Beta => "Flux-Beta",
            Self::Flux => "Flux",
        }
    }
}

pub fn current() -> AppVariant {
    AppVariant::detect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_client_has_its_own_identity_and_data() {
        assert_eq!(AppVariant::Flux.name(), "Flux");
        assert_eq!(AppVariant::Flux.bundle_id(), "com.flux.desktop");
        assert_eq!(AppVariant::Flux.version(), option_env!("FLUX_APP_VERSION").unwrap_or("1.1.0"));
        assert!(AppVariant::Flux.supports_server());
        assert_ne!(AppVariant::Flux.data_subdir(), AppVariant::Beta.data_subdir());
    }
}
