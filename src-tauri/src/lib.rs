mod native;

pub fn run() {
    tauri::Builder::default()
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Trimmy");
}
