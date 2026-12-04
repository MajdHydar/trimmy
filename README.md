<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.png">
    <img alt="Trimmy. Trim a video in seconds. Save it in full quality, or small enough for Discord." src="docs/brand/banner-light.png" width="800">
  </picture>
</p>

Trimmy is a tiny video trimmer for Windows. Drop a clip, keep the part you want, save it in full quality or small enough for Discord and WhatsApp.

[![Build](https://github.com/MajdHydar/trimmy/actions/workflows/build.yml/badge.svg)](https://github.com/MajdHydar/trimmy/actions/workflows/build.yml)
[![Latest release](https://img.shields.io/github/v/release/MajdHydar/trimmy)](https://github.com/MajdHydar/trimmy/releases/latest)
[![License: MIT](https://img.shields.io/github/license/MajdHydar/trimmy)](LICENSE)

[Download](#download) · [How it works](#how-it-works) · [Build from source](#build-from-source)

Not the macOS clipboard app called Trimmy.

<p align="center">
  <img alt="Trimmy's trim screen: a video preview, a trim bar with two handles, and the buttons Save in full quality and Save smaller file." src="docs/screenshots/trim.png" width="720"><br>
  <em>Move the two handles, then pick how to save.</em>
</p>

<table>
  <tr>
    <td width="33%"><img alt="Trimmy's start screen with the text Drop a video here and a Choose a file button." src="docs/screenshots/drop.png"></td>
    <td width="33%"><img alt="Trimmy's trim screen with a sunset video and the middle part selected." src="docs/screenshots/trim.png"></td>
    <td width="33%"><img alt="Trimmy's saved screen with the new file name and the buttons Copy file and Show in folder." src="docs/screenshots/saved.png"></td>
  </tr>
  <tr>
    <td align="center">1. Drop a video</td>
    <td align="center">2. Trim it</td>
    <td align="center">3. Copy or find the new file</td>
  </tr>
</table>

## Why Trimmy

- **A replacement for the old Photos Trim.** Open a clip, move two handles, save. No timeline, no project, no export settings.
- **Full quality without re-encoding.** The video is copied exactly as it is, so a 30 second cut takes about 2 seconds and loses nothing.
- **Small enough for Discord and WhatsApp.** One button makes a file under 20 MB, which fits Discord's free upload limit.
- **Private.** It works offline. Your video never leaves your PC, and there are no accounts or telemetry.
- **Small and quick.** The installer is about 53 MB and the window opens in a fraction of a second (see [Tested on](#tested-on)).

## Download

Get the latest version from the [releases page](https://github.com/MajdHydar/trimmy/releases/latest). There are two downloads:

- **Installer** (the `-setup.exe` file). Installs for your Windows account only, so it doesn't ask for administrator rights. It adds Trimmy to the "Open with" menu for `.mp4`, `.mkv` and `.mov` files.
- **Portable** (`Trimmy-portable.zip`). Unzip it anywhere and run `trimmy.exe`. Nothing is installed, and Trimmy isn't added to the "Open with" menu.
  It needs the Microsoft Edge WebView2 Runtime, which is built into Windows 11 and current Windows 10 (the installer adds it if it's missing).

Trimmy is built for 64-bit Windows 10 and 11. Each release also includes a `SHA256SUMS.txt` file with a SHA-256 checksum for every download.

### "Windows protected your PC"

The first time you run the installer or `trimmy.exe`, Windows SmartScreen may block it. To run it:

1. Select **More info**.
2. Select **Run anyway**.

This appears because Trimmy is an unsigned open-source app. Signing needs a paid code-signing certificate, and SmartScreen warns about unsigned apps it hasn't seen often. Every download is built from this repository by GitHub Actions, and the build steps are in `.github/workflows/release.yml`.

## How it works

1. Drop a video on the window, or select **Choose a file**. MP4, MKV and MOV files of any size work.
2. Drag the two handles on the trim bar to the part you want to keep. Space plays the selected part.
3. Choose how to save it:
   - **Save in full quality** copies the video exactly as it is, without re-encoding, so it takes seconds even for large files. The cut has to start on a keyframe, so it can start slightly before your handle; Trimmy tells you when that is more than half a second. If the audio isn't AAC, only the audio is converted to AAC; the video is still copied as it is.
   - **Save smaller file** makes a file under 20 MB, which fits Discord's free upload limit and also works on WhatsApp. It uses up to 1080p and 60 fps. For longer selections it lowers the frame rate to 30 fps, then the resolution to 720p. If the selection is too long even for that, Trimmy tells you the longest length that fits.
4. The new file is saved next to the original as `<name> (trimmed).mp4` or `<name> (small).mp4`. Trimmy never overwrites a file: if the name is taken, it adds a number, such as `<name> (trimmed 2).mp4`.

After saving, **Copy file** puts the file itself on the clipboard, so you can paste it into a Discord or WhatsApp chat on your PC with Ctrl+V. **Show in folder** opens it in File Explorer. On WhatsApp, attach a full-quality file as a Document, or WhatsApp shrinks it.

Turn **Sound** off to save the file without audio.

### Keyboard shortcuts

| Key | What it does |
| --- | --- |
| Space | Play or pause the selection |
| Left, Right | Move the last handle you touched by one frame |
| Shift+Left, Shift+Right | Move it by one second |
| Esc (on the saved screen) | Go back to the same selection, to save the other version too |

### Smaller files and your graphics card

Smaller files are made with your graphics card's video encoder when there is one: NVIDIA (NVENC), then AMD (AMF), then Intel (Quick Sync). If none of them works, Trimmy uses the H.264 encoder built into Windows. If that isn't available either, only full-quality saves are possible.

HDR clips are converted to standard colour, and if a clip has more than one audio track (for example game and microphone), the tracks are mixed into one.

## Tested on

- Windows 11
- NVIDIA RTX 50-series graphics
- AMD integrated graphics

Not yet tested: Intel graphics (Quick Sync) and Windows 10.

These numbers come from one PC (an RTX 5080), so yours will differ:

| What | Time |
| --- | --- |
| Window appears | about 0.15 s |
| First frame of a 1 GB, 3440x1440, 120 fps clip | about 0.7 s |
| Save 30 s in full quality (exact copy) | about 1.7 s |
| Save 30 s as a smaller file, NVIDIA | about 5.5 s |
| Save 30 s as a smaller file, AMD | about 17 s |

The smaller file was under 19 MB. The installer is about 53 MB.

## FAQ

**Why does the full-quality cut start a little earlier than my handle?**
A copy without re-encoding can only begin on a keyframe, a frame the video can be decoded from. Trimmy starts at the keyframe at or before your handle. If that is more than half a second early, the button says how much. **Save smaller file** starts exactly where your handle is.

**Why does my smaller file look softer?**
It has to fit in 20 MB, so it is re-encoded at a lower bitrate. The longer the selection, the less data each second gets, so Trimmy lowers the frame rate and then the resolution. A shorter selection looks better. Use **Save in full quality** when quality matters more than size.

**Where does Trimmy put temporary files?**
In `%TEMP%\Trimmy`, one folder per open clip, holding thumbnails and, when needed, a preview copy (made when your PC can't play the original, and always for HDR clips, so their colours look right on screen). Closing the clip deletes them, and Trimmy removes leftovers from a crashed session the next time it starts. Your saved files go next to the original.

**Does it upload my video?**
No. Trimmy works offline, has no accounts and sends no telemetry. Your video stays on your PC.

**Does it run on Windows 10?**
It is built for 64-bit Windows 10 and 11, but it has only been tested on Windows 11 so far. If it doesn't work for you, please [open an issue](https://github.com/MajdHydar/trimmy/issues/new/choose).

## Build from source

You need:

- Windows 10 or 11, 64-bit
- [Node.js](https://nodejs.org/) 22 or later
- [Rust](https://www.rust-lang.org/tools/install)
- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (the "Desktop development with C++" workload)
- PowerShell 7 (`pwsh`)

Then, from the repository folder:

```powershell
pwsh scripts/fetch-ffmpeg.ps1
npm ci
npx tauri build
```

`fetch-ffmpeg.ps1` downloads the pinned FFmpeg build, checks its SHA-256 checksum and the encoders Trimmy needs, and puts `ffmpeg.exe`, `ffprobe.exe` and the FFmpeg DLLs they need where the build expects them. The installer is written to `src-tauri/target/release/bundle/nsis/`.

To run the engine tests against the same FFmpeg:

```powershell
$env:TRIMMY_FFMPEG_DIR = "$PWD\.ffmpeg\bin"
npm test
```

## License

Trimmy is released under the [MIT License](LICENSE).

Trimmy includes `ffmpeg.exe`, `ffprobe.exe` and the FFmpeg DLLs they load from [FFmpeg](https://ffmpeg.org/), which is licensed under the LGPL-3.0. They run as separate programs and are not modified. [`LICENSES/THIRD-PARTY.md`](LICENSES/THIRD-PARTY.md) lists the FFmpeg version, where its source is, and the libraries built into it. The installer and the portable zip include FFmpeg's licence and build configuration in their `LICENSES` folder, together with `THIRD-PARTY-NOTICES.txt`, which holds the copyright notices and licence texts of FFmpeg, the libraries built into it, and the Rust and JavaScript packages built into Trimmy. Each release includes the matching FFmpeg source archive, and `third-party-lgpl-mpl-sources.tar` with the source code of every LGPL or MPL library built into it.

## Credits

Trimmy is built on [FFmpeg](https://ffmpeg.org/), which does all the video work, and [Tauri](https://tauri.app/), which provides the app window. The logo and banner are in [`docs/brand`](docs/brand/README.md).
