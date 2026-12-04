import type { H264Encoder } from './encoders';
import type { MediaInfo } from './types';

export const SMALL = {
  targetBytes: 19_000_000,
  audioKbps: 128,
  muxOverhead: 0.02,
  bppStepDown: 0.025,
  bppFloor: 0.012,
  maxVideoKbps: 20_000,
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

// Realtime speed multipliers. nvenc and amf measured on the owner's PC (30 s of a 3440x1440 120 fps clip,
// including size-fit retries). qsv and mf are NOT measured: they get a conservative 1.0 (realtime), never
// faster than the measured nvenc, so the "takes about" estimate errs long.
const MULT: Record<H264Encoder, number> = {
  h264_nvenc: 1.5,
  h264_amf: 0.5,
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

export function planSmall(
  info: MediaInfo,
  durationS: number,
  sound: boolean,
): { ok: true; plan: SmallPlan } | { ok: false; maxDurationS: number } {
  // A probe without usable dimensions or frame rate cannot be planned for (it would divide by zero or NaN).
  const { width, height, fps } = info.video;
  if (![width, height, fps].every((n) => Number.isFinite(n) && n > 0)) return { ok: false, maxDurationS: 0 };

  const ladder = steps(info);
  const kbps = videoKbpsFor(durationS, sound);
  const audioKbps = sound ? SMALL.audioKbps : null;
  const make = (s: { w: number; h: number; fps: number }): SmallPlan => ({
    width: s.w, height: s.h, fps: s.fps, videoKbps: kbps, audioKbps,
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
