//! Clip cache folders: `%TEMP%\Trimmy\<cacheId>`, one per source file, holding its preview copy and
//! thumbnails. `cacheId` is 8 lowercase hex digits (`cacheId` in src/app/state.ts).
//!
//! The UI tidies a clip's files when the clip is closed, but not when Trimmy is closed or killed with a clip
//! open. So at start-up Trimmy sweeps away every cache folder that no running Trimmy is using, and on exit it
//! deletes its own.
//!
//! "In use" is a lock file: each Trimmy that claims a folder keeps `.trimmy-lock-<pid>` open in it until it
//! exits, without delete sharing, so nobody can delete that file while the process lives. The sweep tries to
//! delete every lock file in a folder first and keeps the folder if any delete fails. Windows closes the
//! handle when the process ends, killed or not, so a dead Trimmy never keeps a folder forever, and there are
//! no clocks or process ids to trust. Claims and sweeps also take a short exclusive lock on
//! `%TEMP%\Trimmy\.trimmy-sweep.lock`, so a sweep never checks a folder while another Trimmy is claiming it.
//!
//! Only folders whose name is a cache id, directly under the Trimmy temp folder, are ever deleted. Links and
//! junctions are never followed: one that looks like a cache folder is left alone, and `remove_dir_all`
//! removes links inside a folder without touching what they point to.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const FILE_SHARE_READ: u32 = 0x1;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
const LOCK_PREFIX: &str = ".trimmy-lock-";
const ROOT_LOCK: &str = ".trimmy-sweep.lock";
/// How long a claim or sweep waits for another Trimmy's claim or sweep step before going ahead anyway.
const ROOT_LOCK_WAIT: Duration = Duration::from_secs(2);

/// This process's claimed folders (full path) and their open lock files.
static CLAIMS: Mutex<BTreeMap<String, File>> = Mutex::new(BTreeMap::new());

/// `%TEMP%\Trimmy`.
pub fn cache_root() -> PathBuf {
    std::env::temp_dir().join("Trimmy")
}

/// True for a cache folder name: exactly 8 lowercase hex digits.
pub fn is_cache_name(name: &str) -> bool {
    name.len() == 8 && name.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A real folder: not missing, not a file, not a link or junction.
fn is_plain_dir(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.is_dir() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0)
        .unwrap_or(false)
}

/// Opens `root\.trimmy-sweep.lock` exclusively, waiting up to `ROOT_LOCK_WAIT` while another claim or sweep
/// step holds it. `None` after that: the caller goes ahead without it (best effort, never stuck).
fn lock_root(root: &Path) -> Option<File> {
    let path = root.join(ROOT_LOCK);
    let until = Instant::now() + ROOT_LOCK_WAIT;
    loop {
        match OpenOptions::new().read(true).write(true).create(true).share_mode(0).open(&path) {
            Ok(f) => return Some(f),
            Err(_) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            Err(_) => return None,
        }
    }
}

/// Creates `root\<id>` if needed and keeps a lock file open in it until this process exits (or `release_all`),
/// so no Trimmy's sweep deletes the folder meanwhile. Claiming a folder again is fine.
pub fn claim_in(root: &Path, id: &str, pid: u32) -> Result<PathBuf, String> {
    if !is_cache_name(id) {
        return Err(format!("claim_cache: invalid cache id {id:?}"));
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let dir = root.join(id);
    let key = dir.to_string_lossy().into_owned();
    let mut claims = CLAIMS.lock().unwrap_or_else(|e| e.into_inner());
    if claims.contains_key(&key) {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        return Ok(dir);
    }
    let _root_lock = lock_root(root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .share_mode(FILE_SHARE_READ)
        .open(dir.join(format!("{LOCK_PREFIX}{pid}")));
    // Without its lock file the folder still works, it just is not protected from another Trimmy's sweep.
    if let Ok(lock) = lock {
        claims.insert(key, lock);
    }
    Ok(dir)
}

/// Deletes `dir` unless a running Trimmy holds a lock file in it. Lock files left by processes that have
/// ended are deleted along the way. Call with the root lock held. True if the folder is gone.
fn remove_if_unclaimed(dir: &Path) -> bool {
    if !is_plain_dir(dir) {
        return false;
    }
    // Collected first, so the folder listing is closed before the folder is deleted.
    let locks: Vec<PathBuf> = match fs::read_dir(dir) {
        Ok(entries) => entries
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(LOCK_PREFIX))
            .map(|e| e.path())
            .collect(),
        Err(_) => return false,
    };
    for lock in locks {
        match fs::remove_file(&lock) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return false, // open in a running Trimmy
        }
    }
    fs::remove_dir_all(dir).is_ok()
}

/// Deletes every cache folder directly under `root` that no running Trimmy holds. Anything else there (other
/// names, files, links) is left alone, as is `root` itself if it is a link. Best effort; returns how many
/// folders were deleted.
pub fn sweep(root: &Path) -> usize {
    if !is_plain_dir(root) {
        return 0;
    }
    let Ok(entries) = fs::read_dir(root) else { return 0 };
    let mut removed = 0;
    for entry in entries.flatten() {
        if !is_cache_name(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let _root_lock = lock_root(root);
        if remove_if_unclaimed(&entry.path()) {
            removed += 1;
        }
    }
    removed
}

/// On exit: closes this process's lock files under `root` and deletes those folders unless another running
/// Trimmy holds them too. A file still open elsewhere stays; the next start-up sweep gets it.
pub fn release_all(root: &Path) {
    let mut claims = CLAIMS.lock().unwrap_or_else(|e| e.into_inner());
    let mine: Vec<String> = claims.keys().filter(|k| Path::new(k).starts_with(root)).cloned().collect();
    if mine.is_empty() {
        return;
    }
    let _root_lock = lock_root(root);
    for key in mine {
        drop(claims.remove(&key));
        remove_if_unclaimed(Path::new(&key));
    }
}

/// `%TEMP%\Trimmy\<id>`, created if missing and held by this process until it exits (see `claim_in`).
/// Async so that waiting on another Trimmy's sweep never blocks the window's thread.
#[tauri::command]
pub async fn claim_cache(id: String) -> Result<String, String> {
    claim_in(&cache_root(), &id, std::process::id()).map(|d| d.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    /// A fresh test root under %TEMP% (never the real Trimmy folder).
    fn test_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("trimmy-cache-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn cache_with_file(root: &Path, id: &str) -> PathBuf {
        let dir = root.join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("thumb-01.jpg"), b"x").unwrap();
        dir
    }

    fn junction(link: &Path, target: &Path) {
        let ok = Command::new("cmd").arg("/C").arg("mklink").arg("/J").arg(link).arg(target).status().unwrap();
        assert!(ok.success(), "mklink /J failed");
    }

    #[test]
    fn cache_names_are_eight_lowercase_hex_digits() {
        for good in ["4e6cf35d", "00000000", "abcdef01"] {
            assert!(is_cache_name(good), "{good}");
        }
        for bad in ["", "4e6cf35", "4e6cf35d0", "4E6CF35D", "4e6cf35g", "..", "4e6c/35d", ".trimmy-sweep.lock"] {
            assert!(!is_cache_name(bad), "{bad}");
        }
    }

    #[test]
    fn sweep_deletes_unheld_cache_folders_only() {
        let root = test_root("sweep");
        let stale = cache_with_file(&root, "4e6cf35d");
        let dead_lock = cache_with_file(&root, "5bac7b87");
        fs::write(dead_lock.join(format!("{LOCK_PREFIX}1")), b"").unwrap(); // left by a process that ended
        let other = cache_with_file(&root, "not-a-cache");
        let upper = cache_with_file(&root, "ABCDEF12"); // names are case-insensitive on Windows: not 4E6CF35D
        fs::write(root.join("0badf00d"), b"a file, not a folder").unwrap();

        assert_eq!(sweep(&root), 2);
        assert!(!stale.exists());
        assert!(!dead_lock.exists());
        assert!(other.join("thumb-01.jpg").exists());
        assert!(upper.join("thumb-01.jpg").exists());
        assert!(root.join("0badf00d").is_file());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sweep_keeps_a_folder_whose_lock_file_is_open() {
        let root = test_root("held");
        let dir = cache_with_file(&root, "aaaaaaaa");
        // Another Trimmy's claim, opened the same way claim_in opens it.
        let held = OpenOptions::new()
            .write(true)
            .create(true)
            .share_mode(FILE_SHARE_READ)
            .open(dir.join(format!("{LOCK_PREFIX}4242")))
            .unwrap();
        assert_eq!(sweep(&root), 0);
        assert!(dir.join("thumb-01.jpg").exists());
        drop(held);
        assert_eq!(sweep(&root), 1);
        assert!(!dir.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn claimed_folders_survive_a_sweep_and_go_on_release() {
        let root = test_root("claim");
        let dir = claim_in(&root, "bbbbbbbb", std::process::id()).unwrap();
        assert_eq!(dir, root.join("bbbbbbbb"));
        assert_eq!(claim_in(&root, "bbbbbbbb", std::process::id()).unwrap(), dir); // again is fine
        fs::write(dir.join("preview.mp4"), b"x").unwrap();
        assert_eq!(sweep(&root), 0);
        assert!(dir.join("preview.mp4").exists());
        release_all(&root);
        assert!(!dir.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn release_keeps_a_folder_another_trimmy_also_holds() {
        let root = test_root("shared");
        let dir = claim_in(&root, "cccccccc", std::process::id()).unwrap();
        let other = OpenOptions::new()
            .write(true)
            .create(true)
            .share_mode(FILE_SHARE_READ)
            .open(dir.join(format!("{LOCK_PREFIX}4243")))
            .unwrap();
        release_all(&root);
        assert!(dir.is_dir());
        drop(other);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn claim_rejects_anything_but_a_cache_id() {
        let root = test_root("bad-claim");
        for bad in ["", "..", r"..\escape", r"C:\Windows", "4E6CF35D", "4e6cf35", r"4e6c\f35d"] {
            assert!(claim_in(&root, bad, std::process::id()).is_err(), "accepted {bad:?}");
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sweep_never_follows_junctions() {
        let root = test_root("links");
        let outside = test_root("links-outside");
        fs::write(outside.join("keep.txt"), b"keep").unwrap();
        // A junction named like a cache folder is skipped.
        junction(&root.join("dddddddd"), &outside);
        // A junction inside a stale cache folder is removed with it, its target untouched.
        let stale = cache_with_file(&root, "eeeeeeee");
        junction(&stale.join("link"), &outside);

        assert_eq!(sweep(&root), 1);
        assert!(!stale.exists());
        assert!(root.join("dddddddd").exists());
        assert!(outside.join("keep.txt").is_file());

        // A root that is itself a junction is not swept at all.
        let linked_root = std::env::temp_dir().join(format!("trimmy-cache-test-{}-root-link", std::process::id()));
        let _ = fs::remove_dir(&linked_root);
        cache_with_file(&outside, "ffffffff");
        junction(&linked_root, &outside);
        assert_eq!(sweep(&linked_root), 0);
        assert!(outside.join("ffffffff").join("thumb-01.jpg").exists());

        let _ = fs::remove_dir(&linked_root); // removes the junction only
        let _ = fs::remove_dir(root.join("dddddddd"));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }
}
