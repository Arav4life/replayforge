# ReplayForge

ReplayForge is an independently designed, local-first Windows gameplay clipper. It continuously keeps a short rolling replay buffer, saves the previous 30 seconds when you press **F8**, and stores MP4 clips on your PC. It does not use cloud storage, accounts, subscriptions, or a hosted database.

## What this starter does

- Lets you select a running window and captures its reported native size rather than resizing to the primary monitor.
- Keeps a rolling local WebM buffer while that window is selected; F8 or the in-app button saves the previous 30 seconds.
- Captures Windows system audio when the selected capture source provides it; the app shows whether audio is present.
- Exports MP4 and tries available H.264 encoders in this order: NVIDIA NVENC, AMD AMF, Intel Quick Sync, then CPU-based x264.
- Saves clips under your Windows **Videos\\ReplayForge\\Clips** folder and provides local previews.
- Keeps the short replay buffer under the app's local user-data folder.
- Packages as a per-user Windows installer with Electron Builder.

Capture resolution follows the selected window's reported size; this app does not scale it to match the primary display or upscale lower-resolution footage. For example, a 1440p game window on a 1080p primary monitor can be captured at the window's native 1440p size. High-resolution capture and MP4 encoding are resource-intensive.

## Build the Windows installer

Build on a Windows x64 machine so `ffmpeg-static` installs the Windows FFmpeg binary:

```powershell
npm install
npm start
npm run dist:win
```

The installer is written to `dist/`. The packaged app includes FFmpeg; no separate cloud service or subscription is needed.

## Current limitations

- Window capture uses Electron's Windows desktop-capture source. Some fullscreen-exclusive games, protected content, and anti-cheat software may block capture; test with the specific game. HDR preservation and microphone selection are not handled yet.
- Capture size depends on the dimensions exposed by Windows for the selected window. Check the in-app size readout to confirm the resolution before recording.
- The F8 hotkey is fixed for this initial version. If another application owns it, the app reports that and the in-app clip button remains available.
- The replay buffer needs about 30 seconds to warm up before the first full-length clip can be saved.
- The temporary replay buffer writes locally and can use several hundred megabytes during high-bitrate 1440p/4K capture.
- Windows capture and the generated installer must be verified on a Windows PC; this scratch workspace is only providing the exportable source files.

## Privacy

Clips are written locally. The app contains no sign-in, telemetry, upload, or account integration.
