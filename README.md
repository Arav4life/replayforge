# ReplayForge

**Your best game moments, saved locally.**

ReplayForge is a small, local-first Windows app for clipping gameplay. Pick a running window, let the replay buffer run, and press **F8** when something worth keeping happens. ReplayForge saves the previous 30 seconds as an MP4 you can preview or take into your editor.

No account. No uploads. No subscription.

## What it does

- **Pick a window:** Select the game or other running window to capture.
- **Keep the moment:** Press **F8** or click **Clip last 30 sec** to save the rolling replay.
- **Capture at the window's size:** The app uses the dimensions reported for the selected window; it does not force the primary monitor's resolution or upscale smaller video.
- **Preview and find clips:** Browse local MP4s in the app or open the clips folder.
- **Stay local:** Buffer and clips are stored on your PC. There is no cloud service or hosted database.
- **Use available hardware:** MP4 export tries supported NVIDIA, AMD, or Intel H.264 encoders, then falls back to CPU encoding.

Clips are saved to:

```text
Videos\ReplayForge\Clips
```

The temporary replay buffer lives in ReplayForge's local application data and is pruned as it rolls forward.

## Run it

Use **Windows x64** for capture and installer testing. Install a current Node.js LTS release, then from the project folder run:

```powershell
npm install
npm start
```

The first 30 seconds after starting a capture are needed to fill the replay buffer. Choose a window, start the buffer, and check the displayed capture dimensions before recording.

## Build a Windows installer

Build on Windows so the packaged FFmpeg binary matches the target platform:

```powershell
npm run dist:win
```

Electron Builder writes the per-user NSIS installer to `dist/`. FFmpeg is bundled with the app; no separate cloud service or subscription is required.

## Install on your Windows laptop

You can build the installer yourself on a Windows x64 laptop:

1. Install the current **Node.js LTS** release from [nodejs.org](https://nodejs.org/), using the installer's default options.
2. Download this repository using **Code → Download ZIP** on GitHub and extract the ZIP. Alternatively, if Git is installed, clone it in PowerShell:

   ```powershell
   git clone https://github.com/Arav4life/replayforge.git
   ```

3. Open PowerShell in the extracted `replayforge` folder. In File Explorer, open that folder, click the address bar, type `powershell`, and press Enter.
4. Install dependencies:

   ```powershell
   npm install
   ```

5. Build the installer:

   ```powershell
   npm run dist:win
   ```

6. Open the project's `dist` folder and run the ReplayForge Setup `.exe`. Follow the installer prompts.
7. Launch ReplayForge, select your game from **Capture window**, and start the buffer. After it has captured for about 30 seconds, press **F8** to save a clip.

Clips are saved under **Videos\ReplayForge\Clips**. Capture size depends on what Windows reports for the selected window, and some games or anti-cheat software may block capture.

## Capture notes

- Capture size follows the selected window's reported dimensions. For example, a 1440p game window can be captured at 1440p even if the primary monitor is 1080p.
- High-resolution capture and MP4 encoding need substantial GPU/CPU resources and local disk space.
- Some fullscreen-exclusive games, protected content, or anti-cheat software may block window capture. Capture behavior depends on the game and Windows.
- System audio is included only when Windows provides it for the selected capture source. Microphone selection and HDR preservation are not implemented.
- This project has not yet been validated against a range of Windows PCs or games.

## Privacy

ReplayForge has no sign-in, telemetry, upload, or account integration. Your clips stay in the local folder above.
