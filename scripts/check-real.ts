// Manual check against a real clip. Usage: npx tsx scripts/check-real.ts lossless
// Reads the newest clip under the owner's NVIDIA folder, works only on a copy inside tests/.tmp.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { nodeRunner } from '../tests/helpers/nodeRunner';
import { probe } from '../src/engine/probe';
import { estimateLosslessBytes, estimateLosslessSeconds } from '../src/engine/lossless';
import { runLossless } from '../src/engine/save';
import { outputPath } from '../src/engine/naming';

const ROOT = 'C:/Users/thegl/Videos/NVIDIA/Apex Legends';
const TMP = path.resolve('tests', '.tmp', 'real');

function newestClip(): string {
  const files = readdirSync(ROOT).filter((f) => f.toLowerCase().endsWith('.mp4'))
    .map((f) => path.join(ROOT, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!files.length) throw new Error(`no clips in ${ROOT}`);
  return files[0];
}

async function lossless() {
  mkdirSync(TMP, { recursive: true });
  const src = newestClip();
  const copy = path.join(TMP, 'clip.mp4');
  if (!existsSync(copy) || statSync(copy).size !== statSync(src).size) copyFileSync(src, copy);
  const info = await probe(nodeRunner, copy);
  const startS = 10, endS = Math.min(40, info.durationS);
  const outPath = await outputPath(copy, 'trimmed', async (p) => existsSync(p));
  if (path.dirname(outPath) !== TMP) throw new Error('refusing to write outside tests/.tmp');
  const t0 = performance.now();
  const r = await runLossless(nodeRunner, { info, startS, endS, sound: true, outPath, deleteFile: (p) => unlink(p) });
  const wall = (performance.now() - t0) / 1000;
  const size = statSync(outPath).size;
  const est = estimateLosslessBytes(info, startS, endS);
  console.log(JSON.stringify({
    source: path.basename(src), sourceBytes: info.sizeBytes, durationS: info.durationS,
    wallS: +wall.toFixed(2), outBytes: size, outMB: +(size / 1e6).toFixed(1),
    estBytes: est, estSeconds: estimateLosslessSeconds(est),
    snappedStartS: r.startKfS, beforeTenS: +(startS - r.startKfS).toFixed(3), outPath,
  }, null, 2));
}

const cmd = process.argv[2];
if (cmd === 'lossless') await lossless();
else { console.error('usage: tsx scripts/check-real.ts lossless'); process.exit(2); }
