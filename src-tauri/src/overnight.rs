//! macOS LaunchAgent helper: reopen the app (and remember which project) so overnight jobs resume.

use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

fn agent_label() -> &'static str {
    "com.lingbyte.minimalist-canvas.overnight"
}

fn agent_plist_path() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
    Ok(PathBuf::from(home)
        .join("Library/LaunchAgents")
        .join(format!("{}.plist", agent_label())))
}

fn support_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
    Ok(PathBuf::from(home)
        .join("Library/Application Support")
        .join("com.lingbyte.minimalist-canvas"))
}

fn pending_path() -> Result<PathBuf, String> {
    Ok(support_dir()?.join("overnight-pending.json"))
}

fn agent_script_path() -> Result<PathBuf, String> {
    Ok(support_dir()?.join("overnight-relaunch.sh"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OvernightPending {
    pub enabled: bool,
    pub project_id: Option<String>,
    pub open_path: Option<String>,
    pub interval_minutes: u32,
    pub updated_at: String,
}

fn app_bundle_path(app_name: &str) -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(macos) = exe.parent() {
            if let Some(contents) = macos.parent() {
                if let Some(bundle) = contents.parent() {
                    if bundle.extension().and_then(|s| s.to_str()) == Some("app") {
                        return Some(bundle.to_path_buf());
                    }
                }
            }
        }
    }
    let applications = PathBuf::from("/Applications").join(format!("{app_name}.app"));
    if applications.exists() {
        return Some(applications);
    }
    None
}

fn escape_sh(s: &str) -> String {
    s.replace('\'', "'\\''")
}

fn write_pending(pending: &OvernightPending) -> Result<(), String> {
    let dir = support_dir()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = pending_path()?;
    let body = serde_json::to_string_pretty(pending).map_err(|e| e.to_string())?;
    fs::write(path, body).map_err(|e| e.to_string())
}

fn now_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

#[tauri::command]
pub fn overnight_get_pending() -> Result<Option<OvernightPending>, String> {
    let path = pending_path()?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let pending: OvernightPending = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    if !pending.enabled {
        return Ok(None);
    }
    Ok(Some(pending))
}

#[tauri::command]
pub fn overnight_set_relaunch(
    enabled: bool,
    interval_minutes: u32,
    app_name: Option<String>,
    project_id: Option<String>,
    open_path: Option<String>,
) -> Result<String, String> {
    let name = app_name.unwrap_or_else(|| "Minimalist Canvas".into());
    let interval_min = interval_minutes.clamp(5, 240);
    let open_path = open_path.or_else(|| {
        project_id
            .as_ref()
            .filter(|id| !id.is_empty())
            .map(|id| format!("/canvas/{}", id.trim_matches('/')))
    });

    let pending = OvernightPending {
        enabled,
        project_id: project_id.clone(),
        open_path: open_path.clone(),
        interval_minutes: interval_min,
        updated_at: now_iso(),
    };
    write_pending(&pending)?;

    if !cfg!(target_os = "macos") {
        return Ok(if enabled {
            "pending saved (LaunchAgent macOS-only)".into()
        } else {
            "pending cleared (LaunchAgent macOS-only)".into()
        });
    }

    let plist_path = agent_plist_path()?;
    let interval = interval_min * 60;

    let _ = Command::new("launchctl")
        .args(["unload", "-w"])
        .arg(&plist_path)
        .output();

    if !enabled {
        let _ = fs::remove_file(&plist_path);
        if let Ok(script) = agent_script_path() {
            let _ = fs::remove_file(script);
        }
        return Ok("removed".into());
    }

    if let Some(parent) = plist_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(support_dir()?).map_err(|e| e.to_string())?;

    // Prefer .app bundle; else launch the current executable (covers `tauri:dev` debug binary).
    let launch_line = if let Some(bundle) = app_bundle_path(&name) {
        format!("open '{}'", escape_sh(&bundle.display().to_string()))
    } else if let Ok(exe) = std::env::current_exe() {
        format!("'{}' >/dev/null 2>&1 &", escape_sh(&exe.display().to_string()))
    } else {
        format!("open -a '{}'", escape_sh(&name))
    };

    let script = format!(
        "#!/bin/zsh\n# Minimalist Canvas overnight relaunch\n{launch_line}\nexit 0\n"
    );
    let script_path = agent_script_path()?;
    fs::write(&script_path, script).map_err(|e| e.to_string())?;
    let _ = Command::new("chmod").args(["+x"]).arg(&script_path).output();

    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>{script}</string>
  </array>
  <key>StartInterval</key>
  <integer>{interval}</integer>
  <key>RunAtLoad</key>
  <false/>
</dict>
</plist>
"#,
        label = agent_label(),
        script = script_path.display(),
        interval = interval
    );

    fs::write(&plist_path, plist).map_err(|e| e.to_string())?;
    let out = Command::new("launchctl")
        .args(["load", "-w"])
        .arg(&plist_path)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("launchctl load failed: {stderr}"));
    }
    Ok(format!(
        "installed {} (project={})",
        plist_path.display(),
        project_id.unwrap_or_default()
    ))
}
