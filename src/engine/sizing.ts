import type { H264Encoder } from './encoders';
import type { MediaInfo } from './types';

export const SMALL = {
  targetBytes: 19_000_000,
  audioKbps: 128,
  muxOverhead: 0.02,
  bppStepDown: 0.025,
  bppFloor: 0.012,
  maxVideoKbps: 20_000,
  // Bits per pixel above which H.264 at these sizes gains nothing visible. Caps short selections of small sources,
  // which the 19 MB budget alone would give tens of Mb/s.
  bppCeiling: 0.2,
} as const;

export type SmallPlan = {
  width: number;
  height: number;
  fps: number;
  videoKbps: number;
  audioKbps: number | null;
};

const LADDER = [
  { h: 1080, fps: 60 },
  { h: 1080, fps: 30 },
  { h: 720, fps: 30 },
];

// Realtime speed multipliers, measured end to end through runSmall on the owner's PC (RTX 5080 + AMD iGPU,
// ffmpeg 8.1.1): 30 s selections of eight 3440x1440 H.264 clips (seven ~120 fps, one 60 fps) from eight games.
// nvenc decodes and scales on the GPU and took 4.9-5.5 s (5.5-6.1x realtime) with no size-fit retry; 5 errs a
// little long. amf is encoder-bound on the iGPU and took 16.9-17.2 s (1.75-1.78x). qsv and mf are NOT measured:
// they get a conservative 1.0 (realtime), never faster than the measured nvenc, so the "takes about" estimate
// errs long.
const MULT: Record<H264Encoder, number> = {
  h264_nvenc: 5,
  h264_amf: 1.75,
  h264_qsv: 1, // unmeasured
  h264_mf: 1, // unmeasured
};

// The first pass asks for a little less than the budget because these encoders overshoot their VBR target on
// detailed game footage, and every retry costs a whole extra encode. Measured on the same eight clips (30 s, sound
// on, 19,000,000-byte target): on the Apex clip nvenc at 1.0 wrote 19.99 MB and amf 21.19 MB, so both needed
// retries (amf two). At 0.95 nvenc landed all eight at 16.3-17.6 MB and at 0.85 amf landed all eight at
// 16.3-18.9 MB, each in one pass. The fit loop still catches anything that overshoots. qsv and mf are not
// measured and start at the full budget.
export const FIRST_PASS: Record<H264Encoder, number> = {
  h264_nvenc: 0.95,
  h264_amf: 0.85,
  h264_qsv: 1, // unmeasured
  h264_mf: 1, // unmeasured
};

function rawVideoKbps(durationS: number, sound: boolean, targetBytes: number): number {
  const totalKbps = (targetBytes * 8) / durationS / 1000 / (1 + SMALL.muxOverhead);
  return totalKbps - (sound ? SMALL.audioKbps : 0);
}

export function videoKbpsFor(
  durationS: number,
  sound: boolean,
  targetBytes: number = SMALL.targetBytes,
): number {
  const kbps = Math.floor(rawVideoKbps(durationS, sound, targetBytes));
  return Math.max(0, Math.min(SMALL.maxVideoKbps, kbps));
}

export function estimateSmallSeconds(durationS: number, enc: H264Encoder): number {
  return Math.ceil((durationS / MULT[enc] + 2) / 5) * 5;
}

function steps(info: MediaInfo): { w: number; h: number; fps: number }[] {
  const { width, height, fps } = info.video;
  const out: { w: number; h: number; fps: number }[] = [];
  for (const s of LADDER) {
    const h = Math.min(s.h, height);
    const f = Math.min(s.fps, fps);
    const w = Math.round((width * h) / height / 2) * 2;
    if (!out.some((o) => o.h === h && o.fps === f)) out.push({ w, h, fps: f });
  }
  return out;
}

const bppOf = (kbps: number, s: { w: number; h: number; fps: number }) =>
  (kbps * 1000) / (s.w * s.h * s.fps);

// The floor test rounds the exact bitrate up to a whole kb/s. The spec pins the
// owner clip's limit at 260 s, which only holds with this rounding.
const meetsFloor = (durationS: number, sound: boolean, s: { w: number; h: number; fps: number }) =>
  bppOf(Math.ceil(rawVideoKbps(durationS, sound, SMALL.targetBytes)), s) >= SMALL.bppFloor;

/**
 * The source's video bitrate in kb/s: the stream's own figure, else the whole file's average (Matroska leaves the
 * stream figure out; the average includes the audio, so it can only be higher). Null when neither is known.
 */
export function sourceVideoKbps(info: MediaInfo): number | null {
  const bps = info.video.bitrateBps
    ?? (info.sizeBytes > 0 && info.durationS > 0 ? (info.sizeBytes * 8) / info.durationS : null);
  return bps !== null && Number.isFinite(bps) && bps > 0 ? bps / 1000 : null;
}

/**
 * The most a small save's video may use at output step `s`: never more than the source itself has (re-encoding can
 * only lose detail, so more bits just make a bigger file, up to 10x the source on short low-bitrate clips), never more
 * than SMALL.bppCeiling at the output size, and never more than SMALL.maxVideoKbps.
 */
export function videoKbpsCap(info: MediaInfo, s: { w: number; h: number; fps: number }): number {
  const src = sourceVideoKbps(info);
  return Math.max(1, Math.floor(Math.min(
    SMALL.maxVideoKbps,
    src ?? Infinity,
    (SMALL.bppCeiling * s.w * s.h * s.fps) / 1000,
  )));
}

export function planSmall(
  info: MediaInfo,
  durationS: number,
  sound: boolean,
): { ok: true; plan: SmallPlan } | { ok: false; maxDurationS: number } {
  // A probe without usable dimensions or frame rate cannot be planned for (it would divide by zero or NaN).
  const { width, height, fps } = info.video;
  if (![width, height, fps].every((n) => Number.isFinite(n) && n > 0)) return { ok: false, maxDurationS: 0 };

  const ladder = steps(info);
  // The ladder is chosen on the budget alone: a low-bitrate 1080p60 source keeps 1080p60 even though its capped
  // bitrate is below the step-down threshold. The cap only lowers the bitrate of the step chosen.
  const kbps = videoKbpsFor(durationS, sound);
  const audioKbps = sound ? SMALL.audioKbps : null;
  const make = (s: { w: number; h: number; fps: number }): SmallPlan => ({
    width: s.w, height: s.h, fps: s.fps, videoKbps: Math.min(kbps, videoKbpsCap(info, s)), audioKbps,
  });

  const step = ladder.find((s) => bppOf(kbps, s) >= SMALL.bppStepDown);
  if (step) return { ok: true, plan: make(step) };

  const last = ladder[ladder.length - 1];
  if (meetsFloor(durationS, sound, last)) return { ok: true, plan: make(last) };

  // Largest whole second at which the last step still meets the floor. The floor test only gets harder as
  // the length grows, so the answer is below durationS (which just failed), and if 1 s already fails nothing
  // fits: return 0 rather than scan on (with sound off the old scan never ended).
  if (!meetsFloor(1, sound, last)) return { ok: false, maxDurationS: 0 };
  let maxDurationS = 1;
  while (maxDurationS + 1 < durationS && meetsFloor(maxDurationS + 1, sound, last)) maxDurationS++;
  return { ok: false, maxDurationS };
}
