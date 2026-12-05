# Third-party software

Trimmy's own code is released under the MIT License (see [`LICENSE`](../LICENSE)).

Trimmy ships two programs it did not write, `ffmpeg.exe` and `ffprobe.exe` from FFmpeg, together with the FFmpeg libraries they load: `avcodec`, `avdevice`, `avfilter`, `avformat`, `avutil`, `swresample` and `swscale`, as DLLs in the same folder. They are unmodified, and Trimmy runs the two programs as separate processes; Trimmy itself does not link to FFmpeg. Because the libraries are separate DLLs, they can be replaced with a compatible build. Each Trimmy release attaches the files below so the exact FFmpeg build can be traced back to its source.

## FFmpeg

| | |
| --- | --- |
| Licence | LGPL-3.0-or-later. The build is configured with `--enable-version3` and without `--enable-gpl` or `--enable-nonfree`. The licence text ships as `FFMPEG-LICENSE.txt`. |
| Version | `n9.1-7-gb19b76de55` (FFmpeg 9.1 release branch) |
| Commit | [`b19b76de5528db185d0887a931957afbb16d3194`](https://github.com/FFmpeg/FFmpeg/tree/b19b76de5528db185d0887a931957afbb16d3194) |
| Source archive | `ffmpeg-source-b19b76de5528db185d0887a931957afbb16d3194.tar.gz`, in `licences-and-sources.zip` attached to each release, downloaded from `https://github.com/FFmpeg/FFmpeg/archive/b19b76de5528db185d0887a931957afbb16d3194.tar.gz` |
| Build | `ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip` (SHA-256 `6a8af335105d39a89a4314b03d913e5e2d37a54301ba3c88e9d4a02b04fdced7`) |
| Built by | [FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds) (formerly `BtbN/FFmpeg-Builds`), release tag [`autobuild-2026-11-30-12-45`](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-30-12-45), variant `win64-lgpl-shared` with the `9.1` add-in. The `lgpl-shared` variant is the `lgpl` variant configured with `--enable-shared --disable-static`. |
| Build scripts | [`FFmpeg-Builds/FFmpeg-Builds` at `autobuild-2026-11-30-12-45`](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/autobuild-2026-11-30-12-45) |
| Build configuration | `FFMPEG-BUILDCONF.txt`, the output of `ffmpeg -buildconf` for the shipped binary |

`FFMPEG-LICENSE.txt`, `FFMPEG-BUILDCONF.txt` and `FFMPEG-SOURCE.txt` are in the `LICENSES` folder of the installed app and the portable zip, and are in `licences-and-sources.zip` attached to each release.

## Copyright notices

Many of the libraries below are under BSD, MIT, ISC, zlib or similar licences, which require copies of the binaries to carry the library's copyright notice and licence text. `THIRD-PARTY-NOTICES.txt` holds those notices and licence texts for FFmpeg (including the notices of FFmpeg's own source files that are under MIT, ISC, BSD, zlib or Boost licences rather than the LGPL, such as `libavutil/avsscanf.c`, `libavutil/uuid.c` and `libavfilter/ebur128.c`), every library built into the FFmpeg DLLs (including code those libraries bundle from other projects), the Rust crates built into `trimmy.exe` and into the FFmpeg DLLs (through rav1e and librsvg), the Microsoft WebView2 loader linked into `trimmy.exe`, and the JavaScript packages in Trimmy's user interface. It and a copy of this file are in the `LICENSES` folder of the installed app and the portable zip.

This software is based in part on the work of the Independent JPEG Group. FFmpeg builds three DCT files taken from IJG's libjpeg (`libavcodec/jfdctfst.c`, `jfdctint_template.c` and `jrevdct.c`) into the avcodec DLL, and their licence asks for that statement when only executables are distributed. Their full notice is in `THIRD-PARTY-NOTICES.txt`.

## Libraries built into FFmpeg

The `win64-lgpl-shared` build links the libraries below statically into the FFmpeg DLLs that ship beside `ffmpeg.exe` and `ffprobe.exe`. This list was read from the FFmpeg-Builds scripts at tag `autobuild-2026-11-30-12-45`: it contains every library stage that the final stage depends on, directly or through another library, for target `win64`, variant `lgpl` (`lgpl-shared` builds the same stages) and FFmpeg 9.1. It was checked against the `configure` line of the shipped build: every `--enable-` option that names a library has a row below, and `--enable-cuda-llvm` and `--enable-schannel` use the compiler and Windows itself, not a third-party library. `FFMPEG-BUILDCONF.txt` is the binary's own record of that configure line.

Each script link names the upstream repository and the exact commit or tag that the build fetched (`SCRIPT_REPO` and `SCRIPT_COMMIT` at the top of the script), so the source of every library can be fetched from there. Code that some libraries bundle from other projects (for example x86inc and libyuv in libaom and libvpx, yuv2rgb and HIDAPI in SDL2, cJSON and LZ4 in librist, wepoll in libzmq, PFFFT in libsoxr, glslang and SPIRV-Tools in shaderc) is listed with its notice under that library in `THIRD-PARTY-NOTICES.txt`. So are the per-file notices in FreeType, Fontconfig, pixman, cairo and libssh whose holders or wording differ from the library's main licence file.

`licences-and-sources.zip`, attached to each release, also holds `third-party-lgpl-mpl-sources.tar`, which holds the source code of every library below that is under the LGPL or the MPL (with what the build fetched alongside it, such as gnulib, submodules and the Public Suffix List), of mingw-w64, of the MPL-2.0 Rust crates in the FFmpeg DLLs and in `trimmy.exe`, and of the FFmpeg-Builds scripts and patches, each at the commit the build used. `THIRD-PARTY-SOURCES.txt`, attached beside it, lists the repository, commit and SHA-256 of each one. `scripts/fetch-lgpl-sources.ps1` builds both from the list in `scripts/lgpl-sources.json`.

### Enabled in FFmpeg

| Library | Build script | Licence | Notes |
| --- | --- | --- | --- |
| AMF headers (AMD) | [50-amf.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-amf.sh) | MIT | Headers only. The AMD driver supplies the encoder at run time. |
| aribb24 | [50-libaribb24.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libaribb24.sh) | LGPL-3.0-or-later | |
| Chromaprint | [50-chromaprint.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-chromaprint.sh) | MIT, with parts under LGPL-2.1 (LGPL-2.1 as a whole) | Built with its bundled KISS FFT (BSD-3-Clause). |
| dav1d | [50-dav1d.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-dav1d.sh) | BSD-2-Clause | |
| FreeType | [25-freetype.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-fonts/25-freetype.sh), [50-freetype.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-fonts/50-freetype.sh) | FreeType License (FTL) or GPL-2.0, at the distributor's choice; used under the FTL | Built twice from the same commit, first without and then with HarfBuzz. Includes the BDF and PCF drivers (MIT) and code taken from HarfBuzz (Old MIT). |
| Fontconfig | [35-fontconfig.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-fonts/35-fontconfig.sh) | MIT-style (Fontconfig licence) | |
| FriBidi | [25-fribidi.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-fribidi.sh) | LGPL-2.1-or-later | |
| Game Music Emu | [50-gme.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-gme.sh) | LGPL-2.1-or-later | |
| GMP | [25-gmp.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-gmp.sh) | LGPL-3.0-or-later or GPL-2.0-or-later | Used under the LGPL-3.0. |
| HarfBuzz | [45-harfbuzz.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-fonts/45-harfbuzz.sh) | MIT | |
| Kvazaar | [50-kvazaar.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-kvazaar.sh) | BSD-3-Clause | |
| LAME (libmp3lame) | [50-libmp3lame.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libmp3lame.sh) | LGPL-2.0-or-later | |
| LCEVCdec | [50-lcevcdec.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-lcevcdec.sh) | BSD-3-Clause-Clear, with additional terms from V-Nova | |
| libaom | [50-aom.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-aom.sh) | BSD-2-Clause, plus the AOMedia patent licence | |
| libaribcaption | [50-libaribcaption.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libaribcaption.sh) | MIT | |
| libass | [50-libass.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libass.sh) | ISC | |
| libbluray | [50-libbluray.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libbluray.sh) | LGPL-2.1-or-later | |
| libcurl | [50-libcurl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libcurl/50-libcurl.sh) | curl licence (MIT-style) | |
| libiconv | [20-libiconv.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/20-libiconv.sh) | LGPL-2.1-or-later | Includes parts of gnulib. |
| libjxl | [50-libjxl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libjxl/50-libjxl.sh) | BSD-3-Clause | Built with its bundled Highway (Apache-2.0 or BSD-3-Clause). |
| libopenmpt | [50-openmpt.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-openmpt.sh) | BSD-3-Clause | Built with its bundled minimp3 (CC0). |
| libplacebo | [50-libplacebo.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libplacebo.sh) | LGPL-2.1-or-later | Includes its bundled fast_float (MIT), glad (MIT) and json.h (public domain). |
| librist | [50-librist.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-librist/50-librist.sh) | BSD-2-Clause | Built with its bundled cJSON (MIT) and LZ4 (BSD-2-Clause). |
| librsvg | [99-librsvg.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-librsvg/99-librsvg.sh) | LGPL-2.1-or-later | Written in Rust; includes Rust crates under their own permissive licences (mostly MIT or Apache-2.0). |
| libssh | [50-libssh.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libssh.sh) | LGPL-2.1-or-later | Includes code from OpenBSD and OpenSSH under ISC, BSD-2-Clause and BSD-3-Clause licences. |
| libtheora | [50-libtheora.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libtheora.sh) | BSD-3-Clause | |
| libva | [50-libva.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-vaapi/50-libva.sh) | MIT | |
| libvorbis | [45-libvorbis.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-libvorbis.sh) | BSD-3-Clause | |
| libvpl (Intel oneVPL) | [50-onevpl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-onevpl.sh) | MIT | Loads the Intel Quick Sync runtime at run time. |
| libvpx | [50-libvpx.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libvpx.sh) | BSD-3-Clause | |
| libwebp | [50-libwebp.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libwebp.sh) | BSD-3-Clause | |
| libxml2 | [25-libxml2.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-libxml2.sh) | MIT | |
| libzmq (ZeroMQ) | [50-libzmq.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libzmq.sh) | MPL-2.0 | |
| Little CMS (lcms2) | [45-lcms2.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-lcms2.sh) | MIT | |
| lilv | [99-lilv.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-lilv/99-lilv.sh) | ISC | |
| NVIDIA codec headers (nv-codec-headers) | [50-ffnvcodec.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-ffnvcodec.sh) | MIT | Headers only. The NVIDIA driver supplies the encoder at run time. |
| OpenAL Soft | [50-openal.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-openal.sh) | LGPL-2.0-or-later | |
| OpenAPV | [50-openapv.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-openapv.sh) | BSD-3-Clause | |
| OpenCL headers and ICD loader | [45-opencl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-opencl.sh) | Apache-2.0 | |
| opencore-amr | [50-opencore-amr.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-opencore-amr.sh) | Apache-2.0 | |
| OpenH264 | [50-openh264.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-openh264.sh) | BSD-2-Clause | |
| OpenJPEG | [50-openjpeg.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-openjpeg.sh) | BSD-2-Clause | |
| Opus | [50-libopus.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libopus.sh) | BSD-3-Clause | |
| rav1e | [50-rav1e.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-rav1e.sh) | BSD-2-Clause, plus the AOMedia patent licence | Written in Rust; includes Rust crates under their own permissive licences (mostly MIT or Apache-2.0). |
| SDL2 | [50-sdl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-sdl.sh) | Zlib | Built with its bundled yuv2rgb (BSD-3-Clause) and HIDAPI (used under its BSD-style licence). |
| Snappy | [50-snappy.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-snappy.sh) | BSD-3-Clause | |
| SoX Resampler (libsoxr) | [50-soxr.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-soxr.sh) | LGPL-2.1-or-later | |
| SRT | [50-srt.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-srt.sh) | MPL-2.0 | |
| SVT-AV1 | [50-svtav1.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-svtav1.sh) | BSD-3-Clause-Clear, plus the AOMedia patent licence | |
| TwoLAME | [50-twolame.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-twolame.sh) | LGPL-2.1-or-later | |
| uavs3d | [50-uavs3d.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-uavs3d.sh) | BSD-3-Clause | |
| VapourSynth headers | [50-vapoursynth.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-vapoursynth.sh) | LGPL-2.1-or-later | Headers only. FFmpeg loads VapourSynth at run time if it is installed. |
| VMAF (libvmaf) | [45-vmaf.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-vmaf.sh) | BSD-2-Clause-Patent | |
| Vulkan headers and loader shim | [40-vulkan-headers.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/47-vulkan/40-vulkan-headers.sh), [45-vulkan-loader.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/47-vulkan/45-vulkan-loader.sh) | Apache-2.0 or MIT (Vulkan-Headers), MIT (Vulkan-Shim-Loader) | The system Vulkan loader is used at run time. |
| vvenc | [50-vvenc.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-vvenc.sh) | BSD-3-Clause-Clear | |
| XZ Utils (liblzma) | [25-xz.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-xz.sh) | 0BSD | |
| zimg | [50-zimg.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-zimg.sh) | WTFPL | |
| zlib | [20-zlib.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/20-zlib.sh) | Zlib | |

### Pulled in by the libraries above

| Library | Build script | Licence | Used by |
| --- | --- | --- | --- |
| Brotli | [45-brotli.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-brotli.sh) | MIT | libcurl, libjxl |
| cairo | [20-cairo.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-librsvg/20-cairo.sh) | LGPL-2.1 or MPL-1.1 | librsvg |
| GLib | [10-glib.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-librsvg/10-glib.sh) | LGPL-2.1-or-later | librsvg |
| libffi | [45-libffi.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-libffi.sh) | MIT | GLib |
| libogg | [25-libogg.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-libogg.sh) | BSD-3-Clause | libvorbis, libtheora, libopenmpt |
| libpng | [25-libpng.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-libpng.sh) | libpng licence (PNG Reference Library License v2) | aribb24, cairo |
| libpsl | [40-libpsl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libcurl/40-libpsl.sh) | MIT; the Public Suffix List data built into it is MPL-2.0 | libcurl |
| libsamplerate | [45-libsamplerate.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-libsamplerate.sh) | BSD-2-Clause | SDL2 |
| libudfread | [45-libudfread.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-libudfread.sh) | LGPL-2.1-or-later | libbluray |
| libunibreak | [45-libunibreak.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-libunibreak.sh) | Zlib | libass |
| LV2, serd, sord, sratom, zix | [96-lv2.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-lilv/96-lv2.sh) | ISC | lilv (scripts 96-lv2, 96-serd, 96-zix, 97-sord, 98-sratom in the same folder) |
| Mbed TLS | [40-mbedtls.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-librist/40-mbedtls.sh) | Apache-2.0 or GPL-2.0-or-later | librist; used under Apache-2.0 |
| nghttp2 | [40-nghttp2.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libcurl/40-nghttp2.sh) | MIT | libcurl |
| nghttp3 | [40-nghttp3.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libcurl/40-nghttp3.sh) | MIT | libcurl |
| ngtcp2 | [40-ngtcp2.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-libcurl/40-ngtcp2.sh) | MIT | libcurl |
| OpenSSL | [25-openssl.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/25-openssl.sh) | Apache-2.0 | libcurl, libssh, SRT, ngtcp2 |
| Pango | [30-pango.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/50-librsvg/30-pango.sh) | LGPL-2.0-or-later | librsvg |
| PCRE2 | [45-pcre2.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-pcre2.sh) | BSD-3-Clause, with the PCRE2 exception | GLib |
| pixman | [45-pixman.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-pixman.sh) | MIT | cairo |
| shaderc, glslang, SPIRV-Tools | [50-shaderc.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/47-vulkan/50-shaderc.sh) | Apache-2.0 (shaderc, SPIRV-Tools); BSD-3-Clause and other permissive licences (glslang) | libplacebo |
| SPIRV-Cross | [55-spirv-cross.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/47-vulkan/55-spirv-cross.sh) | Apache-2.0 | libplacebo |
| SPIRV-Headers | [60-spirv-headers.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/47-vulkan/60-spirv-headers.sh) | MIT-style (Khronos) | shaderc |
| xxHash | [45-xxhash.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-xxhash.sh) | BSD-2-Clause | libplacebo |
| Zstandard | [45-zstd.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/45-zstd.sh) | BSD-3-Clause or GPL-2.0, at the distributor's choice | libcurl |

### Toolchain runtime

The build uses a GCC cross-compiler for `x86_64-w64-mingw32` and links its runtime statically (`-static-libgcc -static-libstdc++`). The GCC runtime libraries (libgcc, libstdc++) are under the GPL-3.0 with the GCC Runtime Library Exception, which allows this.

| Library | Build script | Licence | Notes |
| --- | --- | --- | --- |
| mingw-w64 runtime and winpthreads | [10-mingw.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/10-mingw.sh) | Permissive: ZPL-2.1 and public domain (runtime), MIT-style (winpthreads); see the COPYING files in mingw-w64 | |
| mingw-std-threads | [10-mingw-std-threads.sh](https://github.com/FFmpeg-Builds/FFmpeg-Builds/blob/autobuild-2026-11-30-12-45/scripts.d/10-mingw-std-threads.sh) | BSD-2-Clause | |

### Not in this build

These FFmpeg-Builds stages are switched off for the `lgpl` variant, so none of their code is in the shipped binaries: x264, x265, Xvid, xavs2, davs2, AviSynth+, frei0r, Rubber Band (and FFTW, which only it uses), vid.stab and the DVD libraries (GPL), and fdk-aac and ZVBI (only in the `nonfree` variant). Whisper is switched off in every variant at this tag. PulseAudio, X11, libdrm and libpciaccess are built for Linux targets only.
