// Thin wrappers over the Rust commands in src-tauri/src/native.rs and the Tauri plugins.
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';

/** `#RRGGBB` Windows accent colours for each theme. */
export interface AccentColors { dark: string; light: string }

export const launchFile = () => invoke<string | null>('launch_file');
export const accentColors = () => invoke<AccentColors>('accent_colors');
export const supportsMica = () => invoke<boolean>('supports_mica');
export const copyFileToClipboard = (path: string) => invoke<void>('copy_file_to_clipboard', { path });
export const pathExists = (path: string) => invoke<boolean>('path_exists', { path });
export const fileSize = (path: string) => invoke<number>('file_size', { path });
export const deleteFile = (path: string) => invoke<void>('delete_file', { path });
export const dirWritable = (dir: string) => invoke<boolean>('dir_writable', { dir });
export const tempDir = (sub?: string) => invoke<string>('temp_dir', { sub: sub ?? null });

/** Calls `cb` with the first dropped path. Resolves to an unlisten function. */
export function onFileDrop(cb: (path: string) => void): Promise<() => void> {
  return getCurrentWebview().onDragDropEvent((event) => {
    const p = event.payload;
    if (p.type === 'drop' && p.paths.length > 0) cb(p.paths[0]);
  });
}

// TODO(Task 8): move the 'Videos' filter label into src/strings.ts when it is created.
export function pickVideo(): Promise<string | null> {
  return open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Videos', extensions: ['mp4', 'mkv', 'mov', 'm4v', 'webm'] }],
  });
}

export function pickSavePath(defaultPath: string): Promise<string | null> {
  return save({ defaultPath });
}

export const revealInFolder = (path: string) => revealItemInDir(path);
export const setTitle = (text: string) => getCurrentWindow().setTitle(text);

/** URL the webview can load a local file from. Never build asset-protocol URLs by hand. */
export const fileUrl = (path: string) => convertFileSrc(path);
