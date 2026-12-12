//! [`ServerClient`]: authenticated catalog, playback and artwork calls for
//! one signed-in session.

use std::io::Read;

use serde::de::DeserializeOwned;
use serde_json::Value;

use super::{agent, call_response, read_error, ServerError, ROUTES};
use super::{
    ServerDetail, ServerHome, ServerItems, ServerPlay, ServerSession, ServerSkipBehaviorState,
    ServerSkips,
};

const MAX_ARTWORK_BYTES: u64 = 32 * 1024 * 1024;

/// API calls for one signed-in session.
#[derive(Clone)]
pub struct ServerClient {
    pub session: ServerSession,
    agent: ureq::Agent,
}

impl ServerClient {
    pub fn new(session: ServerSession) -> Self {
        if let Some(certificate) = session.trusted_certificate() {
            crate::server_trust::trust(certificate);
        }
        Self {
            session,
            agent: agent(),
        }
    }

    fn url(&self, path: &str) -> String {
        format!(
            "{}{}",
            self.session.address,
            if path.starts_with('/') {
                path.to_string()
            } else {
                format!("/{path}")
            }
        )
    }

    fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, ServerError> {
        let request = self
            .agent
            .get(&self.url(path))
            .set("Authorization", &format!("Bearer {}", self.session.token));
        call_response(request.call())
    }

    pub fn home(&self) -> Result<ServerHome, ServerError> {
        self.get(ROUTES.home)
    }

    pub fn items(
        &self,
        kind: Option<&str>,
        offset: usize,
        limit: usize,
    ) -> Result<ServerItems, ServerError> {
        let mut path = format!("{}?offset={offset}&limit={limit}", ROUTES.items);
        if let Some(kind) = kind {
            path.push_str(&format!("&kind={kind}"));
        }
        self.get(&path)
    }

    pub fn detail(&self, id: &str) -> Result<ServerDetail, ServerError> {
        self.get(&format!("{}/{id}", ROUTES.items))
    }

    pub fn play(&self, file_id: i64) -> Result<ServerPlay, ServerError> {
        self.get(&format!("{}/{file_id}?native=1", ROUTES.play))
    }

    pub fn skips(&self, file_id: i64) -> Result<ServerSkips, ServerError> {
        self.get(&format!("/api/skip-segments/{file_id}"))
    }

    pub fn report_skip_behavior(
        &self,
        file_id: i64,
        kind: &str,
        action: &str,
    ) -> Result<ServerSkipBehaviorState, ServerError> {
        let request = self
            .agent
            .post(&self.url(&format!("/api/skip-segments/{file_id}/behavior")))
            .set("Authorization", &format!("Bearer {}", self.session.token))
            .send_json(serde_json::json!({
                "kind": kind,
                "action": action,
            }));
        call_response(request)
    }

    pub fn progress(
        &self,
        item_id: i64,
        position: f64,
        duration: Option<f64>,
        played: bool,
    ) -> Result<(), ServerError> {
        let request = self
            .agent
            .post(&self.url(ROUTES.progress))
            .set("Authorization", &format!("Bearer {}", self.session.token))
            .send_json(serde_json::json!({
                "itemId": item_id,
                "position": position,
                "duration": duration,
                "played": played
            }));
        let _: Value = call_response(request)?;
        Ok(())
    }

    pub fn set_watched(&self, item_id: i64, played: bool) -> Result<(), ServerError> {
        let request = self
            .agent
            .post(&self.url(&format!("/api/watch/{item_id}/played")))
            .set("Authorization", &format!("Bearer {}", self.session.token))
            .send_json(serde_json::json!({ "played": played }));
        let _: Value = call_response(request)?;
        Ok(())
    }

    pub fn image(&self, path: &str) -> Result<Vec<u8>, ServerError> {
        let url = if path.starts_with("http://") || path.starts_with("https://") {
            path.to_string()
        } else if path.starts_with('/') {
            format!("{}{}", self.session.address, path)
        } else {
            format!("{}/{}", self.session.address, path)
        };
        let request = self.agent.get(&url);
        let same_server = url
            .strip_prefix(self.session.address.trim_end_matches('/'))
            .is_some_and(|path| path.starts_with('/'));
        let request = if same_server {
            request.set("Authorization", &format!("Bearer {}", self.session.token))
        } else {
            request
        };
        let response = request.call().map_err(|error| match error {
            ureq::Error::Status(_, response) => read_error(response),
            ureq::Error::Transport(error) => ServerError::transport(error),
        })?;
        let mut bytes = Vec::new();
        response
            .into_reader()
            .take(MAX_ARTWORK_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| ServerError::network(error.to_string()))?;
        if bytes.len() as u64 > MAX_ARTWORK_BYTES {
            return Err(ServerError::network("The server artwork is too large."));
        }
        Ok(bytes)
    }

    pub fn stream_url(&self, file_id: i64) -> String {
        self.url(&format!("/api/stream/{file_id}/original"))
    }

    pub fn stream_headers(&self) -> Vec<(String, String)> {
        vec![(
            "Authorization".into(),
            format!("Bearer {}", self.session.token),
        )]
    }
}
