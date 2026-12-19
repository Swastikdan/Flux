//! Server client tests against one-shot local HTTP listeners, plus ignored
//! live checks against a running server.

use std::io::{Read, Write};
use std::net::TcpListener;

use super::*;

fn respond_once(body: &'static str) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("listener");
    let port = listener.local_addr().expect("address").port();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let mut buffer = [0u8; 2048];
        let _ = stream.read(&mut buffer);
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let _ = stream.write_all(response.as_bytes());
    });
    port
}

#[test]
fn normalizes_loopback_and_lan_addresses() {
    assert_eq!(
        normalize_address("127.0.0.1:8765").unwrap(),
        "http://127.0.0.1:8765"
    );
    assert_eq!(
        normalize_address("192.168.1.10:8766").unwrap(),
        "https://192.168.1.10:8766"
    );
    assert_eq!(
        normalize_address("localhost.evil.org").unwrap(),
        "https://localhost.evil.org"
    );
    assert_eq!(
        normalize_address("[::1]:8765").unwrap(),
        "http://[::1]:8765"
    );
    assert_eq!(
        normalize_address("https://host/flux/?q=1").unwrap(),
        "https://host/flux"
    );
    for address in [
        "",
        "ftp://host",
        "https://user:pass@host",
        "bad host",
        "http://",
    ] {
        assert!(normalize_address(address).is_err());
    }
}

#[test]
fn probe_reads_the_server_status() {
    let port = respond_once(
        r#"{"version":"1.0.0","serverId":"server-1","setupComplete":true,"ownerCreated":true}"#,
    );
    let status = probe(&format!("http://127.0.0.1:{port}")).expect("probe");
    assert_eq!(status["serverId"], "server-1");
}

#[test]
fn login_response_becomes_a_storable_session() {
    let value = serde_json::json!({
        "token": "token-1",
        "serverId": "server-1",
        "user": { "id": 3, "username": "owner", "role": "admin" },
        "device": { "id": "device-1", "name": "Flux for Mac" }
    });
    let session = session_from("http://127.0.0.1:8765".into(), value).expect("session");
    assert_eq!(session.token, "token-1");
    assert_eq!(session.server_id, "server-1");
    assert_eq!(session.user.username, "owner");
    assert_eq!(session.device.id, "device-1");
    let profile = tempfile::tempdir().unwrap();
    let file = crate::credentials::CredentialFile::new(profile.path(), "server.json");
    file.save(&serde_json::to_vec(&session).unwrap()).unwrap();
    let saved: ServerSession = serde_json::from_str(&file.read().unwrap().unwrap()).unwrap();
    assert_eq!(saved.token, session.token);
    assert_eq!(saved.address, session.address);
    file.clear().unwrap();
    assert!(file.read().unwrap().is_none());

    let mut numeric = serde_json::to_value(&session).unwrap();
    numeric["device"]["id"] = 42.into();
    assert_eq!(
        session_from(session.address, numeric).unwrap().device.id,
        "42"
    );
}

#[test]
fn artwork_authentication_stays_on_the_paired_origin() {
    use std::io::{BufRead, BufReader};

    let receiver = || {
        let listener = TcpListener::bind("127.0.0.1:0").expect("listener");
        let port = listener.local_addr().expect("address").port();
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let mut reader = BufReader::new(&mut stream);
            let mut auth = None;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).expect("header") == 0 || line.trim().is_empty() {
                    break;
                }
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("authorization") {
                        auth = Some(value.trim().to_owned());
                    }
                }
            }
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nart")
                .expect("response");
            auth
        });
        (format!("http://127.0.0.1:{port}"), worker)
    };
    let (address, paired) = receiver();
    let (other_address, external) = receiver();
    let session = session_from(
        address,
        serde_json::json!({
            "token": "test-token",
            "serverId": "server-1",
            "user": { "id": 3, "username": "owner", "role": "admin" },
            "device": { "id": "device-1", "name": "Flux for Mac" }
        }),
    )
    .expect("session");
    let client = ServerClient::new(session);

    assert_eq!(client.image("/poster.jpg").expect("paired artwork"), b"art");
    assert_eq!(
        paired.join().expect("paired server").as_deref(),
        Some("Bearer test-token")
    );
    assert_eq!(
        client
            .image(&format!("{other_address}/poster.jpg"))
            .expect("external artwork"),
        b"art"
    );
    assert_eq!(external.join().expect("external server"), None);
}

/// Manual end-to-end check against a running packaged server:
/// `FLUX_TEST_SERVER=http://127.0.0.1:8898 FLUX_TEST_USER=owner
///  FLUX_TEST_PASSWORD=... cargo test --locked server_live -- --ignored`
/// Pairs with a LAN listener's self-signed certificate:
/// `FLUX_TEST_LAN=https://<ip>:8766 FLUX_TEST_CODE=<pairing code> cargo test --locked lan_pinning -- --ignored`
#[test]
#[ignore]
fn live_lan_pinning() {
    let address = std::env::var("FLUX_TEST_LAN").expect("FLUX_TEST_LAN");
    let code = std::env::var("FLUX_TEST_CODE").expect("FLUX_TEST_CODE");
    let untrusted = pair(&address, &code).expect_err("an unknown certificate must be refused");
    let certificate = untrusted.certificate.expect("the refused certificate");
    crate::server_trust::trust(certificate.clone());
    let mut session = pair(&address, &code).expect("pairs once trusted");
    session.certificate = Some(certificate.pem());
    let client = ServerClient::new(session);
    client
        .items(None, 0, 1)
        .expect("catalog over the pinned connection");
    let path = crate::server_trust::ca_file(&certificate).expect("CA file");
    println!(
        "fingerprint {}\nca {}\nstream {}\ntoken {}",
        certificate.fingerprint,
        path.display(),
        client.stream_url(1),
        client.session.token
    );
}

#[test]
#[ignore]
fn live_server_round_trip() {
    let address = std::env::var("FLUX_TEST_SERVER").expect("FLUX_TEST_SERVER");
    let username = std::env::var("FLUX_TEST_USER").expect("FLUX_TEST_USER");
    let password = std::env::var("FLUX_TEST_PASSWORD").expect("FLUX_TEST_PASSWORD");
    let session = login(&address, &username, &password).expect("login");
    let client = ServerClient::new(session);
    let home = client.home().expect("home");
    let movies = client.items(Some("movie"), 0, 20).expect("movies");
    assert!(home.featured.is_some() || !home.rows.is_empty() || !movies.items.is_empty());
    if let Some(card) = movies.items.first().or(home.featured.as_ref()) {
        if let Some(file_id) = card.file_id {
            let play = client.play(file_id).expect("play");
            assert_eq!(play.file_id, file_id);
        }
    }
}
