//! Ensure a working ffmpeg binary (PATH → app-managed download) and concat clips.

use std::fs::{self, File};
use std::io::{copy, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::{AppHandle, Manager};

fn ffmpeg_file_name() -> &'static str {
    if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    }
}

fn managed_bin_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("bin");
    fs::create_dir_all(&dir).map_err(|error| format!("create bin dir: {error}"))?;
    Ok(dir)
}

fn managed_ffmpeg_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(managed_bin_dir(app)?.join(ffmpeg_file_name()))
}

fn work_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let dir = app
        .path()
        .temp_dir()
        .map_err(|error| error.to_string())?
        .join(format!("mc-ffmpeg-{stamp}"));
    fs::create_dir_all(&dir).map_err(|error| format!("create work dir: {error}"))?;
    Ok(dir)
}

fn looks_like_ffmpeg(path: &Path) -> bool {
    Command::new(path)
        .arg("-version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn find_path_ffmpeg() -> Option<PathBuf> {
    let candidates = if cfg!(windows) {
        vec!["ffmpeg.exe", "ffmpeg"]
    } else {
        vec!["ffmpeg"]
    };
    for name in candidates {
        if let Ok(output) = Command::new(name).arg("-version").output() {
            if output.status.success() {
                return Some(PathBuf::from(name));
            }
        }
    }
    None
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = fs::metadata(path).map_err(|error| error.to_string())?.permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).map_err(|error| error.to_string())
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

fn clear_macos_quarantine(path: &Path) {
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("xattr")
            .args(["-d", "com.apple.quarantine"])
            .arg(path)
            .status();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
    }
}

fn platform_download_url() -> Result<&'static str, String> {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        Ok(
            "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-lgpl.zip",
        )
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        Ok("https://www.osxexperts.net/ffmpeg9arm.zip")
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        Ok("https://evermeet.cx/ffmpeg/getrelease/ffmpeg/zip")
    }
    #[cfg(not(any(
        all(target_os = "windows", target_arch = "x86_64"),
        all(target_os = "macos", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "x86_64"),
    )))]
    {
        Err("Automatic ffmpeg download is only supported on Windows x64 and macOS (Intel/Apple Silicon)".into())
    }
}

async fn download_bytes(url: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .user_agent("Minimalist-Canvas")
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("download failed: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("download HTTP {}: {url}", response.status()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("read download body: {error}"))?;
    if bytes.len() < 100_000 {
        return Err(format!(
            "download too small ({} bytes); expected an ffmpeg archive",
            bytes.len()
        ));
    }
    Ok(bytes.to_vec())
}

fn extract_ffmpeg_from_zip(archive: &[u8], destination: &Path) -> Result<(), String> {
    let reader = std::io::Cursor::new(archive);
    let mut zip = zip::ZipArchive::new(reader).map_err(|error| format!("open zip: {error}"))?;
    let mut matched_index: Option<usize> = None;
    for index in 0..zip.len() {
        let entry = zip.by_index(index).map_err(|error| format!("zip entry: {error}"))?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().replace('\\', "/");
        let file_name = name.rsplit('/').next().unwrap_or(name.as_str());
        let lower = file_name.to_ascii_lowercase();
        if lower == "ffmpeg" || lower == "ffmpeg.exe" {
            matched_index = Some(index);
            break;
        }
    }
    let index = matched_index.ok_or_else(|| "ffmpeg binary not found in archive".to_string())?;
    let mut entry = zip.by_index(index).map_err(|error| format!("zip entry: {error}"))?;
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut out = File::create(destination).map_err(|error| format!("create ffmpeg: {error}"))?;
    copy(&mut entry, &mut out).map_err(|error| format!("extract ffmpeg: {error}"))?;
    out.flush().map_err(|error| error.to_string())?;
    Ok(())
}

async fn download_managed_ffmpeg(destination: &Path) -> Result<(), String> {
    let url = platform_download_url()?;
    let bytes = download_bytes(url).await?;
    extract_ffmpeg_from_zip(&bytes, destination)?;
    make_executable(destination)?;
    clear_macos_quarantine(destination);
    Ok(())
}

/// Resolve a usable ffmpeg binary path, downloading into app data when needed.
#[tauri::command]
pub async fn ffmpeg_ensure(app: AppHandle) -> Result<String, String> {
    let managed = managed_ffmpeg_path(&app)?;
    if managed.is_file() && looks_like_ffmpeg(&managed) {
        return Ok(managed.to_string_lossy().into_owned());
    }
    if let Some(path) = find_path_ffmpeg() {
        return Ok(path.to_string_lossy().into_owned());
    }
    download_managed_ffmpeg(&managed).await?;
    if !looks_like_ffmpeg(&managed) {
        let _ = fs::remove_file(&managed);
        return Err("Downloaded ffmpeg failed -version check".into());
    }
    Ok(managed.to_string_lossy().into_owned())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegConcatRequest {
    pub ffmpeg_path: String,
    pub inputs: Vec<String>,
    pub output: String,
}

fn escape_concat_path(path: &Path) -> String {
    // ffmpeg concat demuxer: file 'path' with single quotes escaped as '\''
    let raw = path.to_string_lossy().replace('\\', "/");
    format!("file '{}'", raw.replace('\'', r"'\''"))
}

/// Concatenate local media files into one mp4 with a unified re-encode.
#[tauri::command]
pub async fn ffmpeg_concat(app: AppHandle, request: FfmpegConcatRequest) -> Result<String, String> {
    if request.inputs.is_empty() {
        return Err("No input clips to concatenate".into());
    }
    let ffmpeg = PathBuf::from(request.ffmpeg_path.trim());
    if request.ffmpeg_path.trim().is_empty() || !looks_like_ffmpeg(&ffmpeg) {
        return Err("Invalid ffmpeg path".into());
    }
    for input in &request.inputs {
        let path = Path::new(input);
        if !path.is_file() {
            return Err(format!("Missing input clip: {input}"));
        }
    }
    let output = PathBuf::from(request.output.trim());
    if request.output.trim().is_empty() {
        return Err("Output path required".into());
    }
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("create output dir: {error}"))?;
    }

    let dir = work_dir(&app)?;
    let list_path = dir.join("concat.txt");
    {
        let mut list = File::create(&list_path).map_err(|error| format!("write concat list: {error}"))?;
        for input in &request.inputs {
            writeln!(list, "{}", escape_concat_path(Path::new(input)))
                .map_err(|error| format!("write concat list: {error}"))?;
        }
    }

    let output_clone = output.clone();
    let list_clone = list_path.clone();
    let ffmpeg_clone = ffmpeg.clone();
    let status = tokio::task::spawn_blocking(move || {
        Command::new(&ffmpeg_clone)
            .args([
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                list_clone.to_str().unwrap_or_default(),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                output_clone.to_str().unwrap_or_default(),
            ])
            .output()
    })
    .await
    .map_err(|error| format!("ffmpeg join: {error}"))?
    .map_err(|error| format!("ffmpeg spawn: {error}"))?;

    let _ = fs::remove_dir_all(&dir);

    if !status.status.success() {
        let stderr = String::from_utf8_lossy(&status.stderr);
        return Err(format!(
            "ffmpeg concat failed: {}",
            stderr.chars().take(800).collect::<String>()
        ));
    }
    if !output.is_file() {
        return Err("ffmpeg finished without writing the output file".into());
    }
    Ok(output.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::escape_concat_path;
    use std::path::Path;

    #[test]
    fn escapes_single_quotes_in_concat_paths() {
        let value = escape_concat_path(Path::new("/tmp/o's clip.mp4"));
        assert_eq!(value, "file '/tmp/o'\\''s clip.mp4'");
    }
}
