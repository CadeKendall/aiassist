import type { VoiceBridge } from '../shared/overlay-bridge';
import { encodeWav } from '../shared/wav';

declare global {
  interface Window {
    voice: VoiceBridge;
  }
}

const WHISPER_RATE = 16000;

/** Each recording gets a number, so a late one cannot be mistaken for the current one. */
let current = 0;
let recorder: MediaRecorder | undefined;
let stopRequested = false;

async function toWav(recording: Blob): Promise<ArrayBuffer> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const length = Math.ceil(decoded.duration * WHISPER_RATE);
    const resampler = new OfflineAudioContext(1, length, WHISPER_RATE);
    const source = resampler.createBufferSource();
    source.buffer = decoded;
    source.connect(resampler.destination);
    source.start();
    const rendered = await resampler.startRendering();
    return encodeWav(rendered.getChannelData(0), WHISPER_RATE);
  } finally {
    await context.close();
  }
}

// The microphone is only open during a recording, so Windows' mic indicator is accurate.
async function start(): Promise<void> {
  const thisRecording = ++current;
  stopRequested = false;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const release = () => stream.getTracks().forEach(track => track.stop());
  if (thisRecording !== current) return release();
  // You let go before the microphone was ready, so there is nothing to send.
  if (stopRequested) {
    release();
    window.voice.tooShort();
    return;
  }

  const chunks: Blob[] = [];
  const active = new MediaRecorder(stream);
  recorder = active;
  active.ondataavailable = event => chunks.push(event.data);
  active.onstop = () => {
    release();
    if (thisRecording !== current) return;
    toWav(new Blob(chunks, { type: active.mimeType }))
      .then(wav => window.voice.audio(wav))
      .catch(error => window.voice.failed(String(error)));
  };
  active.start();
  window.voice.listening();
}

function stopRecorder(): void {
  stopRequested = true;
  if (recorder?.state === 'recording') recorder.stop();
  recorder = undefined;
}

window.voice.onStart(() => {
  start().catch(error => {
    window.voice.failed(error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : String(error));
  });
});

window.voice.onStop(stopRecorder);

window.voice.onCancel(() => {
  current += 1;
  stopRecorder();
});
