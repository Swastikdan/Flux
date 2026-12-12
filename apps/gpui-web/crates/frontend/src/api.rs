//! Same-origin HTTP API client using browser `fetch` on `wasm32`.

use flux_gpui_shared::{
    AddLibraryRequest, AuthMeResponse, DetailResponse, FlagsUpdate, HomeResponse, ItemsResponse,
    LibrariesResponse, LoginRequest, LoginResponse, PlayResponse, ProgressUpdate, ScanResponse,
    SearchResponse, ServerStatus,
};
use serde::de::DeserializeOwned;
use serde::Serialize;

pub async fn server_status() -> Result<ServerStatus, String> {
    get_json("/api/server/status").await
}

pub async fn auth_me() -> Result<AuthMeResponse, String> {
    get_json("/api/auth/me").await
}

pub async fn login(username: &str, password: &str) -> Result<LoginResponse, String> {
    post_json(
        "/api/auth/login",
        &LoginRequest {
            username: username.to_string(),
            password: password.to_string(),
            name: Some("Flux GPUI Web".to_string()),
        },
    )
    .await
}

pub async fn home() -> Result<HomeResponse, String> {
    get_json("/api/home").await
}

pub async fn items(
    kind: Option<&str>,
    watchlist: bool,
    limit: usize,
) -> Result<ItemsResponse, String> {
    let mut url = format!("/api/items?offset=0&limit={limit}");
    if let Some(k) = kind {
        url.push_str(&format!("&kind={k}"));
    }
    if watchlist {
        url.push_str("&watchlist=1");
    }
    get_json(&url).await
}

pub async fn detail(id: &str) -> Result<DetailResponse, String> {
    get_json(&format!("/api/items/{id}")).await
}

pub async fn search(query: &str) -> Result<SearchResponse, String> {
    let encoded = encode_query(query);
    get_json(&format!("/api/search?q={encoded}")).await
}

pub async fn play(file_id: i64) -> Result<PlayResponse, String> {
    get_json(&format!("/api/play/{file_id}")).await
}

pub async fn report_progress(update: &ProgressUpdate) -> Result<(), String> {
    let _: serde_json::Value = post_json("/api/progress", update).await?;
    Ok(())
}

pub async fn update_flags(item_key: &str, update: &FlagsUpdate) -> Result<(), String> {
    let _: serde_json::Value = put_json(&format!("/api/items/{item_key}/flags"), update).await?;
    Ok(())
}

pub async fn libraries() -> Result<LibrariesResponse, String> {
    get_json("/api/libraries").await
}

pub async fn add_library(name: &str, kind: &str, path: &str) -> Result<(), String> {
    let _: serde_json::Value = post_json(
        "/api/libraries",
        &AddLibraryRequest {
            name: name.to_string(),
            kind: kind.to_string(),
            path: path.to_string(),
        },
    )
    .await?;
    Ok(())
}

pub async fn delete_library(id: i64) -> Result<(), String> {
    delete_empty(&format!("/api/libraries/{id}")).await
}

pub async fn scan_libraries() -> Result<ScanResponse, String> {
    post_json("/api/libraries/scan", &serde_json::json!({})).await
}

fn encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            b' ' => out.push_str("%20"),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

#[cfg(target_arch = "wasm32")]
async fn get_json<T: DeserializeOwned>(path: &str) -> Result<T, String> {
    send_request("GET", path, None).await
}

#[cfg(target_arch = "wasm32")]
async fn post_json<B: Serialize, T: DeserializeOwned>(path: &str, body: &B) -> Result<T, String> {
    let payload = serde_json::to_string(body).map_err(|e| e.to_string())?;
    send_request("POST", path, Some(payload)).await
}

#[cfg(target_arch = "wasm32")]
async fn put_json<B: Serialize, T: DeserializeOwned>(path: &str, body: &B) -> Result<T, String> {
    let payload = serde_json::to_string(body).map_err(|e| e.to_string())?;
    send_request("PUT", path, Some(payload)).await
}

#[cfg(target_arch = "wasm32")]
async fn delete_empty(path: &str) -> Result<(), String> {
    let _: serde_json::Value = send_request("DELETE", path, None).await?;
    Ok(())
}

#[cfg(target_arch = "wasm32")]
async fn send_request<T: DeserializeOwned>(
    method: &str,
    path: &str,
    body: Option<String>,
) -> Result<T, String> {
    use wasm_bindgen::JsCast;
    use wasm_bindgen::JsValue;
    use wasm_bindgen_futures::JsFuture;
    use web_sys::{Headers, Request, RequestCredentials, RequestInit, RequestMode, Response};

    let window = web_sys::window().ok_or_else(|| "Browser window unavailable".to_string())?;

    let opts = RequestInit::new();
    opts.set_method(method);
    opts.set_mode(RequestMode::SameOrigin);
    opts.set_credentials(RequestCredentials::SameOrigin);

    let headers = Headers::new().map_err(|e| format!("{e:?}"))?;
    let _ = headers.set("Accept", "application/json");
    if let Some(payload) = body {
        let _ = headers.set("Content-Type", "application/json");
        opts.set_body(&JsValue::from_str(&payload));
    }
    opts.set_headers(&headers);

    let request = Request::new_with_str_and_init(path, &opts)
        .map_err(|e| format!("Failed to build request: {e:?}"))?;

    let resp_val = JsFuture::from(window.fetch_with_request(&request))
        .await
        .map_err(|e| format!("Network request failed: {e:?}"))?;
    let resp: Response = resp_val
        .dyn_into()
        .map_err(|_| "Unexpected fetch response type".to_string())?;

    let text_promise = resp.text().map_err(|e| format!("Read body failed: {e:?}"))?;
    let text_val = JsFuture::from(text_promise)
        .await
        .map_err(|e| format!("Body stream failed: {e:?}"))?;
    let text = text_val.as_string().unwrap_or_default();

    if !resp.ok() {
        if let Ok(err_obj) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(msg) = err_obj.get("error").and_then(|v| v.as_str()) {
                return Err(msg.to_string());
            }
        }
        return Err(format!("HTTP {} for {path}", resp.status()));
    }

    serde_json::from_str(&text)
        .map_err(|err| format!("Invalid JSON from {path}: {err}"))
}

#[cfg(not(target_arch = "wasm32"))]
async fn get_json<T: DeserializeOwned>(path: &str) -> Result<T, String> {
    Err(format!("Native preview mode: build with Trunk for browser fetch ({path})"))
}

#[cfg(not(target_arch = "wasm32"))]
async fn post_json<B: Serialize, T: DeserializeOwned>(path: &str, _body: &B) -> Result<T, String> {
    Err(format!("Native preview mode: build with Trunk for browser fetch ({path})"))
}

#[cfg(not(target_arch = "wasm32"))]
async fn put_json<B: Serialize, T: DeserializeOwned>(path: &str, _body: &B) -> Result<T, String> {
    Err(format!("Native preview mode: build with Trunk for browser fetch ({path})"))
}

#[cfg(not(target_arch = "wasm32"))]
async fn delete_empty(path: &str) -> Result<(), String> {
    Err(format!("Native preview mode: build with Trunk for browser fetch ({path})"))
}
