use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use windows::UI::Color;
use windows::UI::ViewManagement::{UIColorType, UISettings};

/// The first CLI argument that is an existing file (Explorer's "Open with" passes it).
#[tauri::command]
pub fn launch_file() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .map(|p| std::path::absolute(&p).unwrap_or(p).to_string_lossy().into_owned())
}

#[derive(Serialize)]
pub struct AccentColors {
    /// Accent for dark theme (AccentLight2).
    dark: String,
    /// Accent for light theme (AccentDark1).
    light: String,
}

fn hex(c: Color) -> String {
    format!("#{:02X}{:02X}{:02X}", c.R, c.G, c.B)
}

#[tauri::command]
pub fn accent_colors() -> Result<AccentColors, String> {
    let settings = UISettings::new().map_err(|e| e.to_string())?;
    let get = |t: UIColorType| settings.GetColorValue(t).map(hex).map_err(|e| e.to_string());
    Ok(AccentColors {
        dark: get(UIColorType::AccentLight2)?,
        light: get(UIColorType::AccentDark1)?,
    })
}

#[repr(C)]
struct OsVersionInfoW {
    size: u32,
    major: u32,
    minor: u32,
    build: u32,
    platform_id: u32,
    csd_version: [u16; 128],
}

#[link(name = "ntdll", kind = "raw-dylib")]
extern "system" {
    fn RtlGetVersion(info: *mut OsVersionInfoW) -> i32;
}

/// Mica needs Windows 11 (build 22000 or later).
#[tauri::command]
pub fn supports_mica() -> bool {
    let mut info = OsVersionInfoW {
        size: std::mem::size_of::<OsVersionInfoW>() as u32,
        major: 0,
        minor: 0,
        build: 0,
        platform_id: 0,
        csd_version: [0; 128],
    };
    // SAFETY: `info` is a correctly sized OSVERSIONINFOW; RtlGetVersion only writes into it.
    let status = unsafe { RtlGetVersion(&mut info) };
    status == 0 && info.build >= 22000
}

/// Puts the file itself on the clipboard (CF_HDROP) and clears old contents,
/// so Ctrl+V pastes the file rather than stale text.
#[tauri::command]
pub fn copy_file_to_clipboard(path: String) -> Result<(), String> {
    let _c = clipboard_win::Clipboard::new_attempts(10).map_err(|e| e.to_string())?;
    clipboard_win::raw::set_file_list_with(&[path.as_str()], clipboard_win::options::DoClear)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn path_exists(path: String) -> bool {
    std::path::Path::new(&path).exists()
}

#[tauri::command]
pub fn file_size(path: String) -> Result<u64, String> {
    std::fs::metadata(&path).map(|m| m.len()).map_err(|e| e.to_string())
}

/// Deletes a file. A file that is already gone counts as success.
#[tauri::command]
pub fn delete_file(path: String) -> Result<(), String> {
    match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// True when a file can be created (and removed) in `dir`.
#[tauri::command]
pub fn dir_writable(dir: String) -> bool {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let probe = PathBuf::from(dir).join(format!(".trimmy-write-{}-{}.tmp", std::process::id(), nanos));
    let created = std::fs::OpenOptions::new().write(true).create_new(true).open(&probe).is_ok();
    if created {
        let _ = std::fs::remove_file(&probe);
    }
    created
}

/// `%TEMP%\Trimmy[\sub]`, created if missing. `sub` must be a plain relative path
/// (no drive, root, `.` or `..`), so the result never leaves `%TEMP%\Trimmy`.
#[tauri::command]
pub fn temp_dir(sub: Option<String>) -> Result<String, String> {
    let mut dir = std::env::temp_dir().join("Trimmy");
    if let Some(s) = sub {
        let rel = Path::new(&s);
        if s.is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
            return Err(format!("temp_dir: invalid sub-folder {s:?}"));
        }
        dir.push(rel);
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_is_uppercase_rrggbb_and_ignores_alpha() {
        assert_eq!(hex(Color { A: 255, R: 0x60, G: 0xCD, B: 0xFF }), "#60CDFF");
        assert_eq!(hex(Color { A: 0, R: 0, G: 0x5F, B: 0x0A }), "#005F0A");
    }

    #[test]
    fn delete_file_on_missing_path_is_ok() {
        let p = std::env::temp_dir().join("trimmy-test-definitely-missing.mp4");
        let _ = std::fs::remove_file(&p);
        assert_eq!(delete_file(p.to_string_lossy().into_owned()), Ok(()));
    }

    #[test]
    fn temp_dir_rejects_subs_that_leave_trimmy_temp() {
        for bad in ["", "..", r"..\escape", r"a\..\..\b", ".", r"C:\Windows", r"\rooted", "C:rel", r"\\server\share"] {
            assert!(temp_dir(Some(bad.to_string())).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn temp_dir_accepts_a_plain_sub() {
        let root = std::env::temp_dir().join("Trimmy");
        let dir = temp_dir(Some(r"trimmy-test-sub\nested".to_string())).unwrap();
        assert!(Path::new(&dir).starts_with(&root));
        assert!(Path::new(&dir).is_dir());
        let _ = std::fs::remove_dir_all(root.join("trimmy-test-sub"));
    }
}
