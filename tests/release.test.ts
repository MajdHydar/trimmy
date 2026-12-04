import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { S } from '../src/strings';
import { ENCODER_ORDER } from '../src/engine/encoders';
import { SMALL } from '../src/engine/sizing';

// Checks the release pipeline, README and third-party notice against the plan and the code.
// The workflow only runs on GitHub, so these guard the parts that can drift without a CI run.
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const json = (p: string) => JSON.parse(read(p));
const pin = json('scripts/ffmpeg-pin.json');

/** The text of one step, from its `- name: <name>` line up to the next step. */
function step(yml: string, name: string): string {
  const start = yml.indexOf(`      - name: ${name}\n`);
  expect(start, `step "${name}"`).toBeGreaterThanOrEqual(0);
  const next = yml.indexOf('\n      - ', start + 1);
  return yml.slice(start, next < 0 ? undefined : next);
}

describe('release.yml', () => {
  const yml = read('.github/workflows/release.yml');
  const build = read('.github/workflows/build.yml');

  it('runs only on v* tags', () => {
    expect(yml).toMatch(/^on:\n {2}push:\n {4}tags: \['v\*'\]\n\n/m);
    expect(yml).not.toMatch(/^ {2}pull_request:/m);
    expect(yml).not.toMatch(/^ {4}branches:/m);
  });

  it('grants write access only to the release job', () => {
    expect(yml).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(yml).toMatch(/^ {2}release:\n {4}runs-on: windows-latest\n {4}permissions:\n {6}contents: write\n/m);
    expect(yml.match(/contents: write/g)).toHaveLength(1);
  });

  const CHECKOUT = '    steps:\n      - uses: actions/checkout@v7\n';

  it('runs exactly the same build steps as build.yml', () => {
    // Both start with the same checkout; everything build.yml does after it, release.yml does too, unchanged.
    expect(build).toContain(CHECKOUT);
    expect(yml).toContain(CHECKOUT);
    const afterCheckout = build.indexOf(CHECKOUT) + CHECKOUT.length;
    const shared = build.slice(
      build.indexOf('      - ', afterCheckout),
      build.indexOf('      - uses: actions/upload-artifact'),
    );
    expect(shared.startsWith('      - uses: actions/setup-node@')).toBe(true);
    expect(shared).toContain('- name: Assemble portable zip');
    expect(shared.trimEnd().length).toBeGreaterThan(500);
    expect(yml).toContain(shared);
  });

  it('builds with the committed Cargo.lock', () => {
    for (const f of [build, yml]) {
      expect(step(f, 'Rust tests')).toContain('run: cargo test --manifest-path src-tauri/Cargo.toml --locked\n');
      expect(step(f, 'Build installer')).toContain('run: npx tauri build -- --locked\n');
      expect(f).not.toContain('name: cargo-lock');
    }
    expect(read('src-tauri/Cargo.lock')).toMatch(/^name = "trimmy"$/m);
  });

  it('proves the shared FFmpeg runs from the app folder and the installer stays under 80 MB', () => {
    const check = step(build, 'Check bundled FFmpeg and installer size');
    expect(build.indexOf(check)).toBeGreaterThan(build.indexOf('      - name: Build installer\n'));
    expect(check).toContain("$dlls = @(Get-ChildItem src-tauri/ffmpeg-dlls -Filter *.dll -File)");
    expect(check).toContain('& "$release/ffmpeg.exe" -hide_banner -version');
    expect(check).toContain('& "$release/ffprobe.exe" -version');
    expect(check.match(/if \(\$LASTEXITCODE -ne 0\) \{ throw/g)).toHaveLength(2);
    expect(check).toContain('if ($size -ge 80000000) { throw');
  });

  it('puts the FFmpeg DLLs beside trimmy.exe in the portable zip', () => {
    const portable = step(build, 'Assemble portable zip');
    expect(portable).toContain("foreach ($file in @('trimmy.exe', 'ffmpeg.exe', 'ffprobe.exe') + $dlls.Name)");
    expect(portable).toContain('Copy-Item -LiteralPath "$release/$file" -Destination $stage');
    expect(portable).not.toContain('ffplay');
  });

  it('downloads the FFmpeg source for the same pin as fetch-ffmpeg.ps1', () => {
    expect(read('scripts/fetch-ffmpeg.ps1')).toContain("Join-Path $PSScriptRoot 'ffmpeg-pin.json'");
    const dl = step(yml, 'Download FFmpeg source');
    expect(dl).toContain('$pin = Get-Content -Raw scripts/ffmpeg-pin.json | ConvertFrom-Json');
    expect(dl).toContain('$archive = "ffmpeg-source-$($pin.commit).tar.gz"');
    expect(dl).toContain('Invoke-WebRequest -Uri "https://github.com/FFmpeg/FFmpeg/archive/$($pin.commit).tar.gz" -OutFile $archive');
    expect(dl).toContain('src-tauri/LICENSES/FFMPEG-SOURCE.txt');
    // No commit hashes written into the workflow, so it cannot fall out of step with the pin.
    expect(yml).not.toMatch(/\b[0-9a-f]{40}\b/);
  });

  it('attaches the installer, portable zip, licences, source and checksums', () => {
    const collect = step(yml, 'Collect release files');
    for (const asset of [
      'src-tauri/target/release/bundle/nsis/*.exe',
      'Copy-Item Trimmy-portable.zip $out',
      'src-tauri/LICENSES/FFMPEG-*.txt',
      'Copy-Item LICENSES/THIRD-PARTY.md $out',
      'Copy-Item "ffmpeg-source-$($pin.commit).tar.gz" $out',
      'SHA256SUMS.txt',
      'Get-FileHash -Algorithm SHA256',
    ]) {
      expect(collect).toContain(asset);
    }
    // SHA256SUMS.txt is written last, over every file collected before it.
    expect(collect.indexOf('SHA256SUMS.txt')).toBeGreaterThan(collect.indexOf('ffmpeg-source-'));
  });

  it('creates a draft release and never publishes it', () => {
    const create = step(yml, 'Create draft release');
    expect(create).toContain('$files = @(Get-ChildItem release-files -File');
    expect(create).toMatch(/^ *gh release create \$env:GITHUB_REF_NAME @files --draft --verify-tag /m);
    expect(create).toContain('GH_TOKEN: ${{ github.token }}');
    expect(yml).not.toContain('--draft=false');
    expect(yml).not.toContain('gh release edit');
    expect(yml).not.toMatch(/\$\{\{\s*github\.ref_name/); // the tag goes in through the environment
  });

  it('checks the tag against every version field first, right after checkout', () => {
    const check = step(yml, 'Check the tag matches the app version');
    const firstAfterCheckout = yml.indexOf('\n      - ', yml.indexOf(CHECKOUT) + CHECKOUT.length) + 1;
    expect(yml.indexOf(check)).toBe(firstAfterCheckout);
    expect(check).toContain('if ($env:GITHUB_REF_NAME -ne "v$version")');
    for (const file of ['src-tauri/tauri.conf.json', 'package.json', 'src-tauri/Cargo.toml']) {
      expect(check).toContain(`'${file}' = `);
      expect(check).toContain(`Get-Content -Raw ${file}`);
    }
    expect(check).toContain('foreach ($file in $versions.Keys)');
    // The three files agree today, so a matching tag passes.
    const cargo = /^\[package\][^[]*?^version\s*=\s*"([^"]+)"/ms.exec(read('src-tauri/Cargo.toml'));
    expect(new Set([json('package.json').version, json('src-tauri/tauri.conf.json').version, cargo?.[1]]).size).toBe(1);
  });
});

describe('README.md', () => {
  const md = read('README.md');

  it('opens with the agreed line', () => {
    const firstParagraph = md.split('\n\n')[1];
    expect(firstParagraph).toBe(
      'Trimmy is a tiny video trimmer for Windows. Drop a clip, keep the part you want, ' +
      'save it in full quality or small enough for Discord and WhatsApp.',
    );
  });

  it('explains the SmartScreen step and why it appears', () => {
    expect(md).toContain('SmartScreen');
    expect(md).toContain('1. Select **More info**.\n2. Select **Run anyway**.');
    expect(md).toContain('Trimmy is an unsigned open-source app');
  });

  it('links downloads, the screenshot and the licences', () => {
    expect(md).toContain('](https://github.com/MajdHydar/trimmy/releases/latest)');
    expect(md).toContain('](docs/screenshot.png)');
    expect(md).toContain('`Trimmy-portable.zip`');
    expect(md).toContain('Not the macOS clipboard app called Trimmy.');
    expect(md).toContain('[MIT License](LICENSE)');
    expect(md).toContain('LGPL-3.0');
    expect(md).toContain('(LICENSES/THIRD-PARTY.md)');
  });

  it('states what was and was not tested', () => {
    expect(md).toContain('- Windows 11\n- NVIDIA RTX 50-series graphics\n- AMD integrated graphics');
    expect(md).toContain('Not yet tested: Intel graphics (Quick Sync) and Windows 10.');
  });

  it('gives the build-from-source steps', () => {
    expect(md).toContain('pwsh scripts/fetch-ffmpeg.ps1\nnpm ci\nnpx tauri build');
    for (const need of ['Node.js](https://nodejs.org/) 22 or later', 'Rust', 'Microsoft C++ Build Tools']) {
      expect(md).toContain(need);
    }
  });

  it('uses the app\'s own button names and output names', () => {
    for (const label of [S.chooseFile, S.saveFull, S.saveSmall, S.copyFile, S.showInFolder, S.sound]) {
      expect(md).toContain(`**${label}**`);
    }
    expect(md).toContain('`<name> (trimmed).mp4`');
    expect(md).toContain('`<name> (small).mp4`');
    expect(md).toContain('`<name> (trimmed 2).mp4`');
  });

  it('matches the small-file rules in the engine', () => {
    expect(S.saveSmallSub).toContain('Under 20 MB');
    expect(SMALL.targetBytes).toBeLessThanOrEqual(20_000_000);
    expect(md).toContain('under 20 MB');
    expect(md).toContain('up to 1080p and 60 fps');
    expect(ENCODER_ORDER).toEqual(['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf']);
    expect(md).toContain('NVIDIA (NVENC), then AMD (AMF), then Intel (Quick Sync)');
  });
});

describe('LICENSES/THIRD-PARTY.md', () => {
  const md = read('LICENSES/THIRD-PARTY.md');

  it('names the pinned FFmpeg build exactly', () => {
    for (const v of [pin.commit, pin.tag, pin.asset, pin.sha256]) expect(md).toContain(v);
    expect(md).toContain('LGPL-3.0-or-later');
    expect(md).toContain(`ffmpeg-source-${pin.commit}.tar.gz`);
    // Only the pinned FFmpeg-Builds tag appears.
    expect(new Set(md.match(/autobuild-[0-9-]+/g))).toEqual(new Set([pin.tag]));
  });

  it('links every library to its build script at the pinned tag', () => {
    const links = [...md.matchAll(/\]\((https:\/\/github\.com\/[^)]+\/scripts\.d\/[^)]+)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(50);
    for (const l of links) {
      expect(l.startsWith(`https://github.com/${pin.repo}/blob/${pin.tag}/scripts.d/`)).toBe(true);
    }
  });

  it('lists no GPL-only or nonfree library as included', () => {
    const included = md.slice(0, md.indexOf('### Not in this build'));
    for (const lib of ['x264', 'x265', 'xvid', 'fdk-aac', 'rubberband', 'vidstab', 'frei0r']) {
      expect(included.toLowerCase()).not.toContain(`/scripts.d/50-${lib}.sh`);
    }
  });
});

// tauri.conf.json bundles src-tauri/LICENSES/ into the installer, and build.yml copies it into the
// portable zip, so the notices committed there ship with every copy of the app.
describe('src-tauri/LICENSES (shipped in the installer and portable zip)', () => {
  const notices = read('src-tauri/LICENSES/THIRD-PARTY-NOTICES.txt');
  const part = (n: number) => notices.slice(notices.indexOf(`\nPart ${n}. `), notices.indexOf(`\nPart ${n + 1}. `));

  it('holds the third-party notices and a current copy of THIRD-PARTY.md, neither ignored by git', () => {
    expect(read('src-tauri/LICENSES/THIRD-PARTY.md')).toBe(read('LICENSES/THIRD-PARTY.md'));
    expect(notices.length).toBeGreaterThan(100_000);
    // The only src-tauri/LICENSES rule in .gitignore is the one for the files fetch-ffmpeg.ps1 writes.
    expect(read('.gitignore').match(/^src-tauri\/LICENSES.*$/gm)).toEqual(['src-tauri/LICENSES/FFMPEG-*']);
    expect(read('LICENSES/THIRD-PARTY.md')).toContain('`THIRD-PARTY-NOTICES.txt`');
  });

  it('names the pinned FFmpeg build', () => {
    for (const v of [pin.commit, pin.tag, pin.asset]) expect(part(1)).toContain(v);
    expect(new Set(notices.match(/autobuild-[0-9-]+/g))).toEqual(new Set([pin.tag]));
  });

  it('has an entry for every library THIRD-PARTY.md lists as built into FFmpeg', () => {
    const md = read('LICENSES/THIRD-PARTY.md');
    const included = md.slice(0, md.indexOf('### Not in this build'));
    const scripts = [...included.matchAll(/\]\((https:\/\/github\.com\/[^)]+\/scripts\.d\/[^)]+)\)/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(50);
    for (const s of scripts) expect(part(2), s).toContain(s);
  });

  // The text of one Part 2 entry, from its name line to the next entry.
  const entry = (name: string) => {
    const p2 = part(2);
    const at = p2.indexOf(`\n${'-'.repeat(78)}\n${name}\n`);
    expect(at, name).toBeGreaterThan(0);
    const end = p2.indexOf(`\n${'-'.repeat(78)}\n`, at + 1);
    return p2.slice(at, end < 0 ? undefined : end);
  };

  it('states the Independent JPEG Group credit that FFmpeg\'s libjpeg-derived DCT code requires', () => {
    // jfdctfst.c, jfdctint_template.c and jrevdct.c: "If only executable code is distributed, then the
    // accompanying documentation must state that this software is based in part on the work of the IJG".
    expect(part(1)).toContain('This software is based in part on the work of the Independent JPEG Group.');
    expect(part(1)).toContain('copyright (C) 1994-1996, Thomas G. Lane');
    expect(read('LICENSES/THIRD-PARTY.md')).toContain('based in part on the work of the Independent JPEG Group');
  });

  it("carries the notices of FFmpeg's own files that are under MIT, ISC or BSD licences", () => {
    const p1 = part(1);
    expect(p1).toContain('--- Files in FFmpeg under other permissive licences ---');
    expect(p1).toContain('Rich Felker'); // libavutil/avsscanf.c (MIT, from musl)
    expect(p1).toContain('Kokem'); // libavfilter/ebur128.c (MIT, from libebur128)
    expect(p1).toContain('Theodore Ts'); // libavutil/uuid.c (BSD, binary copies must carry the notice)
    expect(p1).toContain('Michael Niedermayer'); // libavcodec/faandct.c (ISC)
    expect(p1).toContain('MIPS Technologies, Inc.'); // libavutil/fixed_dsp.c and others (BSD)
    expect(p1).toContain('The WebRTC project authors'); // libavcodec/ilbcdec.c (BSD)
    expect(p1).toContain('Sandflow Consulting LLC'); // libavformat/imf*.c (BSD)
    expect(p1).toContain('Copyright (C) 2005-2024 x264 project'); // libavutil/x86/x86inc.asm (ISC)
    expect(read('LICENSES/THIRD-PARTY.md')).toContain("FFmpeg's own source files that are under MIT, ISC, BSD");
  });

  it('carries the notices of code that libraries bundle from other projects', () => {
    const sdl = entry('SDL2');
    expect(sdl).toContain('Adrien Descamps');
    expect(sdl).toContain('--- Bundled: HIDAPI (SDL src/hidapi), used under the BSD-style licence ---');
    expect(sdl).toContain('Copyright (c) 2010, Alan Ott, Signal 11 Software');
    expect(entry('librist')).toContain('Dave Gamble and cJSON contributors');
    expect(entry('librist')).toContain('Copyright (C) 2011-2023, Yann Collet.');
    expect(entry('libssh')).toContain('Niels Provos');
    expect(entry('libssh')).toContain('Ted Unangst');
    expect(entry('FreeType')).toContain('Computing Research Labs, New Mexico State University');
    expect(entry('pixman')).toContain('Soren Sandmann Pedersen');
    expect(entry('cairo')).toContain('M Joonas Pihlaja');
  });

  it('lists only Rust crates and npm packages that are in the lockfiles', () => {
    const lock = read('src-tauri/Cargo.lock');
    const crates = [...part(4).matchAll(/^([A-Za-z0-9_-]+) (\d+\.\d+\.\d+\S*)\n {4}Licence: /gm)];
    expect(crates.length).toBeGreaterThan(200);
    for (const [, name, version] of crates) {
      expect(lock, `${name} ${version} is not in Cargo.lock; regenerate THIRD-PARTY-NOTICES.txt`)
        .toContain(`name = "${name}"\nversion = "${version}"\n`);
    }
    for (const dep of ['tauri', 'tauri-plugin-shell', 'tauri-plugin-dialog', 'tauri-plugin-opener', 'serde', 'clipboard-win', 'windows']) {
      expect(part(4)).toMatch(new RegExp(`^${dep} \\d`, 'm'));
    }
    const npmLock = json('package-lock.json');
    const pkg = json('package.json');
    for (const name of Object.keys(pkg.dependencies)) {
      expect(part(5)).toContain(`${name} ${npmLock.packages[`node_modules/${name}`].version}\n`);
    }
  });

  it('includes the full text of every shared licence it refers to', () => {
    const shared = notices.slice(notices.indexOf('\nPart 6. '));
    for (const [sec, start] of [
      ['6.1', 'Apache License'], ['6.2', 'GNU LESSER GENERAL PUBLIC LICENSE'], ['6.3', 'GNU LIBRARY GENERAL PUBLIC LICENSE'],
      ['6.4', 'GNU LESSER GENERAL PUBLIC LICENSE'], ['6.5', 'GNU GENERAL PUBLIC LICENSE'], ['6.6', 'Mozilla Public License'],
      ['6.7', 'Boost Software License'],
    ]) {
      const at = shared.indexOf(`\n${sec}  `);
      expect(at, sec).toBeGreaterThan(0);
      expect(shared.slice(at, at + 400)).toContain(start);
    }
    for (const sec of new Set(notices.match(/is in section (\d\.\d)/g))) {
      expect(shared).toContain(`\n${sec.slice(-3)}  `);
    }
  });
});
