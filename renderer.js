const $ = selector => document.querySelector(selector);

const ui = {
  indicator: $('#capture-indicator'),
  status: $('#capture-status'),
  detail: $('#capture-detail'),
  toggle: $('#toggle-buffer'),
  clip: $('#clip-now'),
  windowSelect: $('#window-select'),
  refreshWindows: $('#refresh-windows'),
  resolution: $('#resolution-label'),
  error: $('#error-banner'),
  grid: $('#clip-grid'),
  empty: $('#empty-state'),
  count: $('#clip-count')
};

let captureStream;
let mediaRecorder;
let bufferWrites = Promise.resolve();
let stoppingCapture = false;

function showError(message) {
  ui.error.classList.remove('success');
  ui.error.textContent = message;
  ui.error.hidden = false;
}

function showSuccess(message) {
  ui.error.classList.add('success');
  ui.error.textContent = message;
  ui.error.hidden = false;
}

function clearError() {
  ui.error.classList.remove('success');
  ui.error.textContent = '';
  ui.error.hidden = true;
}

function renderState(state) {
  const active = state.recording;
  ui.indicator.classList.toggle('is-live', active);
  ui.status.textContent = state.supported
    ? (active ? 'Buffer running' : 'Buffer paused')
    : 'Windows required';
  ui.detail.textContent = !state.supported
    ? 'Gameplay capture is available in the Windows app'
    : active
      ? `${state.width} × ${state.height} native capture · ${state.source}${state.audio ? ' · system audio' : ' · no audio'}`
      : 'Choose a window and start the buffer';
  ui.toggle.textContent = active ? 'Stop buffer' : 'Start buffer';
  ui.toggle.disabled = !state.supported;
  ui.clip.disabled = !active || state.saving;
  ui.windowSelect.disabled = active;
  ui.refreshWindows.disabled = active || !state.supported;
  ui.clip.innerHTML = state.saving ? '<span>◌</span> Saving clip...' : '<span>●</span> Clip last 30 sec';
  ui.resolution.textContent = active ? `${state.width} × ${state.height}` : '';
  if (!state.hotkeyRegistered && state.supported) {
    showError(`The ${state.hotkey} hotkey could not be registered. You can still clip with the button.`);
  } else if (state.error) {
    showError(state.error);
  } else {
    clearError();
  }
}

async function loadWindows() {
  const selectedId = ui.windowSelect.value;
  const windows = await window.replayForge.listCaptureWindows();
  ui.windowSelect.replaceChildren(new Option('Choose a running window...', ''));
  for (const source of windows) {
    const option = new Option(source.name, source.id);
    ui.windowSelect.add(option);
  }
  if (windows.some(source => source.id === selectedId)) ui.windowSelect.value = selectedId;
  if (windows.length === 0) showError('No capturable windows found. Open the game first, then refresh the window list.');
}

function chooseMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  return candidates.find(type => MediaRecorder.isTypeSupported(type));
}

async function startCapture() {
  const sourceId = ui.windowSelect.value;
  if (!sourceId) throw new Error('Choose a game window before starting capture.');
  const mimeType = chooseMimeType();
  if (!mimeType) throw new Error('This Windows installation does not support WebM screen recording.');

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'desktop' } },
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: sourceId
      },
      optional: [{ maxFrameRate: 60 }]
    }
  });

  const videoTrack = stream.getVideoTracks()[0];
  const { width, height } = videoTrack.getSettings();
  if (!width || !height) {
    stream.getTracks().forEach(track => track.stop());
    throw new Error("Could not read the selected window's native capture size.");
  }

  try {
    await window.replayForge.startBuffer({
      sourceName: ui.windowSelect.selectedOptions[0].textContent,
      width,
      height,
      mimeType,
      audio: stream.getAudioTracks().length > 0
    });
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 50_000_000,
      audioBitsPerSecond: 192_000
    });
    captureStream = stream;
    mediaRecorder = recorder;
    bufferWrites = Promise.resolve();
    stoppingCapture = false;
    recorder.addEventListener('dataavailable', event => {
      if (!event.data.size) return;
      bufferWrites = bufferWrites.then(async () => {
        const bytes = await event.data.arrayBuffer();
        await window.replayForge.appendCaptureChunk(bytes);
      }).catch(error => {
        showError(`Could not write the replay buffer: ${error.message}`);
        setTimeout(() => {
          stopCapture().catch(stopError => showError(stopError.message));
        }, 0);
      });
    });
    recorder.addEventListener('error', event => {
      const message = event.error?.message || 'The selected window stopped recording.';
      showError(message);
      stopCapture().catch(stopError => showError(stopError.message));
    });
    videoTrack.addEventListener('ended', () => {
      stopCapture().catch(error => showError(error.message));
    }, { once: true });
    recorder.start(1000);
  } catch (error) {
    stream.getTracks().forEach(track => track.stop());
    captureStream = undefined;
    mediaRecorder = undefined;
    await window.replayForge.stopBuffer();
    throw error;
  }
}

async function flushBuffer() {
  if (!mediaRecorder || mediaRecorder.state !== 'recording') {
    await bufferWrites;
    return;
  }
  const flushed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      mediaRecorder?.removeEventListener('dataavailable', onData);
      reject(new Error('Timed out while flushing the replay buffer.'));
    }, 3000);
    const onData = () => {
      clearTimeout(timer);
      resolve();
    };
    mediaRecorder.addEventListener('dataavailable', onData, { once: true });
  });
  mediaRecorder.requestData();
  await flushed;
  await bufferWrites;
}

async function stopCapture() {
  if (stoppingCapture) return;
  stoppingCapture = true;
  const recorder = mediaRecorder;
  mediaRecorder = undefined;
  let failure;
  try {
    if (recorder && recorder.state !== 'inactive') {
      await new Promise(resolve => {
        recorder.addEventListener('stop', resolve, { once: true });
        recorder.stop();
      });
    }
    try {
      await bufferWrites;
    } catch (error) {
      failure = error;
    }
  } catch (error) {
    failure = error;
  } finally {
    captureStream?.getTracks().forEach(track => track.stop());
    captureStream = undefined;
    try {
      await window.replayForge.stopBuffer();
    } catch (error) {
      failure ||= error;
    }
    stoppingCapture = false;
  }
  if (failure) throw failure;
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value));
}

async function loadClips() {
  const clips = await window.replayForge.getClips();
  ui.count.textContent = String(clips.length);
  ui.grid.replaceChildren();
  ui.empty.hidden = clips.length > 0;

  for (const clip of clips) {
    const card = document.createElement('article');
    card.className = 'clip-card';
    const video = document.createElement('video');
    video.className = 'clip-preview';
    video.src = clip.url;
    video.preload = 'metadata';
    video.controls = true;
    video.playsInline = true;
    video.setAttribute('aria-label', `Preview of ${clip.name}`);

    const details = document.createElement('div');
    details.className = 'clip-details';
    const title = document.createElement('div');
    title.className = 'clip-title';
    title.textContent = clip.name;
    const meta = document.createElement('div');
    meta.className = 'clip-meta';
    meta.textContent = `${formatDate(clip.modifiedAt)} · ${formatSize(clip.size)}`;
    details.append(title, meta);

    const reveal = document.createElement('button');
    reveal.className = 'reveal-button';
    reveal.textContent = 'Show in folder';
    reveal.addEventListener('click', () => {
      window.replayForge.revealClip(clip.name).catch(error => showError(error.message));
    });
    card.append(video, details, reveal);
    ui.grid.append(card);
  }
}

$('#clip-now').addEventListener('click', async () => {
  clearError();
  try {
    await flushBuffer();
    const clip = await window.replayForge.saveClip();
    await loadClips();
    if (clip) showSuccess(`Saved ${clip.name} to your local Clips folder.`);
  } catch (error) {
    showError(error.message);
  }
});

$('#toggle-buffer').addEventListener('click', async () => {
  clearError();
  try {
    const state = await window.replayForge.getState();
    if (state.recording) await stopCapture();
    else await startCapture();
  } catch (error) {
    showError(error.message);
  }
});

$('#refresh-windows').addEventListener('click', () => {
  loadWindows().catch(error => showError(error.message));
});

$('#refresh-clips').addEventListener('click', () => {
  loadClips().catch(error => showError(error.message));
});

$('#open-folder').addEventListener('click', () => {
  window.replayForge.openClipsFolder().catch(error => showError(error.message));
});

window.replayForge.onState(renderState);
window.replayForge.onError(showError);
window.replayForge.onHotkeyClip(async () => {
  clearError();
  try {
    await flushBuffer();
    const clip = await window.replayForge.saveClip();
    await loadClips();
    if (clip) showSuccess(`Saved ${clip.name} to your local Clips folder.`);
  } catch (error) {
    showError(error.message);
  }
});

Promise.all([window.replayForge.getState(), loadClips()])
  .then(([state]) => renderState(state))
  .catch(error => showError(error.message));
window.replayForge.getState()
  .then(state => state.supported ? loadWindows() : undefined)
  .catch(error => showError(error.message));
