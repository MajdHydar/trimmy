import type { MediaInfo } from './types';

/** HDR to SDR tone-map chain. Untagged primaries/matrix are assumed bt2020, the only thing HDR PQ/HLG ships in. */
export function toneMapFilter(info: MediaInfo): string {
  if (!info.video.isHdr) return '';
  const tin = info.video.transfer === 'arib-std-b67' ? 'arib-std-b67' : 'smpte2084';
  // zscale cannot build a path from frames whose primaries or matrix are unset, so pin them on the frames first.
  const pin = info.video.primaries && info.video.matrix ? '' : 'setparams=color_primaries=bt2020:colorspace=bt2020nc,';
  return `${pin}zscale=tin=${tin}:pin=bt2020:min=bt2020nc:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,`
    + 'tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';
}
