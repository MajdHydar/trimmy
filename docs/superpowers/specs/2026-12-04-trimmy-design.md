# Trimmy — design

Date: 4 Dec 2026. Status: ready for owner approval (builder check done).
Research behind this doc: `docs/research/2026-12-04-clip-app-research.md`.
Screens: `docs/mockups/screens.html` (approved look, Windows-native greys).

## 1. What it is and why

Trimmy is a tiny, open-source Windows app that does one job: **cut a video
down to the part you want and save it**, fast, without losing quality.

It replaces the Trim tool that Windows 10's Photos app used to have. On
Windows 11 that job went to Clipchamp, which is slow to open, is a full
editor, caps free exports at 1080p, and pushes a subscription. The owner
records game clips with the NVIDIA App and wants to send short parts of them
on Discord and WhatsApp.

The owner's clips (measured with ffprobe): H.264 High 8-bit SDR, 3440×1440,
~120 fps (slightly variable), ~105 Mbps (about 13 MB per second), a keyframe
every ~0.25 s, and one AAC stereo track. Files are 70–90 s and ~1.1 GB.
Other users' clips will vary: HEVC, AV1, HDR/10-bit, MKV from OBS, and
keyframes 2–8 s apart.

## 2. Goals, non-goals, anti-goals

**Goals**
- Drop a clip, drag two handles, press save. The whole job takes under
  15 seconds for someone who has never seen the app.
- **Save in full quality**: a lossless trim. Nothing is re-encoded, so it is
  bit-identical to the source inside the cut. It takes seconds even for
  multi-GB 4K files.
- **Save smaller file**: re-encode to fit under Discord's free
  20 MiB limit, downscaled to 1080p and 60 fps (decided by owner). This file
  also works for WhatsApp.
- Accept any size and resolution, and the common containers and codecs that
  game recorders produce.
- A standalone download from GitHub. No Claude or other account, no
  internet connection, no telemetry.

**Non-goals (v1)**: crop, rotate, speed, text, filters, joining clips,
cutting several pieces out of one clip, GIF export, batch processing,
macOS/Linux, auto-update, a settings page.

**Anti-goals.** Any of these makes it a failure, even if it works:
- Feels heavy. A cold start over ~1.5 s, or a download over ~80 MB.
- Re-encodes anything in full-quality mode.
- Confusing. A button whose job isn't obvious, a hidden menu needed for the
  main flow, or editor jargon such as "GOP", "remux" or "bitrate" in the UI.
- Looks AI-generated or gamer-flashy. No emoji, no neon, no gradients as
  decoration.

## 3. Screens and behaviour

Three states in one window. They match the mockup.

### 3.1 Empty
- The whole window is a drop zone with the text "Drop a video here", a
  "Choose a file" button, and the line "MP4, MKV or MOV, any size. Your video
  never leaves this PC."
- Opening a file from Explorer ("Open with → Trimmy", or dragging onto the
  exe) goes straight to the Trim state.
- Unsupported or broken file: stay on this screen and say in plain words
  what's wrong, e.g. "This file has no video in it" or "Trimmy can't read
  this file. It may be damaged."

### 3.2 Trim
- The title bar shows the file name.
- A **preview** player. Space plays or pauses **only the selected part**.
  Clicking the video does the same.
- The **trim bar** shows a strip of thumbnails across the whole clip. There
  are two accent-coloured handles. Outside the selection is darkened, and a
  white line marks the playhead. Clicking the bar moves the playhead.
  Dragging a handle scrubs the preview to that point. The thumbnail strip
  is inset by one handle width at each end, so with nothing trimmed the
  handles sit inside the bar, level with the preview's edges (changed after
  build verification, 2026-12-04).
- Below the bar: "Start 0:12.25", "Keeping 29.4 s of 1:30", "End 0:41.65".
- **Keyboard** (for people who look for it; no UI needed): Left/Right moves
  the last-touched handle by one frame, Shift+Left/Right by one second.
  Tab and Shift+Tab cycle through the screen's controls and wrap round at
  either end, never leaving focus on nothing. A handle grabbed with the mouse
  shows no focus ring until a key is pressed on it (changed after build
  verification, 2026-12-04).
- **Sound toggle**. Off means the saved file has no audio, in both save modes.
  A clip with no audio track opens with the toggle off and disabled; its
  tooltip and screen-reader description say "This video has no sound."
  (changed after build verification, 2026-12-04).
- **Two save buttons**, side by side. Each shows its result before you press it:
  - **Save in full quality** (accent button): "About 385 MB, identical to
    the original. Takes about 2 seconds." The size is calculated from the
    selection.
  - **Save smaller file**: "Under 20 MB at 1080p, 60 fps. Easy to send in
    any chat. Takes about N seconds." The resolution and fps shown are what
    will actually be used (see 4.2). The label deliberately doesn't name
    Discord (owner's call). The 20 MB target comes from Discord's free limit
    and also suits WhatsApp.
- While saving, the pressed button becomes a progress bar with a Cancel
  link. The rest of the screen is disabled.
  Until the save reports its first progress, the card's title reads
  "Starting…" and the empty bar pulses gently (no pulse when Windows
  animation effects are off),
  so a slow start never looks frozen at 0%. On NVENC the slow start was the
  graphics driver compiling the GPU scaler the first time an ffmpeg build
  uses it (about 7 s on the RTX 5080); Trimmy now runs one frame through
  that scaler in the background at every launch, so the first save starts
  in about 0.6 s. (changed after build verification, 2026-12-04)
  The progress card takes exactly the button's place and size, so nothing
  on the screen moves when a save starts or ends, and everything except the
  progress card is dimmed like a disabled button (changed after build
  verification, 2026-12-04).
- Closing the window while a save runs cancels the save and waits for it
  to delete its half-written file, then closes. It never waits more than
  5 s, so a save that will not stop never keeps the window open (changed
  after final review, 2026-12-05).
- The two save buttons' titles line up at the top even when their lines
  wrap differently, and their lines wrap so a single word is not left on a
  line of its own (changed after build verification, 2026-12-04).
- **Clean-cut-point note**: the full-quality start has to fall on a keyframe
  (see 4.1). If that moves the start more than 0.5 s earlier than the
  handle, the full-quality button's line says so, e.g. "Starts 2.1 s earlier
  than your handle so it stays full quality." Below 0.5 s, say nothing. That
  covers the owner's clips.
- **Close video** (added after first build, owner request 2026-12-04): a
  small X at the top-right corner of the preview, labelled "Close video"
  (tooltip and screen-reader name). It pauses playback, stops any preview
  or thumbnail work still running for that clip, deletes that clip's
  temporary preview files, and goes back to Empty with "Choose a file"
  focused. It is disabled while a save runs (that screen has Cancel). It is
  a normal button reached with Tab; Esc does not close the clip. The
  "Preparing preview…" screen's Cancel link and Saved's Trim another do the
  same clean-up.
- **Drop to replace** (added after first build, owner request 2026-12-04):
  dropping a video on the Trim or Saved screen, or while a file is still
  opening, opens the new file in place of the current one, with the same
  clean-up as Close video. Drops are ignored while a save runs.

### 3.3 Saved
- A check mark, "Saved", the file name and its size.
- Buttons: **Copy file** (accent), **Show in folder**, **Trim another**.
  - Copy file puts the file itself on the clipboard (CF_HDROP), so Ctrl+V
    in a Discord or WhatsApp desktop chat attaches it.
  - Trim another goes back to Empty.
  - Closing this screen with Esc returns to the Trim state with the same
    selection, in case the user wants the other version too.
- Hint: "To send full quality on WhatsApp, attach it as a Document.
  Otherwise WhatsApp shrinks it."

### 3.4 Files
- Saved next to the original: `<name> (trimmed).mp4` for full quality,
  `<name> (small).mp4` for small. If the name is taken, add ` 2`, ` 3`, and
  so on. Never overwrite.
- If the folder isn't writable, show a normal Save As dialog. It offers MP4
  only, and a name typed without `.mp4` gets `.mp4` added (if that name is
  taken, the dialog opens again on it so Windows asks before replacing it).
  Picking the video being trimmed is refused with "That's the video you're
  trimming. Save it under another name." A cancelled or failed save deletes
  its output only if the save created it, never a file the user chose to
  replace. (changed after final review, 2026-12-05)
- Output is always MP4 with faststart, so it plays inline on Discord and
  WhatsApp.

### 3.5 Look
- Windows 11 native. It follows system light/dark mode and **the user's
  Windows accent colour**, uses Segoe UI Variable, a Mica window
  background, and native-style window buttons.
- The window stays hidden until its first screen is drawn with the accent
  colour and Mica, so no white or empty frame shows at start. If that
  takes longer than 1.5 s, the window is shown anyway (changed after build
  verification, 2026-12-04).
- No emoji. Icons are simple line glyphs (play, check).
- The mockup is the reference for layout, spacing and copy.

## 4. Export rules

### 4.1 Full quality (lossless)
- Video is stream-copied. The start goes to the keyframe at or before the
  start handle, and the end is the end handle.
- Audio: if it's AAC, copy it. If it's something MP4 doesn't handle well
  (PCM, FLAC, Opus, and so on), convert **only the audio** to AAC 192 kb/s.
  All audio tracks are kept. A mono track is converted at 128 kb/s instead,
  which sounds the same at two thirds of the size. (changed after build
  verification, 2026-12-04)
- MKV/MOV input becomes MP4 output (rewrapped, not re-encoded).
- A rotated video (a portrait phone clip, stored sideways with a rotation
  in its display matrix) keeps that rotation, so it still plays upright
  (changed after final review, 2026-12-05).
- HEVC video is tagged `hvc1` in the MP4, not the muxer's default `hev1`,
  so Apple players, iOS and WhatsApp play it. The packets are unchanged.
  (changed after build verification, 2026-12-04)
- The "About N MB" estimate is the selection's share of the source file,
  plus, for each audio track that is converted, the AAC bitrate minus the
  source track's own (64 kb/s per channel is assumed when the container
  doesn't say, as in MKV). (changed after build verification, 2026-12-04)
- Sound off: drop all audio.
- Reference command (the builder may refine it):
  `ffmpeg -ss <kf> -i in -t <dur> -map 0:v:0 -map 0:a? -c copy -avoid_negative_ts make_zero -movflags +faststart out.mp4`
- The audio may need a few ms of seek compensation near the cut point. The
  builder verifies this on real clips (see 7).

### 4.2 Smaller file
- **Target: the whole file at or under 19,000,000 bytes.** Discord's cap is
  20 MiB (20,971,520 bytes), so this leaves a safety margin.
- **Resolution**: the height is capped at 1080 and the aspect ratio kept.
  The owner's 3440×1440 becomes 2580×1080. Smaller sources are never
  upscaled.
  Sizes are the size the video is shown at: a portrait phone clip stored
  as 1920×1080 with a 90° rotation counts as 1080×1920 and becomes
  608×1080, upright. ffmpeg turns the frames upright before scaling, which
  the GPU decode path cannot do, so a rotated source is always decoded in
  software (changed after final review, 2026-12-05).
- **Frame rate**: capped at 60 (120 → 60).
- **Too long for 1080p60**: if the bits per pixel would fall below what
  looks acceptable (the builder picks the threshold, roughly 0.02–0.03),
  step down automatically: first to 30 fps, then to 720p. The button line
  shows the result, e.g. "Under 20 MB at 720p, 30 fps." If even 720p30 at
  a minimum usable bitrate can't fit, disable the button and say
  "Too long to fit in 20 MB. Keep it under M:SS." (computed).
- **Encoding**: H.264 High 8-bit yuv420p, AAC-LC stereo 128 kb/s, MP4 with
  faststart. Use the GPU encoder when present (NVENC, then AMF, then QSV),
  otherwise Windows' built-in Media Foundation H.264 encoder. Detect
  encoders at startup with a 1-frame test encode, and cache the result.
  If a small save then fails for a reason other than cancel, a full disk or
  a file in use (the cached encoder may be gone after a graphics card or
  driver change), the cache is dropped and encoders are detected again at
  once; if a different one works, the save is retried once with it,
  otherwise the usual error shows (changed after final review,
  2026-12-05).
- **Hitting the size**: compute the bitrate from the target, encode with
  VBR plus maxrate, check the result, and re-encode at
  `bitrate × target/actual × 0.97` if it's over. At most two retries, after
  which show an error rather than ship an oversize file.
- **Never bigger than it needs to be**: the video bitrate is also capped at
  the source's own video bitrate (the whole file's average when the
  container doesn't give the stream's, as in MKV), at 0.2 bits per pixel at
  the output size, and at 20 Mb/s. The resolution and frame-rate steps are
  still chosen from the 19 MB budget alone, so a low-bitrate 1080p60 clip
  stays 1080p60. Before this, a 6 s 640×360 clip at 0.44 Mb/s came out as a
  3.5 MB file, ten times the source. A selection that is already small and
  already H.264 + AAC is still re-encoded (now at the capped bitrate), not
  copied: copying would have to check profile, pixel format, audio channels
  and track count, would move the start to a keyframe, and would make the
  button's "at 1080p, 60 fps" line depend on the source. One path is simpler
  and predictable. (changed after build verification, 2026-12-04)
- Multiple audio tracks (e.g. game + mic) are **mixed into one**, because
  Discord and WhatsApp play only the first track.
- HDR/10-bit input is **tone-mapped to SDR**, not just converted to 8-bit,
  so colours don't wash out.
- Sound off: no audio, and the whole budget goes to video.

## 5. How it's built (approaches)

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **Tauri 2** (Rust shell + web UI in Windows' built-in WebView2) with bundled ffmpeg/ffprobe | ~50–70 MB download, fast start, low RAM. HEVC preview needs the $0.99 Windows extension, so a fallback is needed | **Chosen** (Claude's call, owner handed over the "how") |
| Electron + ffmpeg (LosslessCut's model) | Plays HEVC without the extension, but ~100–230 MB and slower to open | Rejected: works against "light and fast" |
| .NET WinUI 3 + ffmpeg | Same HEVC limit as WebView2, no benefit | Rejected |
| Claude "Install as app" artifact | Needs a Claude account, sign-in and internet. Can't run ffmpeg for outsiders, can't be a GitHub download | Rejected by owner |

Decided parts:
- **Preview**: WebView2's `<video>`, with the file served through Tauri's
  local asset protocol. If the codec check fails (HEVC without the
  extension, unusual MKV), ffmpeg makes a fast low-resolution H.264 preview
  copy in a temp folder, with "Preparing preview…" shown. Exports always
  use the original file. The copy is at most 540 lines high and never
  larger than the source (a 640×360 clip stays 640×360). (changed after
  build verification, 2026-12-04)
  If the original passes the codec check but then
  fails to play, the copy is made from the Trim screen, and the preview
  area says "Preparing preview…" until it is ready (changed after build
  verification, 2026-12-04).
- **Temp files** (changed after build verification, 2026-12-04): the
  preview copy and thumbnails live in `%TEMP%\Trimmy\<id>`, one folder per
  source file. Closing a clip deletes its files. A few seconds after
  start-up, Trimmy also deletes the folders a Trimmy closed or killed with
  a clip open left behind, but never one that another running Trimmy is
  using (each running Trimmy keeps a lock file open in its folders). On
  exit it deletes its own folders.
- **Engine**: `ffmpeg.exe` and `ffprobe.exe` shipped beside the app and run
  as separate processes (Tauri sidecar). Pin one FFmpeg 9.x build.
- **FFmpeg build**: an LGPL Windows build (BtbN), the shared variant: small
  `ffmpeg.exe` and `ffprobe.exe` plus the FFmpeg DLLs (avcodec, avformat and
  the rest) in the same folder. The static variant puts every library into
  each exe and pushes the installer past ~80 MB. It includes NVENC, AMF,
  QSV and Media Foundation encoders, and no libx264 is needed.
- **License**: MIT for Trimmy. Each release ships FFmpeg's licence, its
  build configuration, and the matching FFmpeg source archive. It also
  attaches `THIRD-PARTY-NOTICES.txt`, `third-party-lgpl-mpl-sources.tar`
  (the source of every LGPL or MPL library built into the FFmpeg DLLs and of
  the MPL-2.0 Rust crates, each at the commit that was built) and its
  manifest `THIRD-PARTY-SOURCES.txt` (changed after build verification,
  2026-12-04). The
  installer and the portable zip both put Trimmy's `LICENSE` beside
  `trimmy.exe` (changed after build verification, 2026-12-04).
- **Platform**: Windows 10 and 11, x64 only.
- **Builds**: a GitHub Actions Windows runner builds the installer and
  portable zip on every push, so no build tools are needed on the owner's
  PC. Local builds also work once Rust and the MSVC build tools are
  installed. The MSVC tools need one admin prompt, which the owner can't
  approve while away.
- **Dev and test loop** (Claude's call): Claude Code runs on the owner's PC.
  The export engine (ffprobe/ffmpeg command building, keyframe snapping,
  size targeting) is a separate module, tested locally against the owner's
  real clips with the FFmpeg already installed there. That needs no Tauri
  build. For the full app, CI builds it, `gh run download` fetches the
  artifact, and it is run and timed on the owner's PC. That PC has an
  RTX 5080 (NVENC) and an AMD iGPU (AMF), so both encoder paths get real
  tests. Media Foundation is tested by forcing that path. **QSV and Windows 10
  can't be verified on available hardware.** Release notes say so. Only
  "plays inline in Discord" needs the owner's own check.
- **Name** (owner's call): Trimmy. A known macOS text tool has the same
  name (steipete/Trimmy) but does something else. The repo description and
  README say "video trimmer for Windows" to tell them apart. "Clippy" was
  ruled out as a Microsoft trademark. Bundle identifier: `app.trimmy.windows`
  or similar, decided once and never changed.
- **Repo**: `MajdHydar/trimmy` (the GitHub account the owner's PC is
  signed in with). Public from the start is recommended (free unlimited Windows CI
  minutes). The owner confirms visibility when the repo is created.
- **Language** (Claude's call): English only for v1. All UI text lives in one
  strings file, so Arabic can be added later. Right-to-left layout is not
  built in v1.
- **Distribution v1**: GitHub Releases with an NSIS installer and a portable
  zip, unsigned. The README explains the SmartScreen "More info → Run
  anyway" step. The installer adds Trimmy to Explorer's "Open with" list for
  .mp4/.mkv/.mov without becoming the default player, and tells Explorer
  the list changed so it updates without a restart. On an upgrade (a folder
  that already holds `trimmy.exe` that isn't running) it first deletes the
  old FFmpeg DLLs by their exact names (`avcodec-*.dll` and the rest), and
  never deletes anything in a folder without `trimmy.exe` (changed after
  final review, 2026-12-05). Later: Microsoft Store
  (MSIX, free signing), Scoop, winget.

## 6. Success checks

Measured on the owner's PC with his NVIDIA App clips:
- Cold start to drop zone: under 1 s, target; 1.5 s is the hard limit.
- Open a 1.1 GB clip to playable preview: under 1 s.
- Full-quality save of a 30 s selection: under 3 s. The output's video
  packets are identical to the source's (compare packet hashes).
- Small save of a 30 s selection: under 20 s on the RTX 5080. The file is
  ≤ 19,000,000 bytes and plays inline in Discord desktop.
- A first-time user finishes drop → trim → save without help.
- Installer under ~80 MB.

## 7. Left to the builder

- UI framework choice inside the WebView (vanilla TS or a small framework).
  It must start fast.
- Exact keyframe-probe strategy (windowed ffprobe reads around the handle
  vs. a full index) and thumbnail-strip generation.
- The bits-per-pixel threshold and step-down rules in 4.2.
- Seek compensation for audio and B-frame edge cases in lossless cuts.
  Verify on real clips that playback in Discord and WhatsApp starts cleanly.
- How to do the size estimate shown on the small button before encoding.
- Icon and app logo. Simple, matching the mockup's mark.
- Error wording for edge cases (disk full, file in use, cancelled).

## 8. Still to verify by hand (doesn't block building)

- Whether WhatsApp Desktop for Windows re-compresses like the phone apps do.
- Whether Discord plays a keyframe-snapped cut cleanly, with no audio gap at
  the start.
