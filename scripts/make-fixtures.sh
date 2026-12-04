#!/usr/bin/env bash
# Builds the small test clips in tests/fixtures. Needs a full ffmpeg (libx264, libx265, libopus).
# Set TRIMMY_FFMPEG_DIR to the folder holding ffmpeg and ffprobe, or have them on PATH.
# Commands and their options live in arrays so a TRIMMY_FFMPEG_DIR with spaces is passed through intact.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/tests/fixtures"
if [ -n "${TRIMMY_FFMPEG_DIR:-}" ]; then
  FFMPEG="$TRIMMY_FFMPEG_DIR/ffmpeg"
  FFPROBE="$TRIMMY_FFMPEG_DIR/ffprobe"
else
  FFMPEG=ffmpeg
  FFPROBE=ffprobe
fi
mkdir -p "$OUT"
cd "$OUT"

F=("$FFMPEG" -hide_banner -loglevel error -y)
V60=(-f lavfi -i testsrc2=size=640x360:rate=60:duration=6)
A440=(-f lavfi -i sine=frequency=440:duration=6)
A880=(-f lavfi -i sine=frequency=880:duration=6)
VENC=(-c:v libx264 -crf 35 -g 30 -pix_fmt yuv420p)

"${F[@]}" "${V60[@]}" "${A440[@]}" "${VENC[@]}" -c:a aac -shortest h264_aac.mp4
"${F[@]}" "${V60[@]}" "${A440[@]}" "${A880[@]}" -map 0:v -map 1:a -map 2:a "${VENC[@]}" -c:a aac -shortest h264_2audio.mp4
"${F[@]}" "${V60[@]}" "${VENC[@]}" -an h264_noaudio.mp4

HDRV=(-f lavfi -i testsrc2=size=640x360:rate=30:duration=3)
HDRA=(-f lavfi -i sine=frequency=440:duration=3)
HEVC=(-c:v libx265 -crf 35 -pix_fmt yuv420p10le -g 60 -x265-params log-level=error)
"${F[@]}" "${HDRV[@]}" "${HDRA[@]}" -vf "setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc" \
  "${HEVC[@]}" -c:a libopus -shortest hevc10_hdr_opus.mkv
"${F[@]}" "${HDRV[@]}" "${HDRA[@]}" -vf "setparams=color_trc=smpte2084" \
  "${HEVC[@]}" -c:a libopus -shortest hdr_untagged_primaries.mkv

"${F[@]}" "${HDRV[@]}" "${HDRA[@]}" "${VENC[@]}" -c:a pcm_s16le -shortest h264_pcm.mov

got="$("$FFPROBE" -v error -select_streams v:0 -show_entries stream=color_transfer,color_primaries -of default=nw=1 hevc10_hdr_opus.mkv)"
echo "$got" | grep -q 'color_transfer=smpte2084' || { echo "fixture check failed: $got" >&2; exit 1; }
echo "$got" | grep -q 'color_primaries=bt2020' || { echo "fixture check failed: $got" >&2; exit 1; }
echo "fixtures ok"
