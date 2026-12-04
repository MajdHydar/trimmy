// Every piece of UI copy. Wording matches docs/mockups/screens.html and the design spec.
export const S = {
  appName: 'Trimmy',
  titleWithFile: 'Trimmy – {name}',
  videosFilter: 'Videos',
  mp4Filter: 'MP4 video',

  dropHere: 'Drop a video here',
  chooseFile: 'Choose a file',
  dropSub: 'MP4, MKV or MOV, any size. Your video never leaves this PC.',

  closeVideo: 'Close video',
  trimBar: 'Trim bar',
  start: 'Start',
  end: 'End',
  keeping: 'Keeping {len} of {total}',
  playSelection: 'Play selection',
  sound: 'Sound',
  noSound: 'This video has no sound.',

  saveFull: 'Save in full quality',
  // {time} is secondsMany or secondsOne, so the line reads "Takes about 2 seconds." / "Takes about 1 second."
  saveFullSub: 'About {size}, identical to the original. Takes about {time}.',
  startsEarlier: 'Starts {d} s earlier than your handle so it stays full quality.',
  saveSmall: 'Save smaller file',
  saveSmallSub: 'Under 20 MB at {res}p, {fps} fps. Easy to send in any chat. Takes about {time}.',
  secondsMany: '{n} seconds',
  secondsOne: '1 second',
  tooLong: 'Too long to fit in 20 MB. Keep it under {m:ss}.',
  noSmall: "This PC can't make smaller files.",
  // Shown on the progress card until the save reports its first progress (ffmpeg and the GPU are still starting).
  starting: 'Starting…',

  saved: 'Saved',
  savedFile: '{name}, {size}',
  copyFile: 'Copy file',
  copied: 'Copied',
  showInFolder: 'Show in folder',
  trimAnother: 'Trim another',
  whatsappHint: 'To send full quality on WhatsApp, attach it as a Document. Otherwise WhatsApp shrinks it.',

  noVideo: 'This file has no video in it.',
  unreadable: "Trimmy can't read this file. It may be damaged.",
  preparingPreview: 'Preparing preview…',
  cancel: 'Cancel',

  oversize: "Couldn't make the file small enough. Try a shorter part.",
  diskFull: 'Not enough space on this drive.',
  inUse: 'The file is open in another app. Close it and try again.',
  saveFailed: "Couldn't save the file.",
  // The Save dialog's choice was the video being trimmed.
  sameAsSource: "That's the video you're trimming. Save it under another name.",
} as const;

/** Replaces each `{key}` in `template` with `vars[key]`. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{([^}]+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
