//! The address the server actually bound to, for the status endpoint.

use parking_lot::RwLock;

#[derive(Clone, Default)]
pub struct Binding {
    pub bind: String,
    pub port: u16,
    /// The HTTPS listener's port, 0 while it is off.
    pub https_port: u16,
    pub lan_urls: Vec<String>,
}

static BINDING: RwLock<Option<Binding>> = RwLock::new(None);

pub fn set(binding: Binding) {
    *BINDING.write() = Some(binding);
}

pub fn binding() -> Binding {
    BINDING.read().clone().unwrap_or_default()
}
