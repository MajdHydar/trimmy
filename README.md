# Trimmy

Trimmy is a tiny video trimmer for Windows. Drop a clip, keep the part you want, save it in full quality or small enough for Discord and WhatsApp.

![Trimmy's three screens: drop a video, trim it, saved](docs/screenshot.png)

Not the macOS clipboard app called Trimmy.

## Download

Get the latest version from the [releases page](https://github.com/MajdHydar/trimmy/releases/latest). There are two downloads:

- **Installer** (the `-setup.exe` file). Installs for your Windows account only, so it doesn't ask for administrator rights. It adds Trimmy to the "Open with" menu for `.mp4`, `.mkv` and `.mov` files.
- **Portable** (`Trimmy-portable.zip`). Unzip it anywhere and run `trimmy.exe`. Nothing is installed, and Trimmy isn't added to the "Open with" menu.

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

After saving, **Copy file** puts the file itself on the clipboard, so you can paste it into a Discord or WhatsApp chat on your PC with Ctrl+V. **Show in folder** opens it in File Explorer.

Turn **Sound** off to save the file without audio.

Keyboard: Space plays or pauses the selection. Left and Right move the last handle you touched by one frame, and Shift+Left and Shift+Right by one second. On the saved screen, Esc goes back to the same selection, in case you want the other version too.

Trimmy works offline. Your video never leaves your PC, and there are no accounts or telemetry.

### Smaller files and your graphics card

Smaller files are made with your graphics card's video encoder when there is one: NVIDIA (NVENC), then AMD (AMF), then Intel (Quick Sync). If none of them works, Trimmy uses the H.264 encoder built into Windows. If that isn't available either, only full-quality saves are possible.

HDR clips are converted to standard colour, and if a clip has more than one audio track (for example game and microphone), the tracks are mixed into one.

## Tested on

- Windows 11
- NVIDIA RTX 50-series graphics
- AMD integrated graphics

Not yet tested: Intel graphics (Quick Sync) and Windows 10.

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
