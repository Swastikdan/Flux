use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;

pub fn version() -> &'static str {
    crate::variant::current().version()
}

use crate::endpoints;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum UpdateStatus {
    #[default]
    Idle,
    Checking,
    Current,
    Available {
        version: String,
        download: String,
        notes: String,
    },
    Downloading {
        percent: Option<u8>,
    },
    Installing,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateProgress {
    Downloading { downloaded: u64, total: Option<u64> },
    Installing,
}

impl UpdateProgress {
    pub fn download_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
        let total = total.filter(|&bytes| bytes > 0)?;
        Some(((downloaded.saturating_mul(100)) / total).min(100) as u8)
    }
}

pub fn check() -> anyhow::Result<UpdateStatus> {
    let variant = crate::variant::current();
    let current =
        version_number(variant.version()).ok_or_else(|| anyhow::anyhow!("Invalid app version"))?;
    if let Ok(feed) = std::env::var("FLUX_UPDATE_FEED") {
        if !feed.trim().is_empty() {
            return feed_status(&feed, current);
        }
    }
    let agent = endpoints::standard_agent();
    let releases_api = endpoints::releases_api();
    let downloads = endpoints::releases_downloads();
    let mut latest = None;
    for page in 1.. {
        let response = agent
            .get(&releases_api)
            .query("per_page", "100")
            .query("page", &page.to_string())
            .set("Accept", "application/vnd.github+json")
            .set("User-Agent", variant.user_agent())
            .call()?;
        let more = response
            .header("Link")
            .is_some_and(|link| link.contains("rel=\"next\""));
        let releases: Vec<Value> = serde_json::from_str(&response.into_string()?)?;
        for release in releases {
            let Some(tag) = release["tag_name"].as_str() else {
                continue;
            };
            let version = tag.strip_prefix(variant.tag_prefix()).or_else(|| {
                if variant != crate::variant::AppVariant::Flux {
                    return None;
                }
                let (version, build) = tag.strip_prefix('v')?.split_once("-build.")?;
                build.parse::<u64>().ok().map(|_| version)
            });
            let Some(version) = version else {
                continue;
            };
            let Some(number) = version_number(version) else {
                continue;
            };
            if number <= current || latest.as_ref().is_some_and(|(best, _)| number <= *best) {
                continue;
            }
            let name = format!("{}-{version}-mac-arm64.dmg", variant.asset_prefix());
            let download = format!("{downloads}/{tag}/{name}");
            let published = release["draft"] == false
                && release["assets"].as_array().is_some_and(|assets| {
                    assets
                        .iter()
                        .any(|asset| asset["browser_download_url"] == download)
                });
            if published {
                latest = Some((
                    number,
                    UpdateStatus::Available {
                        version: version.into(),
                        download,
                        notes: app_notes(
                            release["body"].as_str().unwrap_or_default(),
                            "### macOS player",
                        ),
                    },
                ));
            }
        }
        if !more {
            break;
        }
    }
    Ok(latest
        .map(|(_, status)| status)
        .unwrap_or(UpdateStatus::Current))
}

fn feed_status(feed: &str, current: [u64; 3]) -> anyhow::Result<UpdateStatus> {
    let text = if let Some(path) = local_path(feed) {
        std::fs::read_to_string(path)?
    } else {
        anyhow::ensure!(
            feed.starts_with("https://"),
            "The update feed must use HTTPS."
        );
        update_response(feed)?.into_string()?
    };
    let value: Value = serde_json::from_str(&text)?;
    let version = value["version"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("The update feed has no version."))?;
    let download = value["download"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("The update feed has no download URL."))?;
    anyhow::ensure!(local_path(feed).is_some() || download.starts_with("https://"), "Remote feeds require HTTPS downloads.");
    let number = version_number(version)
        .ok_or_else(|| anyhow::anyhow!("The update feed has an invalid version."))?;
    if number <= current {
        return Ok(UpdateStatus::Current);
    }
    Ok(UpdateStatus::Available {
        version: version.to_string(),
        download: download.to_string(),
        notes: value["notes"]
            .as_str()
            .or_else(|| value["releaseNotes"].as_str())
            .unwrap_or_default()
            .to_string(),
    })
}

/// Pull one app's ``What's new`` block out of the shared GitHub release body.
/// Older releases without the heading fall back to the full body.
fn app_notes(body: &str, heading: &str) -> String {
    let mut selected = false;
    let mut lines = Vec::new();
    for line in body.lines() {
        if line.starts_with("### ") {
            selected = line.trim() == heading;
            continue;
        }
        if selected && !line.trim_start().starts_with("- `") {
            lines.push(line.trim_end());
        }
    }
    let notes = lines.join("\n").trim().to_string();
    if notes.is_empty() {
        body.trim().to_string()
    } else {
        notes
    }
}

/// A compact, single-line summary for the settings update card.
pub fn notes_summary(notes: &str) -> String {
    let summary = notes
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.eq_ignore_ascii_case("what's new"))
        .take(3)
        .map(|line| line.trim_start_matches("- ").trim_start_matches("* "))
        .collect::<Vec<_>>()
        .join(" · ");
    if summary.chars().count() > 240 {
        format!("{}…", summary.chars().take(239).collect::<String>())
    } else {
        summary
    }
}

fn version_number(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('.');
    let number = [
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    ];
    parts.next().is_none().then_some(number)
}

fn local_path(value: &str) -> Option<PathBuf> {
    if let Some(rest) = value.strip_prefix("file://") {
        return Some(PathBuf::from(rest));
    }
    let path = PathBuf::from(value);
    (!value.contains("://") && path.is_absolute()).then_some(path)
}

/// Locates the running `.app` bundle so the helper can replace it after exit.
pub fn app_bundle() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    let app = executable.parent()?.parent()?.parent()?;
    (app.extension().is_some_and(|extension| extension == "app")).then(|| app.to_path_buf())
}

const SWAP_SCRIPT: &str = r#"#!/bin/bash
set -euo pipefail
new_app="$1"
target="$2"
pid="$3"
tmp="$(dirname "$0")"
waited=0
while kill -0 "$pid" 2>/dev/null; do
  sleep 0.2
  waited=$((waited + 1))
  if [ "$waited" -ge 150 ]; then
    exit 1
  fi
done
previous="$target.previous"
rm -rf "$previous"
mv "$target" "$previous"
if ! ditto "$new_app" "$target"; then
  rm -rf "$target"
  mv "$previous" "$target"
  exit 1
fi
xattr -dr com.apple.quarantine "$target" >/dev/null 2>&1 || true
open "$target"
rm -rf "$previous" "$tmp"
"#;

struct DetachGuard<'a>(&'a Path);

impl Drop for DetachGuard<'_> {
    fn drop(&mut self) {
        let _ = Command::new("/usr/bin/hdiutil")
            .args(["detach"])
            .arg(self.0)
            .arg("-force")
            .output();
    }
}

fn stage_app_from_dmg(dmg: &Path, temp: &Path, app_name: &str) -> anyhow::Result<PathBuf> {
    let mount = temp.join("mnt");
    std::fs::create_dir_all(&mount)?;
    let attach = Command::new("/usr/bin/hdiutil")
        .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
        .arg(&mount)
        .arg(dmg)
        .output()?;
    anyhow::ensure!(attach.status.success(), "Could not mount the update image.");
    let _guard = DetachGuard(&mount);
    let source_app = mount.join(format!("{app_name}.app"));
    anyhow::ensure!(
        source_app.exists(),
        "The update image did not contain {app_name}.app."
    );
    let new_app = temp.join(format!("{app_name}.app"));
    let copy = Command::new("/usr/bin/ditto")
        .arg(&source_app)
        .arg(&new_app)
        .output()?;
    anyhow::ensure!(
        copy.status.success(),
        "Could not prepare the downloaded update."
    );
    Ok(new_app)
}

/// Downloads and stages a release DMG while reporting download and install progress,
/// then starts a detached helper that swaps the bundle after this process exits.
pub fn install_with_progress<F>(download: &str, mut on_progress: F) -> anyhow::Result<PathBuf>
where
    F: FnMut(UpdateProgress),
{
    if local_path(download).is_none() && !download.starts_with("https://") {
        anyhow::bail!("Updates must be downloaded over HTTPS.");
    }
    let app =
        app_bundle().ok_or_else(|| anyhow::anyhow!("The app bundle could not be located."))?;
    if app.to_string_lossy().starts_with("/Volumes/") {
        anyhow::bail!("Move Flux to Applications before updating.");
    }
    let app_name = crate::variant::current().name();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp = std::env::temp_dir().join(format!("flux-update-{}-{nanos}", std::process::id()));
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&temp)?;
    }
    #[cfg(not(unix))]
    std::fs::create_dir_all(&temp)?;
    let dmg = temp.join("update.dmg");
    download_release_with_progress(download, &dmg, &mut |downloaded, total| {
        on_progress(UpdateProgress::Downloading { downloaded, total });
    })?;
    on_progress(UpdateProgress::Installing);
    let new_app = stage_app_from_dmg(&dmg, &temp, app_name)?;
    let _ = std::fs::remove_file(&dmg);
    let script = temp.join("install-update.sh");
    std::fs::write(&script, SWAP_SCRIPT)?;
    Command::new("/bin/bash")
        .arg(&script)
        .arg(&new_app)
        .arg(&app)
        .arg(std::process::id().to_string())
        .spawn()?;
    Ok(script)
}

/// Check each redirect before sending the next request. Release asset redirects
/// use absolute HTTPS URLs. Reject relative redirects and downgrade attempts.
fn update_response(source: &str) -> anyhow::Result<ureq::Response> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(std::time::Duration::from_secs(10))
        .timeout_read(std::time::Duration::from_secs(120))
        .build();
    let mut url = source.to_owned();
    for _ in 0..=5 {
        anyhow::ensure!(url.starts_with("https://"), "Updates require HTTPS.");
        let response = agent.get(&url).set("User-Agent", crate::variant::current().user_agent()).call()?;
        if response.status() == 200 {
            return Ok(response);
        }
        anyhow::ensure!(matches!(response.status(), 301 | 302 | 303 | 307 | 308), "Unexpected update response.");
        url = response.header("Location").ok_or_else(|| anyhow::anyhow!("Missing update location."))?.to_owned();
    }
    anyhow::bail!("Too many update redirects.")
}

fn checksum_for(sums: &str, name: &str) -> Option<String> {
    sums.lines().filter_map(|line| line.split_once("  ")).find_map(|(sum, asset)| {
        (asset == name && sum.len() == 64 && sum.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| sum.to_ascii_lowercase())
    })
}

fn download_release_with_progress<F>(
    source: &str,
    destination: &Path,
    on_progress: &mut F,
) -> anyhow::Result<()>
where
    F: FnMut(u64, Option<u64>),
{
    let mirror = option_env!("FLUX_ITCH_DOWNLOAD_ORIGIN")
        .unwrap_or("")
        .trim_end_matches('/');
    if local_path(source).is_some() {
        return download_to_with_progress(source, destination, on_progress);
    }
    let (base, name) = source.rsplit_once('/').ok_or_else(|| anyhow::anyhow!("Missing update filename."))?;
    anyhow::ensure!(name.ends_with(".dmg"), "Expected a release DMG.");
    let sums = update_response(&format!("{base}/SHA256SUMS"))?.into_string()?;
    let expected = checksum_for(&sums, name).ok_or_else(|| anyhow::anyhow!("Missing update checksum."))?;
    let matches_checksum = |path: &Path| {
        Command::new("/usr/bin/shasum")
            .args(["-a", "256"])
            .arg(path)
            .output()
            .is_ok_and(|output| {
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout).split_whitespace().next()
                        == Some(expected.as_str())
            })
    };
    if let Some(tag) = mirrored_release(source, mirror) {
        if download_to_with_progress(&format!("{mirror}/mac-arm64/{tag}"), destination, on_progress).is_ok()
            && matches_checksum(destination)
        {
            return Ok(());
        }
        on_progress(0, None);
    }
    download_to_with_progress(source, destination, on_progress)?;
    anyhow::ensure!(matches_checksum(destination), "Update checksum did not match the release.");
    Ok(())
}

fn mirrored_release<'a>(source: &'a str, mirror: &str) -> Option<&'a str> {
    if !mirror.starts_with("https://") {
        return None;
    }
    let downloads = endpoints::releases_downloads();
    let (tag, name) = source.strip_prefix(&format!("{downloads}/"))?.split_once('/')?;
    let (version, build) = tag.strip_prefix('v')?.split_once("-build.")?;
    build.parse::<u64>().ok()?;
    version_number(version)?;
    (name == format!("Flux-{version}-mac-arm64.dmg")).then_some(tag)
}

fn download_to_with_progress<F>(
    source: &str,
    destination: &Path,
    on_progress: &mut F,
) -> anyhow::Result<()>
where
    F: FnMut(u64, Option<u64>),
{
    if let Some(path) = local_path(source) {
        let total = std::fs::metadata(&path).ok().map(|meta| meta.len());
        on_progress(0, total);
        let copied = std::fs::copy(path, destination)?;
        on_progress(copied, total.or(Some(copied)));
        return Ok(());
    }
    let response = update_response(source)?;
    let total = response
        .header("Content-Length")
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|&bytes| bytes > 0);
    on_progress(0, total);
    let mut reader = response.into_reader();
    let mut file = std::fs::File::create(destination)?;
    let mut buffer = [0u8; 64 * 1024];
    let mut downloaded = 0u64;
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        file.write_all(&buffer[..read])?;
        downloaded = downloaded.saturating_add(read as u64);
        on_progress(downloaded, total);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_three_numbers() {
        assert_eq!(version_number("1.2.3"), Some([1, 2, 3]));
        assert_eq!(version_number("1.2"), None);
        assert_eq!(version_number("1.2.3.4"), None);
        assert!(version_number("1.2.3") > version_number("1.1.9"));
    }

    #[test]
    fn release_checksum_requires_an_exact_asset_and_hex_digest() {
        let hash = "a".repeat(64);
        let sums = format!("{hash}  Flux.dmg");
        assert_eq!(checksum_for(&sums, "Flux.dmg"), Some(hash));
        assert!(checksum_for(&sums, "Other.dmg").is_none());
        assert!(checksum_for(&format!("{}  Flux.dmg", "x".repeat(64)), "Flux.dmg").is_none());
        assert!(update_response("http://example.invalid/Flux.dmg").is_err());
    }

    #[test]
    fn mirror_only_accepts_trusted_release_dmg_urls() {
        let mirror = "https://updates.example.com";
        let downloads = endpoints::releases_downloads();
        assert!(
            mirrored_release("https://evil.example/Flux-0.0.1-mac-arm64.dmg", mirror).is_none()
        );
        assert!(
            mirrored_release(&format!("{downloads}/v0.0.1-build.1/other.dmg"), mirror).is_none()
        );
        assert!(mirrored_release(
            &format!("{downloads}/v0.0.1-build.1/Flux-0.0.1-mac-arm64.dmg"),
            ""
        )
        .is_none());
    }

    #[test]
    fn app_notes_are_scoped_and_summarized() {
        let body = "### Android\n\nWhat's new\n\n- Android thing\n\n### macOS player\n\n- `Flux-0.0.1-mac-arm64.dmg`\n\nWhat's new\n\n- Faster scans\n- Fix playback\n";
        assert_eq!(
            app_notes(body, "### macOS player"),
            "What's new\n\n- Faster scans\n- Fix playback"
        );
        assert_eq!(
            notes_summary(&app_notes(body, "### macOS player")),
            "Faster scans · Fix playback"
        );
        assert_eq!(app_notes("plain notes", "### macOS player"), "plain notes");
    }

    #[test]
    fn local_feed_offers_a_newer_dmg() {
        let dir = tempfile::tempdir().expect("tempdir");
        let feed = dir.path().join("feed.json");
        std::fs::write(
            &feed,
            r#"{"version":"1.2.0","download":"/tmp/Flux-1.2.0-mac-arm64.dmg"}"#,
        )
        .expect("feed");
        match feed_status(feed.to_str().unwrap(), [1, 1, 0]).expect("status") {
            UpdateStatus::Available {
                version, download, ..
            } => {
                assert_eq!(version, "1.2.0");
                assert_eq!(download, "/tmp/Flux-1.2.0-mac-arm64.dmg");
            }
            _ => panic!("expected an available update"),
        }
        assert!(matches!(
            feed_status(feed.to_str().unwrap(), [1, 2, 0]).expect("status"),
            UpdateStatus::Current
        ));
    }

    #[test]
    fn download_percent_handles_known_and_unknown_totals() {
        assert_eq!(UpdateProgress::download_percent(0, None), None);
        assert_eq!(UpdateProgress::download_percent(50, Some(0)), None);
        assert_eq!(UpdateProgress::download_percent(0, Some(200)), Some(0));
        assert_eq!(UpdateProgress::download_percent(100, Some(200)), Some(50));
        assert_eq!(UpdateProgress::download_percent(250, Some(200)), Some(100));
    }

    #[test]
    fn local_download_reports_byte_progress() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src = dir.path().join("source.dmg");
        let dst = dir.path().join("dest.dmg");
        std::fs::write(&src, b"flux-dmg-bytes").expect("write source");
        let mut updates = Vec::new();
        download_to_with_progress(src.to_str().unwrap(), &dst, &mut |downloaded, total| {
            updates.push((downloaded, total));
        })
        .expect("download");
        assert_eq!(updates.first().copied(), Some((0, Some(14))));
        assert_eq!(updates.last().copied(), Some((14, Some(14))));
        assert_eq!(std::fs::read(&dst).expect("read dst"), b"flux-dmg-bytes");
    }
}
