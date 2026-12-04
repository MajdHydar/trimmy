import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { cacheId } from '../src/app/state';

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

  it('creates the window hidden, so no white frame shows before the UI', () => {
    // src/main.ts shows it after the first render; lib.rs shows it anyway if it is still hidden after 1.5 s.
    expect(conf.app.windows[0].visible).toBe(false);
    // A background colour would be painted opaque by the window layer under Mica; transparent already keeps
    // WebView2's own background clear.
    expect(conf.app.windows[0].backgroundColor).toBeUndefined();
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
    // Trimmy's own LICENSE goes there too, as in the portable zip, where THIRD-PARTY-NOTICES.txt says it is.
    expect(conf.bundle.resources).toEqual({ 'LICENSES/': 'LICENSES/', '../LICENSE': 'LICENSE', 'ffmpeg-dlls/*.dll': '' });
    expect(conf.bundle.windows.nsis).toEqual({ installMode: 'currentUser', installerHooks: 'installer-hooks.nsh' });
    expect(conf.bundle.fileAssociations).toBeUndefined();
  });

  it('ships LICENSE beside trimmy.exe in the installer and the portable zip, where the notices say it is', () => {
    // On Windows the resource root is the folder holding trimmy.exe.
    expect(conf.bundle.resources['../LICENSE']).toBe('LICENSE');
    expect(read('.github/workflows/build.yml')).toMatch(/^ {10}Copy-Item LICENSE \$stage\r?$/m);
    expect(read('src-tauri/LICENSES/THIRD-PARTY-NOTICES.txt')).toContain('(see LICENSE beside trimmy.exe)');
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
      'core:window:allow-show',
      'core:window:allow-set-focus',
      // onCloseRequested destroys the window itself once its handler returns (src/platform/native.ts onWindowClose).
      'core:window:allow-destroy',
      'dialog:default',
      'opener:allow-reveal-item-in-dir',
      { identifier: 'shell:allow-spawn', allow: sidecars },
      { identifier: 'shell:allow-kill', allow: sidecars },
    ]);
  });
});

describe('closing the window during a save', () => {
  const main = read('src/main.ts');
  const ts = read('src/platform/native.ts');

  it('waits for the cancelled save to delete its half-written file, and never stops the window closing', () => {
    // The handler never throws and never calls preventDefault, so the API's destroy() always follows it.
    expect(ts).toMatch(/getCurrentWindow\(\)\.onCloseRequested\(async \(\) => \{\s*await beforeClose\(\)\.catch\(\(\) => \{\}\);\s*\}\);/);
    expect(ts).not.toContain('preventDefault');
    expect(main).toMatch(/onWindowClose\(\(\) => finishSaveBeforeClose\(\s*saveAbort && saveRun \? \{ abort: \(\) => saveAbort\?\.abort\(\), done: saveRun \} : null,/);
    // Every save goes through startSave, which records the run that closing waits for.
    expect(main).toContain('save: startSave,');
    expect(main).toMatch(/const run = save\(mode\);\s*saveRun = run;/);
    expect(main.match(/\bsave\(m(ode)?\)/g)).toEqual(['save(mode)']);
  });

  it('the Save dialog offers MP4 only', () => {
    expect(ts).toContain("save({ defaultPath, filters: [{ name: S.mp4Filter, extensions: ['mp4'] }] })");
  });

  it('a small save goes through saveWithRedetect and a picked output is checked against the source', () => {
    expect(main).toContain('await saveWithRedetect({');
    expect(main).toContain('redetect: (failed) => redetectEncoder(tauriRunner, localStorage, failed),');
    expect(main).toMatch(/if \(samePath\(outPath, s\.info\.path\)\) \{\s*dispatch\(\{ type: 'saveFailed', message: S\.sameAsSource \}\);/);
    expect(main).toContain('outPath, outputExisted, deleteFile, signal,');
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
    // Only FFmpeg's own DLL names, never a broad av*.dll / sw*.dll that could match another program's files.
    expect(deletes).toEqual(['avcodec', 'avdevice', 'avfilter', 'avformat', 'avutil', 'swresample', 'swscale', 'postproc']
      .map((n) => `Delete "$INSTDIR\\${n}-*.dll"`));
    // Only an upgrade: with no trimmy.exe in the folder (a fresh install, maybe into a folder such as D:\Tools that
    // holds other programs) the hook jumps straight past every Delete.
    expect(pre).toContain('IfFileExists "$INSTDIR\\trimmy.exe" 0 trimmy_dlls_done');
    expect(pre).not.toContain('trimmy_dlls_unlocked');
    // A running trimmy.exe cannot be opened for writing: then the DLLs stay, so cancelling at the
    // "Trimmy is running" prompt that follows the hook leaves a working install.
    expect(pre).toContain('FileOpen $0 "$INSTDIR\\trimmy.exe" a');
    expect(pre.indexOf('IfFileExists')).toBeLessThan(pre.indexOf('Delete'));
    expect(pre.indexOf('IfErrors trimmy_dlls_done')).toBeLessThan(pre.indexOf('Delete'));
    expect(pre.indexOf('trimmy_dlls_done:')).toBeGreaterThan(pre.lastIndexOf('Delete'));
    // No other label sits between the checks and the deletes, so nothing can jump into them.
    expect(pre.slice(0, pre.lastIndexOf('Delete')).match(/^\s*\w+:\s*$/m)).toBeNull();
    expect(pre).not.toMatch(/RMDir|Delete\s+(\/REBOOTOK\s+)?"\$INSTDIR\\\*/);
    // Exactly the hooks Tauri's NSIS template knows, each once.
    const hooks = [...nsh.matchAll(/^!macro (\w+)/gm)].map((m) => m[1]);
    expect(hooks).toEqual(['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_POSTUNINSTALL']);
  });

  it('tells Explorer the associations changed after install and uninstall, so Open with updates at once', () => {
    const notify = "System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'";
    const post = nsh.slice(nsh.indexOf('!macro NSIS_HOOK_POSTINSTALL'), nsh.indexOf('!macro NSIS_HOOK_POSTUNINSTALL'));
    const un = nsh.slice(nsh.indexOf('!macro NSIS_HOOK_POSTUNINSTALL'));
    for (const hook of [post, un]) {
      expect(hook.split(notify)).toHaveLength(2);
      // After the last registry change of that hook.
      expect(hook.indexOf(notify)).toBeGreaterThan(hook.lastIndexOf('OpenWithProgids'));
      expect(hook.indexOf(notify)).toBeLessThan(hook.indexOf('!macroend'));
    }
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
  const modules = { native: read('src-tauri/src/native.rs'), cache: read('src-tauri/src/cache.rs') };
  const lib = read('src-tauri/src/lib.rs');
  const ts = read('src/platform/native.ts');
  const commands = Object.entries(modules).flatMap(([mod, rs]) =>
    [...rs.matchAll(/#\[tauri::command\]\s*pub (?:async )?fn (\w+)/g)].map((m) => `${mod}::${m[1]}`));

  it('declares the planned commands', () => {
    expect(commands.sort()).toEqual([
      'cache::claim_cache',
      'native::accent_colors', 'native::copy_file_to_clipboard', 'native::delete_file', 'native::dir_writable',
      'native::file_size', 'native::launch_file', 'native::path_exists', 'native::supports_mica', 'native::temp_dir',
    ]);
  });

  it('registers every command and wraps it in TS', () => {
    for (const c of commands) {
      expect(lib).toContain(c);
      expect(ts).toMatch(new RegExp(`invoke<[^>]+>\\('${c.split('::')[1]}'`));
    }
  });

  it('shows the hidden window after 1.5 s if the UI has not', () => {
    expect(lib).toContain('const SHOW_FALLBACK: Duration = Duration::from_millis(1500);');
    expect(lib).toMatch(/std::thread::sleep\(SHOW_FALLBACK\);\s*if let Some\(window\) = handle\.get_webview_window\("main"\)/);
    expect(lib).toContain('if window.is_visible().ok() != Some(true) {');
    expect(lib).toContain('let _ = window.show();');
  });

  it('sweeps stale clip caches after start-up and tidies its own on exit', () => {
    expect(lib).toMatch(/std::thread::sleep\(SWEEP_DELAY\);\s*cache::sweep\(&cache::cache_root\(\)\);/);
    expect(lib).toMatch(/if let tauri::RunEvent::Exit = event \{\s*cache::release_all\(&cache::cache_root\(\)\);/);
    // Only the Trimmy temp folder, and only names cacheId makes (8 lowercase hex digits, src/app/state.ts).
    expect(modules.cache).toContain('std::env::temp_dir().join("Trimmy")');
    for (const [p, size] of [['C:\\a.mp4', 1], ["D:\\Videos\\A Gentlemen's \u0645\u0644\u0641\\clip.mp4", 1_100_000_000], ['', 0]] as const) {
      expect(cacheId(p, size)).toMatch(/^[0-9a-f]{8}$/);
    }
    expect(modules.cache).toContain(
      "name.len() == 8 && name.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))",
    );
    // The UI takes its cache folder through claim_cache, so it is held from the start.
    const main = read('src/main.ts');
    expect(main).toContain('const dir = await claimCache(cacheSub);');
    expect(main).not.toContain('await tempDir(cacheSub);\n    if (!live()) return;');
  });

  it('never builds asset URLs by hand', () => {
    expect(ts).toContain('convertFileSrc(');
    expect(ts).not.toMatch(/['"`]asset:/);
    expect(ts).not.toContain('asset.localhost');
  });
});
