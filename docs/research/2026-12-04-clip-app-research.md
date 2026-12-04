# Clip trimmer — research notes

Date: 4 Dec 2026. Five research tracks, each checked by a separate fact-checker,
plus a probe of the clips on this PC. Figures that rest only on third-party blogs
are marked *(unconfirmed)*.

## 1. What your clips look like

I ran ffprobe on three NVIDIA App recordings from `Videos\NVIDIA` (Apex, Deadlock, Valorant):

| Property | Value |
| --- | --- |
| Codec | H.264 High, 8-bit yuv420p, SDR (bt709) |
| Resolution | 3440×1440 (ultrawide) |
| Frame rate | ~120 fps, slightly variable |
| Bitrate | ~104–106 Mbps (≈ 13 MB per second) |
| Keyframes | every ~0.25 s |
| Audio | one AAC stereo track |
| Typical file | 70–90 s, ~1.0–1.2 GB |

What this means:

- **Lossless cutting suits these files well.** A lossless cut has to start on a keyframe.
  Yours come every quarter second, so a cut lands at most 0.25 s early. Most
  recorders use 2–8 s gaps, which is why other trimmers feel imprecise.
- **H.264 previews everywhere.** HEVC is the codec that has preview trouble in
  some app frameworks, and these clips don't use it. This PC also has the HEVC
  and AV1 extensions installed. Other people's clips may be HEVC, so the app
  still needs a fallback for them.
- **Trimming alone won't make a clip small enough to send.** At 13 MB per second:

| Cut length | Size after a lossless trim |
| --- | --- |
| 10 s | ~130 MB |
| 30 s | ~390 MB |
| 60 s | ~790 MB |

## 2. Where clips get sent (as of Dec 2026)

| Destination | Limit | Lossless 30 s clip fits? |
| --- | --- | --- |
| Discord, free | **20 MiB** (raised from 10 MB on 14 Aug 2026; Discord dev docs) | No. Only ~1.5 s fits |
| Discord, Nitro Basic / boosted server | 50 MB / 50–100 MB | No |
| Discord, Nitro | 500 MB (some Discord pages say 1 GB) | Yes, up to ~38 s |
| WhatsApp, sent as **video** | 64 MB (100 MB on fast connections). **WhatsApp re-compresses to 720p (HD) or 480p** | Never at full quality, whatever the app does |
| WhatsApp, sent as **document** | 2 GB, no re-compression | Yes, up to ~2.5 min |
| Telegram | 2 GB (4 GB Premium). Mobile apps compress unless sent as a file | Yes, as a file |

The format that plays inline nearly everywhere is MP4 with H.264, AAC audio
and "faststart" (index at the front of the file). MKV shows up on Discord as a
download link instead of a player.

**The tension:** "never lower quality" and "small enough for Discord free or
WhatsApp video" can't both hold for a 30 s ultrawide 120 fps clip. Squeezing
30 s into 19 MB leaves ~5 Mbps for the video. At 3440×1440 120 fps that looks
very blocky. At 1080p 60 fps it looks acceptable for Discord. So the app needs
two exports:

1. **Keep original quality:** lossless trim, seconds to export, nothing
   re-encoded. For Nitro, Telegram, and WhatsApp *as a document*.
2. **Fit to size:** re-encode on the GPU to a target size such as 20 MB.
   It has to give up bitrate, and usually frame rate or resolution, and the
   app should say so plainly.

## 3. How to build it

All options cut the same way: a bundled `ffmpeg.exe` doing a stream copy.
They differ in size and in which videos the preview can play.

| Option | Download size | Preview | Verdict |
| --- | --- | --- | --- |
| **Tauri 2** (Rust shell + web UI in Windows' built-in WebView2) + ffmpeg sidecar | ~45–70 MB with ffmpeg (app itself ~5–10 MB) | H.264 and AV1 play. HEVC needs the paid $0.99 Windows extension | **Recommended.** Light, fast start, plays your clips. For HEVC files it can't preview, ffmpeg makes a quick low-res preview copy (the export still uses the original). libmpv can come later if needed. |
| Electron + ffmpeg (how LosslessCut is built) | ~100–230 MB | Ships its own Chromium, so HEVC plays without the extension | Fallback if Tauri preview disappoints. 2–3× heavier, uses more RAM. |
| .NET WinUI 3 + ffmpeg | ~40–80 MB | Same HEVC-extension problem as WebView2 | No advantage over Tauri, and Windows-only C#. |
| Pure web page or **Claude "Install as app" artifact** | n/a | Browser codecs only | **Not for the shipped app.** Recipients need a Claude account and to be online and signed in. Running ffmpeg needs "full computer access", which people outside your org can't get. It can't be a normal .exe on GitHub. Fine for a quick UI mockup. |

Smaller points:
- **ffmpeg.wasm** (ffmpeg compiled for the browser) is ruled out: about a 2 GB
  memory ceiling, no GPU encoding, slow, and no release since Jan 2025.
- **Mediabunny** (a JS library) can now do in-browser copy-trims. It's worth
  knowing about, but ffmpeg is more mature for multi-GB files.
- **Your RTX 5080 has NVENC** (NVIDIA's hardware video encoder) for H.264,
  HEVC and AV1, so fit-to-size exports take seconds.

## 4. The cutting engine (ffmpeg commands)

Lossless trim (default):
```
ffmpeg -ss <start_kf> -i in.mp4 -t <dur> -map 0:v:0 -map 0:a? -c copy -avoid_negative_ts make_zero -movflags +faststart out.mp4
```
- Use ffprobe to find keyframes near the cut and snap the IN marker to them in
  the UI, so the preview matches the export.
- Remove audio: `-an`. Keep one audio track: `-map 0:a:N`. Merge game and mic
  tracks: `amix` (only the audio gets re-encoded). OBS and NVIDIA can record
  separate tracks, and Discord and WhatsApp play only the first.
- MKV → MP4 is a remux (rewrap without re-encoding). PCM, FLAC or Opus audio
  needs only the audio converted to AAC.

Fit to size:
- `video_kbps = (target_bytes × 8 / duration) / 1000 − audio_kbps − ~2%`
- Use `h264_nvenc -preset p7 -rc vbr -multipass fullres -b:v … -maxrate …`,
  then **check the output size and retry lower if it's over**. Hardware
  encoders can overshoot. Fall back to libx264 two-pass if there's no GPU
  encoder.
- If bits per pixel get too low, suggest halving the frame rate (120 → 60)
  before dropping resolution, and tell the user.
- HDR/10-bit sources need tone-mapping (not just a pixel-format change) to
  become SDR H.264, or colors wash out. Your clips are SDR, but others' may not be.

"Smart cut" (re-encode only the part before the first keyframe) gives
frame-exact starts but is unreliable even in LosslessCut. With 0.25 s
keyframes you don't need it. Leave it out of v1.

Bundle FFmpeg 9.x (9.1 is current) and pin the version. FFmpeg 9 removed old
NVENC options, so detect encoders at startup with `ffmpeg -encoders` plus a
1-frame test encode.

## 5. What already exists

- **LosslessCut** (GPL, Electron) already does lossless trimming well and is the
  benchmark. Its weaknesses: a power-user UI, ~100–230 MB, black previews for
  some HEVC/10-bit files, and **no fit-to-Discord/WhatsApp export**.
- **Windows 11 Photos** still trims (Ctrl+E), but it re-encodes and users report
  quality loss. Clipchamp's free tier caps exports at 1080p.
- **Shutter Encoder, Avidemux, Shotcut, Bandicut:** dated, full editors, or paid.
- **Small GitHub clones exist** (noEncodeEdit, Slice, TinyCut, fitclip), mostly
  0–3 stars. fitclip's download links looked like a malware lure. Don't run
  binaries from low-star repos.

The gap is not a new idea. It's polish: opens instantly from right-click →
"Open with", two handles, a mute toggle, and two honest buttons ("Original
quality" / "Fit for Discord·WhatsApp").

## 6. License, names, distribution

- **License:** an MIT-licensed app that runs a separately shipped `ffmpeg.exe`
  is the common pattern (calling an exe counts as aggregation; not legal advice).
  BtbN's **LGPL** Windows build includes NVENC/AMF/QSV and keeps obligations
  small. Each GitHub Release ships the FFmpeg licence, the build flags, and the
  matching source archive (BtbN doesn't host one). A GPL build with libx264
  (better CPU encoding) suggests a GPL-3.0 license for the app too.
- **Names:** *Trimpad*, *Clipnip*, *Slimclip* showed no conflicts on GitHub or app
  stores. No formal trademark search was done. Avoid Trimly, Trimster, Clipt,
  Slice, Fitclip. *Cutlet* clashes with a popular Python package.
- **Distribution, in order:** (1) GitHub Releases, portable zip + installer,
  unsigned. The README explains the SmartScreen warning. (2) Scoop bucket.
  (3) **Microsoft Store** (MSIX). Free, the Store signs it, no SmartScreen
  warning, and it already accepts LosslessCut, which bundles FFmpeg. (4) Later:
  SignPath free open-source signing, then winget. Azure Trusted Signing is
  closed to individuals outside the US/Canada.

## 7. Still to check by hand

- Whether WhatsApp Desktop on Windows re-compresses the same way the phone apps do.
- Whether a clip already at 720p H.264 under 64 MB skips WhatsApp's re-encode.
- Whether Discord plays a keyframe-snapped lossless cut cleanly, with no audio
  gap at the start.
- Real NVENC speed and size accuracy on a 3440×1440 120 fps clip (quick benchmark).
