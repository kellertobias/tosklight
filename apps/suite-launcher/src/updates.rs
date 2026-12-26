//! Only a published release for this machine can replace this executable.
//! IPC never supplies a URL, a filesystem path or a checksum.
use crate::products::Suite;
use reqwest::Client;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{State, ipc::Channel};

pub const VERSION: Option<&str> = option_env!("LIGHT_RELEASE_VERSION");
pub static INSTALLING: AtomicBool = AtomicBool::new(false);
const API: &str = "https://api.github.com/repos/kellertobias/tosklight/releases/latest";
const DOWNLOAD: &str = "https://github.com/kellertobias/tosklight/releases/download";
const MAX_LAUNCHER: u64 = 128 * 1024 * 1024;
const INVALID: &str = "No verified suite for this platform yet. Check for updates again later.";
const NETWORK: &str = "Could not reach GitHub Releases. Check your connection and try again.";
const CORRUPT: &str = "Update verification failed. Check for updates and try again.";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    browser_download_url: String,
    digest: Option<String>,
}

#[derive(Serialize)]
pub struct Available {
    version: String,
    launcher: bool,
    products: bool,
}

fn stable(s: &str) -> Option<Version> {
    Version::parse(s)
        .ok()
        .filter(|v| v.pre.is_empty() && v.build.is_empty())
}

impl Release {
    fn select(self, name: &str) -> Result<(Version, Asset), String> {
        let version = self
            .tag_name
            .strip_prefix('v')
            .and_then(stable)
            .ok_or(INVALID)?;
        let mut matches = self.assets.into_iter().filter(|a| a.name == name);
        let asset = matches.next().ok_or(INVALID)?;
        if self.draft
            || self.prerelease
            || matches.next().is_some()
            || !(1..=2_147_483_648).contains(&asset.size)
            || asset.browser_download_url != format!("{DOWNLOAD}/v{version}/{name}")
            || !asset
                .digest
                .as_deref()
                .and_then(|d| d.strip_prefix("sha256:"))
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err(INVALID.into());
        }
        Ok((version, asset))
    }
}

fn client() -> Result<Client, String> {
    Client::builder()
        .https_only(true)
        .user_agent("ToskLight-Launcher")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|_| NETWORK.into())
}

async fn release(client: &Client, suite: &Suite) -> Result<(Version, Asset), String> {
    client
        .get(API)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| NETWORK)?
        .json::<Release>()
        .await
        .map_err(|_| INVALID)?
        .select(&suite.asset())
}

fn available(version: Version, launcher: Option<&str>, products: Option<&str>) -> Available {
    Available {
        launcher: launcher.and_then(stable).is_some_and(|v| version > v),
        products: products.and_then(stable).is_none_or(|v| version > v),
        version: version.to_string(),
    }
}

#[tauri::command]
pub async fn latest(suite: State<'_, Suite>) -> Result<Available, String> {
    let (version, _) = release(&client()?, &suite).await?;
    Ok(available(
        version,
        VERSION,
        suite.product_version().as_deref(),
    ))
}

fn disk(error: io::Error) -> String {
    format!("Check free space and write access to the suite folder. {error}")
}

async fn download(
    client: Client,
    asset: Asset,
    mut file: File,
    progress: &Channel<u32>,
) -> Result<File, String> {
    let mut response = client
        .get(asset.browser_download_url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| NETWORK)?;
    let mut hash = Sha256::new();
    let mut size = 0;
    let mut last = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| NETWORK)? {
        size += chunk.len() as u64;
        if size > asset.size {
            return Err(CORRUPT.into());
        }
        hash.update(&chunk);
        file.write_all(&chunk).map_err(disk)?;
        let percent = (size * 100 / asset.size) as u32;
        if percent != last {
            last = percent;
            progress.send(percent).map_err(|_| "Update cancelled.")?;
        }
    }
    verify(size, hash, asset.size, asset.digest.as_deref())?;
    Ok(file)
}

fn verify(size: u64, hash: Sha256, expected: u64, digest: Option<&str>) -> Result<(), String> {
    if size != expected || digest != Some(&format!("sha256:{:x}", hash.finalize())) {
        return Err(CORRUPT.into());
    }
    Ok(())
}

fn extract(file: File, asset: &str, path: &Path) -> Result<(), String> {
    let name = format!(
        "{}/ToskLight Launcher{}",
        asset.trim_end_matches(".zip"),
        std::env::consts::EXE_SUFFIX
    );
    let mut zip = zip::ZipArchive::new(file).map_err(|_| CORRUPT)?;
    let entry = zip.by_name(&name).map_err(|_| CORRUPT)?;
    let size = entry.size();
    if !entry.is_file() || !(1..=MAX_LAUNCHER).contains(&size) {
        return Err(CORRUPT.into());
    }
    let mut output = File::create_new(path).map_err(disk)?;
    if io::copy(&mut entry.take(size + 1), &mut output).map_err(disk)? != size {
        return Err(CORRUPT.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        output
            .set_permissions(fs::Permissions::from_mode(0o700))
            .map_err(disk)?;
    }
    output.sync_all().map_err(disk)
}

fn probe(path: &Path, version: &str) -> Result<(), String> {
    let result = Command::new(path)
        .arg("--launcher-version")
        .output()
        .map_err(disk)?;
    if !result.status.success() || String::from_utf8_lossy(&result.stdout).trim() != version {
        return Err(CORRUPT.into());
    }
    Ok(())
}

fn install(
    current: &Path,
    staged: &Path,
    restart: impl FnOnce() -> io::Result<()>,
) -> Result<(), String> {
    let backup = staged.with_file_name("previous");
    fs::copy(current, &backup).map_err(disk)?;
    // Windows can relocate the running image before copying the replacement.
    // Restore the original even if that copy failed after the relocation.
    let result = self_replace::self_replace(staged);
    if result.is_err() && current.exists() {
        return result.map_err(disk);
    }
    if let Err(error) = result.and_then(|_| restart()) {
        fs::rename(&backup, current)
            .map_err(|_| format!("Restore the launcher from {}. {error}", backup.display()))?;
        return Err(format!("The previous launcher was restored. {error}"));
    }
    Ok(())
}

#[tauri::command]
pub async fn update_launcher(
    app: tauri::AppHandle,
    suite: State<'_, Suite>,
    version: String,
    progress: Channel<u32>,
) -> Result<(), String> {
    let client = client()?;
    let (latest, asset) = release(&client, &suite).await?;
    if latest.to_string() != version || !available(latest, VERSION, None).launcher {
        return Err("The release changed. Check for updates again.".into());
    }
    let current = std::env::current_exe().map_err(disk)?;
    let root = current.parent().ok_or("Missing launcher folder.")?;
    let stage = tempfile::Builder::new()
        .prefix(".tosklight-update-")
        .tempdir_in(root)
        .map_err(disk)?;
    let archive = tempfile::tempfile_in(stage.path()).map_err(disk)?;
    let file = download(client, asset, archive, &progress).await?;
    let name = suite.asset();
    tauri::async_runtime::spawn_blocking(move || {
        let staged = stage
            .path()
            .join(format!("launcher{}", std::env::consts::EXE_SUFFIX));
        extract(file, &name, &staged)?;
        probe(&staged, &version)?;
        if INSTALLING.swap(true, Ordering::SeqCst) {
            return Err("Update already in progress.".into());
        }
        let result = install(&current, &staged, || {
            Command::new(&current).spawn().map(|_| ())
        });
        if result.is_err() && stage.path().join("previous").exists() {
            let _ = stage.keep();
        }
        INSTALLING.store(false, Ordering::SeqCst);
        result
    })
    .await
    .map_err(|_| "Could not install the launcher.")??;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests;
