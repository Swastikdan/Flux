use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;

pub fn version() -> &'static str {
    crate::variant::current().version()
}

const RELEASES_API: &str = "https://api.github.com/repos/Swastikdan/Flux/releases";
const DOWNLOADS: &str = "https://github.com/Swastikdan/Flux/releases/download";

#[derive(Clone, Default)]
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
    Installing,
    Failed,
}

pub fn check() -> anyhow::Result<UpdateStatus> {
    let variant = crate::variant::current();
    let current = version_number(variant.version())
        .ok_or_else(|| anyhow::anyhow!("Invalid app version"))?;
    if let Ok(feed) = std::env::var("FLUX_UPDATE_FEED") {
        if !feed.trim().is_empty() {
            return feed_status(&feed, current);
        }
    }
    let agent = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(10))
        .build();
    let mut latest = None;
    for page in 1.. {
        let response = agent
            .get(RELEASES_API)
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
                if variant != crate::variant::AppVariant::Flux { return None; }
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
            let download = format!("{DOWNLOADS}/{tag}/{name}");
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
                        notes: app_notes(release["body"].as_str().unwrap_or_default(), "### macOS player"),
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
        ureq::get(feed)
            .set("User-Agent", crate::variant::current().user_agent())
            .call()?
            .into_string()?
    };
    let value: Value = serde_json::from_str(&text)?;
    let version = value["version"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("The update feed has no version."))?;
    let download = value["download"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("The update feed has no download URL."))?;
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
    if notes.is_empty() { body.trim().to_string() } else { notes }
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
    (app.extension().is_some_and(|extension| extension == "app"))
        .then(|| app.to_path_buf())
}

const UPDATE_SCRIPT: &str = r#"#!/bin/bash
set -euo pipefail
dmg="$1"
target="$2"
pid="$3"
app_name="$4"
tmp="$(mktemp -d)"
download_dir="$(dirname "$0")"
mount="$tmp/mnt"
mkdir -p "$mount"
mounted=0
cleanup() { if [ "$mounted" = 1 ]; then hdiutil detach "$mount" -force >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" >/dev/null
mounted=1
source_app="$mount/$app_name.app"
new_app="$tmp/$app_name.app"
ditto "$source_app" "$new_app"
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
hdiutil detach "$mount" -force >/dev/null 2>&1 || true
mounted=0
previous="$target.previous"
rm -rf "$previous"
mv "$target" "$previous"
ditto "$new_app" "$target"
xattr -dr com.apple.quarantine "$target" >/dev/null 2>&1 || true
open "$target"
rm -rf "$previous" "$tmp" "$download_dir"
"#;

/// Downloads a release DMG and starts a detached helper that waits for this
/// process to exit, replaces the bundle, and relaunches the new app.
pub fn install(download: &str) -> anyhow::Result<PathBuf> {
    let app = app_bundle().ok_or_else(|| anyhow::anyhow!("The app bundle could not be located."))?;
    if app.to_string_lossy().starts_with("/Volumes/") {
        anyhow::bail!("Move Flux to Applications before updating.");
    }
    let app_name = crate::variant::current().name();
    let temp = std::env::temp_dir().join(format!("flux-update-{}", std::process::id()));
    std::fs::create_dir_all(&temp)?;
    let dmg = temp.join("update.dmg");
    download_release(download, &dmg)?;
    let script = temp.join("install-update.sh");
    std::fs::write(&script, UPDATE_SCRIPT)?;
    Command::new("/bin/bash")
        .arg(&script)
        .arg(&dmg)
        .arg(&app)
        .arg(std::process::id().to_string())
        .arg(app_name)
        .spawn()?;
    Ok(script)
}

fn download_release(source: &str, destination: &Path) -> anyhow::Result<()> {
    let mirror = option_env!("FLUX_ITCH_DOWNLOAD_ORIGIN")
        .unwrap_or("")
        .trim_end_matches('/');
    if let Some((tag, expected)) = mirrored_release(source, mirror) {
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
        if download_to(&format!("{mirror}/mac-arm64/{tag}"), destination).is_ok()
            && matches_checksum(destination)
        {
            return Ok(());
        }
        download_to(source, destination)?;
        anyhow::ensure!(
            matches_checksum(destination),
            "Update checksum did not match the GitHub release."
        );
        return Ok(());
    }
    download_to(source, destination)
}

/// Returns the itch.io mirror details for a GitHub DMG URL plus the checksum
/// published beside it. Unknown or incomplete releases stay GitHub-only.
fn mirrored_release<'a>(source: &'a str, mirror: &str) -> Option<(&'a str, String)> {
    if !mirror.starts_with("https://") {
        return None;
    }
    let (tag, name) = source
        .strip_prefix(&format!("{DOWNLOADS}/"))?
        .split_once('/')?;
    let (version, build) = tag.strip_prefix('v')?.split_once("-build.")?;
    if build.parse::<u64>().is_err() || version_number(version).is_none() {
        return None;
    }
    if name != format!("Flux-{version}-mac-arm64.dmg") {
        return None;
    }
    let response = ureq::get(&format!("{DOWNLOADS}/{tag}/SHA256SUMS"))
        .timeout(std::time::Duration::from_secs(10))
        .call()
        .ok()?;
    let sums = response.into_string().ok()?;
    let expected = sums
        .lines()
        .filter_map(|line| line.split_once("  "))
        .find_map(|(sum, asset)| {
            (asset == name && sum.len() == 64).then(|| sum.to_string())
        })?;
    Some((tag, expected))
}

fn download_to(source: &str, destination: &Path) -> anyhow::Result<()> {
    if let Some(path) = local_path(source) {
        std::fs::copy(path, destination)?;
        return Ok(());
    }
    if !source.starts_with("http://") && !source.starts_with("https://") {
        anyhow::bail!("The update URL is not a file or HTTP address.");
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(10))
        .timeout_read(std::time::Duration::from_secs(120))
        .build();
    let response = agent.get(source).call()?;
    let mut reader = response.into_reader();
    let mut file = std::fs::File::create(destination)?;
    std::io::copy(&mut reader, &mut file)?;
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
    fn mirror_only_accepts_trusted_release_dmg_urls() {
        let mirror = "https://updates.example.com";
        assert!(mirrored_release("https://evil.example/Flux-0.0.1-mac-arm64.dmg", mirror).is_none());
        assert!(mirrored_release(&format!("{DOWNLOADS}/v0.0.1-build.1/other.dmg"), mirror).is_none());
        assert!(mirrored_release(
            &format!("{DOWNLOADS}/v0.0.1-build.1/Flux-0.0.1-mac-arm64.dmg"),
            ""
        )
        .is_none());
    }

    #[test]
    fn app_notes_are_scoped_and_summarized() {
        let body = "### Android\n\nWhat's new\n\n- Android thing\n\n### macOS player\n\n- `Flux-0.0.1-mac-arm64.dmg`\n\nWhat's new\n\n- Faster scans\n- Fix playback\n";
        assert_eq!(app_notes(body, "### macOS player"), "What's new\n\n- Faster scans\n- Fix playback");
        assert_eq!(notes_summary(&app_notes(body, "### macOS player")), "Faster scans · Fix playback");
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
            UpdateStatus::Available { version, download, .. } => {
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
}
