import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Checks the Tauri shell files against the plan. The Rust side only compiles in CI,
// so these guard the parts that can drift without a local Rust build.
const read = (p: string) => readFileSync(p, 'utf8');
const json = (p: string) => JSON.parse(read(p));

describe('tauri.conf.json', () => {
  const conf = json('src-tauri/tauri.conf.json');

  it('names the app once', () => {
    expect(conf.productName).toBe('Trimmy');
    expect(conf.identifier).toBe('app.trimmy.windows');
    expect(conf.version).toBe('0.1.0');
    expect(conf.build).toEqual({
      beforeDevCommand: 'npm run dev',
      devUrl: 'http://localhost:1420',
      beforeBuildCommand: 'npm run build',
      frontendDist: '../dist',
    });
  });

  it('has one Mica main window', () => {
    expect(conf.app.windows).toHaveLength(1);
    expect(conf.app.windows[0]).toMatchObject({
      label: 'main', title: 'Trimmy', width: 980, height: 720, minWidth: 720, minHeight: 560,
      center: true, transparent: true, windowEffects: { effects: ['mica'] },
    });
  });

  it('serves local files through the asset protocol under a strict CSP', () => {
    expect(conf.app.security.assetProtocol).toEqual({ enable: true, scope: ['**'] });
    expect(conf.app.security.csp).toBe(
      "default-src 'self'; connect-src ipc: http://ipc.localhost; " +
      "img-src 'self' asset: http://asset.localhost data:; " +
      "media-src 'self' asset: http://asset.localhost; style-src 'self' 'unsafe-inline'",
    );
  });

  it('bundles NSIS with sidecars and licences, and never claims file types', () => {
    expect(conf.bundle.targets).toEqual(['nsis']);
    expect(conf.bundle.externalBin).toEqual(['binaries/ffmpeg', 'binaries/ffprobe']);
    // The shared FFmpeg build's DLLs go to the resource root, which on Windows is the folder
    // holding trimmy.exe and the sidecars, so ffmpeg.exe and ffprobe.exe find them.
    expect(conf.bundle.resources).toEqual({ 'LICENSES/': 'LICENSES/', 'ffmpeg-dlls/*.dll': '' });
    expect(conf.bundle.windows.nsis).toEqual({ installMode: 'currentUser', installerHooks: 'installer-hooks.nsh' });
    expect(conf.bundle.fileAssociations).toBeUndefined();
  });
});

describe('capabilities/default.json', () => {
  const cap = json('src-tauri/capabilities/default.json');
  const sidecars = [
    { name: 'binaries/ffmpeg', sidecar: true, args: true },
    { name: 'binaries/ffprobe', sidecar: true, args: true },
  ];

  it('grants only what the app uses', () => {
    expect(cap.identifier).toBe('default');
    expect(cap.windows).toEqual(['main']);
    expect(cap.permissions).toEqual([
      'core:default',
      'core:window:allow-set-title',
      'dialog:default',
      'opener:allow-reveal-item-in-dir',
      { identifier: 'shell:allow-spawn', allow: sidecars },
      { identifier: 'shell:allow-kill', allow: sidecars },
    ]);
  });
});

describe('installer-hooks.nsh', () => {
  const nsh = read('src-tauri/installer-hooks.nsh').replace(/\r\n/g, '\n');
  const exts = ['.mp4', '.mkv', '.mov'];

  it('registers an Open with entry for each type on install', () => {
    const post = nsh.slice(nsh.indexOf('NSIS_HOOK_POSTINSTALL'), nsh.indexOf('NSIS_HOOK_POSTUNINSTALL'));
    expect(post).toContain('WriteRegStr HKCU "Software\\Classes\\Trimmy.Video" "" "Video"');
    expect(post).toContain(
      'WriteRegStr HKCU "Software\\Classes\\Trimmy.Video\\shell\\open\\command" "" \'"$INSTDIR\\trimmy.exe" "%1"\'',
    );
    for (const e of exts) {
      expect(post).toContain(`WriteRegNone HKCU "Software\\Classes\\${e}\\OpenWithProgids" "Trimmy.Video"`);
    }
  });

  it('removes exactly those entries on uninstall', () => {
    const un = nsh.slice(nsh.indexOf('NSIS_HOOK_POSTUNINSTALL'));
    expect(un).toContain('DeleteRegKey HKCU "Software\\Classes\\Trimmy.Video"');
    for (const e of exts) {
      expect(un).toContain(`DeleteRegValue HKCU "Software\\Classes\\${e}\\OpenWithProgids" "Trimmy.Video"`);
    }
  });

  it('deletes the old FFmpeg DLLs before an upgrade copies the new ones, unless Trimmy is running', () => {
    // NSIS_HOOK_PREINSTALL is the hook Tauri's installer.nsi inserts at the top of Section Install, before File.
    const pre = nsh.slice(nsh.indexOf('!macro NSIS_HOOK_PREINSTALL'), nsh.indexOf('!macroend'));
    expect(pre.startsWith('!macro NSIS_HOOK_PREINSTALL\n')).toBe(true);
    const deletes = pre.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('Delete'));
    expect(deletes).toEqual(['Delete "$INSTDIR\\av*.dll"', 'Delete "$INSTDIR\\sw*.dll"', 'Delete "$INSTDIR\\postproc*.dll"']);
    // A running trimmy.exe cannot be opened for writing: then the DLLs stay, so cancelling at the
    // "Trimmy is running" prompt that follows the hook leaves a working install.
    expect(pre).toContain('FileOpen $0 "$INSTDIR\\trimmy.exe" a');
    expect(pre.indexOf('IfErrors trimmy_dlls_done')).toBeLessThan(pre.indexOf('Delete'));
    expect(pre.indexOf('trimmy_dlls_done:')).toBeGreaterThan(pre.lastIndexOf('Delete'));
    expect(pre).not.toMatch(/RMDir|Delete\s+(\/REBOOTOK\s+)?"\$INSTDIR\\\*/);
    // Exactly the hooks Tauri's NSIS template knows, each once.
    const hooks = [...nsh.matchAll(/^!macro (\w+)/gm)].map((m) => m[1]);
    expect(hooks).toEqual(['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_POSTUNINSTALL']);
  });

  it('never touches the default value of a file type', () => {
    const deletedKeys = nsh.split('\n').filter((l) => l.includes('DeleteRegKey'));
    for (const e of exts) {
      expect(nsh).not.toContain(`"Software\\Classes\\${e}" ""`);
      expect(deletedKeys.filter((l) => l.includes(`\\${e}`))).toEqual([]);
    }
  });
});

describe('ffmpeg pin', () => {
  it('pins a month-end shared LGPL build, never -latest-', () => {
    const pin = json('scripts/ffmpeg-pin.json');
    expect(pin).toEqual({
      repo: 'FFmpeg-Builds/FFmpeg-Builds',
      tag: 'autobuild-2026-11-30-12-45',
      asset: 'ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip',
      sha256: '6a8af335105d39a89a4314b03d913e5e2d37a54301ba3c88e9d4a02b04fdced7',
      commit: 'b19b76de5528db185d0887a931957afbb16d3194',
    });
    expect(pin.asset).not.toContain('-latest-');
    // Shared, not static: the static exes alone push the installer past ~80 MB.
    expect(pin.asset).toContain('-lgpl-shared-');
  });

  it('stages the shared build\'s DLLs for bundling, never ffplay', () => {
    const ps = read('scripts/fetch-ffmpeg.ps1');
    expect(ps).toContain("$dllDir = Join-Path $root 'src-tauri\\ffmpeg-dlls'");
    expect(ps).toContain("Get-ChildItem -LiteralPath $srcBin -Filter '*.dll' -File");
    expect(ps).not.toMatch(/ffplay\.exe['"]?\s*-Destination/);
    expect(read('.gitignore')).toMatch(/^src-tauri\/ffmpeg-dlls\/\r?$/m);
  });
});

describe('native commands', () => {
  const rs = read('src-tauri/src/native.rs');
  const lib = read('src-tauri/src/lib.rs');
  const ts = read('src/platform/native.ts');
  const commands = [...rs.matchAll(/#\[tauri::command\]\s*pub fn (\w+)/g)].map((m) => m[1]);

  it('declares the planned commands', () => {
    expect(commands.sort()).toEqual([
      'accent_colors', 'copy_file_to_clipboard', 'delete_file', 'dir_writable',
      'file_size', 'launch_file', 'path_exists', 'supports_mica', 'temp_dir',
    ]);
  });

  it('registers every command and wraps it in TS', () => {
    for (const c of commands) {
      expect(lib).toContain(`native::${c}`);
      expect(ts).toMatch(new RegExp(`invoke<[^>]+>\\('${c}'`));
    }
  });

  it('never builds asset URLs by hand', () => {
    expect(ts).toContain('convertFileSrc(');
    expect(ts).not.toMatch(/['"`]asset:/);
    expect(ts).not.toContain('asset.localhost');
  });
});
