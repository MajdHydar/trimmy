# Trimmy brand

The mark is a video frame with the middle filled in: the part you keep. The two short lines inside it are the grips on the app's trim handles.

## Files

| File | Use |
| --- | --- |
| `trimmy-mark.svg` | The mark, in the dark-theme accent. 64 × 64 grid. |
| `trimmy-mark-mono.svg` | The mark in one colour (`currentColor`), for single-colour print, stamps and icons that take their colour from the page. |
| `trimmy-lockup-dark.svg` | Mark and name, for dark backgrounds. |
| `trimmy-lockup-light.svg` | Mark and name, for light backgrounds. |
| `banner-dark.png`, `banner-light.png` | README banner, 1600 × 480. SVG sources next to them. |
| `social-preview.png` | GitHub social preview, 1280 × 640. Upload it in **Settings → General → Social preview**. SVG source next to it. |
| `trimmy-icon-1024.png` | Master for the app icon. |
| `icon-sizes/` | Pixel-fitted 16, 24, 32 and 48 px icons. |

All text in the SVGs is converted to outlines, so the files look the same on every computer. The name is set in Source Sans 3 Semibold and the tagline in Source Sans 3 Regular. Both are under the SIL Open Font License 1.1.

To show the banner that matches the reader's GitHub theme:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.png">
  <img alt="Trimmy. Trim a video in seconds. Save it in full quality, or small enough for Discord." src="docs/brand/banner-light.png">
</picture>
```

## Colours

These are the app's own colours, which follow Windows 11.

| | On dark | On light |
| --- | --- | --- |
| Accent (mark, handles) | `#60CDFF` | `#005FB8` |
| On accent (handle grips) | `#000000` | `#FFFFFF` |
| Text | `#FFFFFF` | `#1A1A1A` |
| Secondary text | `#C8C8C8` | `#4D4D4D` |
| Surface | `#202020` | `#FBFBFB` |
| Layer | `#2C2C2C` | `#F3F3F3` |

`#60CDFF` is the Windows default accent in dark mode, and `#005FB8` is its light-mode version. The app icon is always `#60CDFF`.

## Clear space and size

- Leave at least the width of the mark's middle band (3/8 of the mark's width) free on every side of the mark and the lockup.
- Don't show the lockup smaller than 24 px tall, or the mark smaller than 16 px wide.
- At 32 px and smaller, use the files in `icon-sizes/`. They leave out the grips and sit on whole pixels so they stay sharp.

## Do and don't

- Do use the dark lockup on dark backgrounds and the light lockup on light ones.
- Do use the mono mark when only one colour is available.
- Don't recolour the mark outside the accents above, add gradients, shadows or outlines, or stretch it.
- Don't retype the name in another font. Use the lockup files.
- Don't put the mark on a busy photo. Put it on a plain surface.

## App icon

`src-tauri/icons` is made from `trimmy-icon-1024.png` with `npx tauri icon`. After running it, put the 16, 24, 32 and 48 px images from `icon-sizes/` into `icon.ico` in place of the generated ones, and use the 32 px one for `32x32.png`, so the small sizes stay sharp. The `app-icon.png` at the root of the repository is the older version of the icon. `npx tauri icon` uses that file when you don't give it one, so pass `docs/brand/trimmy-icon-1024.png` instead.
