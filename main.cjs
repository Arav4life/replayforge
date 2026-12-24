const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const HOTKEY = 'F8';
const CLIP_SECONDS = 30;
const RETAIN_SECONDS = 50;
const CLUSTER_ID = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

let mainWindow;
let encoderName = '';
let lastError = '';
let savingClip = false;
let hotkeyRegistered = false;
let selectedEncoder;
let recording = false;
let captureSource = '';
let captureWidth = 0;
let captureHeight = 0;
let captureAudio = false;
let initializationHeader;
let pendingInitialData;
let chunkSequence = 0;
let chunks = [];

const hasSingleInstanceLock = app.requestSingleInstanceLock();

const paths = {
  get clips() {
    return path.join(app.getPath('videos'), 'ReplayForge', 'Clips');
  },
  get buffer() {
    return path.join(app.getPath('userData'), 'replay-buffer');
  }
};

function ffmpegPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'ffmpeg.exe');
  return require('ffmpeg-static');
}

function sendState() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('state', status());
}

function reportError(error) {
  lastError = error instanceof Error ? error.message : String(error);
  sendState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app-error', lastError);
  }
}

function status() {
  return {
    supported: process.platform === 'win32',
    recording,
    saving: savingClip,
    hotkey: HOTKEY,
    hotkeyRegistered,
    encoder: encoderName,
    source: captureSource,
    width: captureWidth,
    height: captureHeight,
    audio: captureAudio,
    clipsDirectory: paths.clips,
    error: lastError
  };
}

function runProcess(binary, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`FFmpeg did not finish within ${timeoutMs / 1000} seconds.`));
    }, timeoutMs);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-6000); });
    child.once('error', error => finish(new Error(`Could not start FFmpeg: ${error.message}`)));
    child.once('close', code => {
      if (code === 0) finish();
      else finish(new Error(`FFmpeg exited with code ${code}. ${stderr.trim()}`));
    });
  });
}

async function chooseEncoder(binary) {
  if (selectedEncoder) return selectedEncoder;
  const candidates = [
    { name: 'h264_nvenc', args: ['-preset', 'p4', '-b:v', '45M', '-maxrate', '55M', '-bufsize', '90M'] },
    { name: 'h264_amf', args: ['-quality', 'balanced', '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20'] },
    { name: 'h264_qsv', args: ['-preset', 'faster', '-global_quality', '18'] },
    { name: 'libx264', args: ['-preset', 'veryfast', '-crf', '18'] }
  ];
  const failures = [];

  for (const candidate of candidates) {
    try {
      await runProcess(binary, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=1',
        '-frames:v', '1', '-an', '-c:v', candidate.name,
        ...candidate.args, '-f', 'null', '-'
      ], 8000);
      selectedEncoder = candidate;
      return selectedEncoder;
    } catch (error) {
      failures.push(`${candidate.name}: ${error.message}`);
    }
  }

  throw new Error(`No usable H.264 encoder was found. ${failures.join(' | ')}`);
}

async function listCaptureWindows() {
  if (process.platform !== 'win32') {
    throw new Error('Window capture is available on Windows only.');
  }
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: true
  });
  return sources
    .filter(source => source.name.trim() && source.name !== app.getName())
    .map(source => ({
      id: source.id,
      name: source.name,
      icon: source.appIcon?.toDataURL() || ''
    }));
}

async function beginCapture({ sourceName, width, height, mimeType, audio }) {
  if (process.platform !== 'win32') throw new Error('Window capture is available on Windows only.');
  if (recording) throw new Error('Stop the current capture before selecting another window.');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('The selected window did not report valid capture dimensions.');
  }
  if (typeof sourceName !== 'string' || sourceName.length === 0 || sourceName.length > 500) {
    throw new Error('The selected window name is invalid.');
  }
  if (typeof mimeType !== 'string' || !mimeType.startsWith('video/webm')) {
    throw new Error('This browser does not provide a supported WebM recording format.');
  }

  await fs.mkdir(paths.buffer, { recursive: true });
  const entries = await fs.readdir(paths.buffer);
  await Promise.all(entries.map(entry => fs.rm(path.join(paths.buffer, entry), { recursive: true, force: true })));
  await fs.mkdir(paths.clips, { recursive: true });

  recording = true;
  captureSource = sourceName;
  captureWidth = width;
  captureHeight = height;
  captureAudio = Boolean(audio);
  initializationHeader = undefined;
  pendingInitialData = undefined;
  chunkSequence = 0;
  chunks = [];
  lastError = '';
  sendState();
  return status();
}

async function appendCaptureChunk(value) {
  if (!recording) throw new Error('No window capture is running.');
  const data = Buffer.isBuffer(value)
    ? value
    : value instanceof ArrayBuffer
      ? Buffer.from(value)
      : ArrayBuffer.isView(value)
        ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        : null;
  if (!data || data.length === 0) return { accepted: false };
  if (data.length > 64 * 1024 * 1024) throw new Error('A capture chunk exceeded the 64 MB safety limit.');

  let chunkData = data;
  if (!initializationHeader) {
    const initialData = pendingInitialData ? Buffer.concat([pendingInitialData, data]) : data;
    const clusterOffset = initialData.indexOf(CLUSTER_ID);
    if (clusterOffset <= 0) {
      if (initialData.length > 8 * 1024 * 1024) {
        throw new Error('Could not read the WebM capture header. Stop and restart the window capture.');
      }
      pendingInitialData = initialData;
      return { accepted: false };
    }
    initializationHeader = initialData.subarray(0, clusterOffset);
    await fs.writeFile(path.join(paths.buffer, 'header.webm'), initializationHeader);
    chunkData = initialData.subarray(clusterOffset);
    pendingInitialData = undefined;
  }

  const sequence = chunkSequence++;
  const file = `chunk-${String(sequence).padStart(8, '0')}.webm`;
  const filePath = path.join(paths.buffer, file);
  await fs.writeFile(filePath, chunkData);
  chunks.push({ file, capturedAt: Date.now() });

  const cutoff = Date.now() - RETAIN_SECONDS * 1000;
  const expired = chunks.filter(chunk => chunk.capturedAt < cutoff);
  chunks = chunks.filter(chunk => chunk.capturedAt >= cutoff);
  await Promise.all(expired.map(chunk => fs.rm(path.join(paths.buffer, chunk.file), { force: true })));
  return { accepted: true, chunks: chunks.length };
}

function safeClipPath(name) {
  if (typeof name !== 'string' || path.basename(name) !== name || !name.endsWith('.mp4')) {
    throw new Error('Invalid clip name.');
  }
  return path.join(paths.clips, name);
}

async function getClips() {
  await fs.mkdir(paths.clips, { recursive: true });
  const entries = await fs.readdir(paths.clips, { withFileTypes: true });
  const clips = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.mp4')) continue;
    const filePath = safeClipPath(entry.name);
    const fileStat = await fs.stat(filePath);
    clips.push({
      name: entry.name,
      size: fileStat.size,
      modifiedAt: fileStat.mtime.toISOString(),
      url: pathToFileURL(filePath).href
    });
  }
  return clips.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

async function saveClip() {
  if (savingClip) throw new Error('A clip is already being saved.');
  if (!recording) throw new Error('Select a window and start the replay buffer before saving a clip.');
  savingClip = true;
  lastError = '';
  sendState();
  let assembledPath;
  let outputPath;

  try {
    const cutoff = Date.now() - CLIP_SECONDS * 1000;
    const selectedChunks = chunks.filter(chunk => chunk.capturedAt >= cutoff);
    if (selectedChunks.length < CLIP_SECONDS - 2 || !initializationHeader) {
      throw new Error(`The replay buffer is still warming up (${selectedChunks.length} of ${CLIP_SECONDS} seconds captured).`);
    }

    const binary = ffmpegPath();
    const encoder = await chooseEncoder(binary);
    encoderName = encoder.name;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `ReplayForge_${stamp}.mp4`;
    outputPath = safeClipPath(name);
    assembledPath = path.join(paths.buffer, `clip-${Date.now()}.webm`);
    const fileHandles = [];

    try {
      const output = await fs.open(assembledPath, 'w');
      try {
        await output.writeFile(initializationHeader);
        for (const chunk of selectedChunks) {
          const handle = await fs.open(path.join(paths.buffer, chunk.file), 'r');
          fileHandles.push(handle);
          const data = await handle.readFile();
          await output.writeFile(data);
        }
      } finally {
        await output.close();
      }
    } finally {
      await Promise.all(fileHandles.map(handle => handle.close()));
    }

    await runProcess(binary, [
      '-hide_banner', '-loglevel', 'error',
      '-i', assembledPath,
      '-map', '0:v:0', '-map', '0:a?',
      '-c:v', encoder.name, ...encoder.args,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart',
      outputPath
    ], 120000);
    sendState();
    return (await getClips()).find(clip => clip.name === name);
  } catch (error) {
    if (outputPath) await fs.rm(outputPath, { force: true });
    throw error;
  } finally {
    if (assembledPath) await fs.rm(assembledPath, { force: true });
    savingClip = false;
    sendState();
  }
}

function registerIpc() {
  ipcMain.handle('get-state', () => status());
  ipcMain.handle('get-clips', () => getClips());
  ipcMain.handle('list-capture-windows', () => listCaptureWindows());
  ipcMain.handle('start-buffer', (_event, captureInfo) => beginCapture(captureInfo));
  ipcMain.handle('append-capture-chunk', (_event, data) => appendCaptureChunk(data));
  ipcMain.handle('stop-buffer', () => {
    recording = false;
    captureSource = '';
    captureWidth = 0;
    captureHeight = 0;
    captureAudio = false;
    pendingInitialData = undefined;
    sendState();
    return status();
  });
  ipcMain.handle('save-clip', () => saveClip());
  ipcMain.handle('reveal-clip', async (_event, name) => {
    const filePath = safeClipPath(name);
    await fs.access(filePath);
    shell.showItemInFolder(filePath);
  });
  ipcMain.handle('open-clips-folder', async () => {
    await fs.mkdir(paths.clips, { recursive: true });
    const error = await shell.openPath(paths.clips);
    if (error) throw new Error(error);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 850,
    minHeight: 620,
    backgroundColor: '#0b0e13',
    title: 'ReplayForge',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  registerIpc();
  createWindow();
  hotkeyRegistered = globalShortcut.register(HOTKEY, () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hotkey-clip');
  });
  if (!hotkeyRegistered) reportError(`Could not register ${HOTKEY}; another app may be using it.`);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
