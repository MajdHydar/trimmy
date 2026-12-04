mod cache;
mod native;

use std::time::Duration;
use tauri::Manager;

/// The main window starts hidden ("visible": false in tauri.conf.json) and the UI shows it once its first screen
/// is drawn, so no white or empty frame is ever seen. If the UI never does (a script error, a failed call), the
/// window is shown anyway after this long.
const SHOW_FALLBACK: Duration = Duration::from_millis(1500);
/// The stale clip cache sweep waits until start-up is over, so it never competes with it.
const SWEEP_DELAY: Duration = Duration::from_secs(3);

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            native::launch_file,
            native::accent_colors,
            native::supports_mica,
            native::copy_file_to_clipboard,
            native::path_exists,
            native::file_size,
            native::delete_file,
            native::dir_writable,
            native::temp_dir,
            cache::claim_cache,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(SHOW_FALLBACK);
                if let Some(window) = handle.get_webview_window("main") {
                    if window.is_visible().ok() != Some(true) {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            });
            // Clip caches left by a Trimmy that was closed or killed with a clip open.
            std::thread::spawn(|| {
                std::thread::sleep(SWEEP_DELAY);
                cache::sweep(&cache::cache_root());
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Trimmy");

    app.run(|_app, event| {
        if let tauri::RunEvent::Exit = event {
            cache::release_all(&cache::cache_root());
        }
    });
}
