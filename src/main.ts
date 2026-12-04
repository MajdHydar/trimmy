// Temporary preview spike (replaced in Task 8): plays the launch file in a native <video>
// to prove WebView2 streams large clips smoothly through the asset protocol.
import { fileUrl, launchFile } from './platform/native';

async function start(): Promise<void> {
  const path = await launchFile();
  if (!path) return;
  const video = document.createElement('video');
  video.controls = true;
  video.autoplay = true;
  video.style.cssText = 'width:100%;height:100vh;display:block;background:#000';
  video.src = fileUrl(path);
  document.body.style.margin = '0';
  document.getElementById('app')?.replaceChildren(video);
}

void start();
