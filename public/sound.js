const preferenceKey = "worldball-sound-v1";
const masterVolume = .65;
const musicLevel = .36;
const effects = {
  launch: .66,
  hit: .70,
  miss: .58,
  correct: .70,
  wrong: .58,
  complete: .70
};

let enabled = true;
let volume = 1;
let audio;
let master;
let unlocking;
let playbackVersion = 0;
const buffers = new Map();
const playing = new Map();

let musicEnabled = false;
let musicActive = false;
let musicVoice;
let musicLoading = false;
let musicVersion = 0;
let musicOffset = 0;

try {
  enabled = globalThis.localStorage?.getItem(preferenceKey) !== "off";
} catch {
  // Storage may be unavailable in private browsing.
}

export function soundEnabled() {
  return enabled;
}

export function setSoundEnabled(value) {
  enabled = Boolean(value);
  if (!enabled) stopSounds();
  else if (audio && audio.state !== "closed") preloadEffects();
  try {
    globalThis.localStorage?.setItem(preferenceKey, enabled ? "on" : "off");
  } catch {
    // Keep the preference for the current page when storage is unavailable.
  }
}

export function setSoundVolume(value) {
  if (!Number.isFinite(value)) return;
  volume = Math.max(0, Math.min(1, value));
  if (!volume) stopSounds();
  if (master && audio.state !== "closed") master.gain.setTargetAtTime(masterVolume * volume, audio.currentTime, .012);
  syncMusic();
}

export function setMusicEnabled(value) {
  musicEnabled = Boolean(value);
  syncMusic();
}

export function setMusicActive(value) {
  musicActive = Boolean(value);
  syncMusic();
}

function loadBuffer(name, context) {
  if (buffers.has(name)) return buffers.get(name);
  const file = name === "music" ? "music.mp3" : `${name}.wav`;
  const url = new URL(`./audio/${file}`, import.meta.url);
  url.search = new URL(import.meta.url).search;
  const request = fetch(url).then(response => {
    if (!response.ok) throw new Error(`Audio request failed (${response.status})`);
    return response.arrayBuffer();
  }).then(data => context.decodeAudioData(data)).catch(() => {
    if (buffers.get(name) === request) buffers.delete(name);
    return null;
  });
  buffers.set(name, request);
  return request;
}

function preloadEffects() {
  for (const name of Object.keys(effects)) void loadBuffer(name, audio);
}

export function unlockSound(event) {
  if (event?.type === "pointerdown" && event.pointerType !== "mouse") return;
  if ((!enabled && !musicEnabled) || !volume || unlocking || globalThis.document?.hidden) return;

  const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContext) return;

  try {
    if (!audio || audio.state === "closed") {
      stopSounds();
      pauseMusic();
      buffers.clear();
      audio = new AudioContext();
      master = audio.createGain();
      master.gain.value = masterVolume * volume;
      const limiter = audio.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.knee.value = 12;
      limiter.ratio.value = 5;
      limiter.attack.value = .003;
      limiter.release.value = .12;
      master.connect(limiter);
      limiter.connect(audio.destination);
      if (enabled) preloadEffects();
      const context = audio;
      context.addEventListener("statechange", () => {
        if (context === audio && context.state === "running") syncMusic();
      });
    }
    if (audio.state === "running") syncMusic();
    else {
      const pending = audio.resume();
      unlocking = pending;
      void pending.then(() => {
        if (unlocking === pending) unlocking = null;
        syncMusic();
      }, () => {
        if (unlocking === pending) unlocking = null;
      });
    }
  } catch {
    // Play continues silently when the audio device is unavailable.
  }
}

function stopVoice({ source, gain, start, context }) {
  try {
    const now = context.currentTime;
    const fade = context.state === "running" && start <= now;
    source.stop(now + (fade ? .025 : 0));
    if (fade) {
      if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
      else gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, .005);
    }
  } catch {
    // The voice may already have finished or its device may have closed.
  }
}

function createVoice(buffer, level, loop = false, offset = 0) {
  const context = audio;
  const source = context.createBufferSource();
  const gain = context.createGain();
  const start = context.currentTime + .008;
  source.buffer = buffer;
  source.loop = loop;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + (loop ? .065 : .004));
  source.connect(gain);
  gain.connect(master);
  const voice = { source, gain, start, context, offset };
  source.onended = () => {
    playing.delete(source);
    if (musicVoice === voice) musicVoice = null;
    source.disconnect();
    gain.disconnect();
  };
  source.start(start, offset);
  return voice;
}

export function stopSounds() {
  playbackVersion++;
  for (const voice of playing.values()) stopVoice(voice);
  playing.clear();
}

export function playSound(name) {
  if (!Object.hasOwn(effects, name) || !enabled || !volume || !audio || globalThis.document?.hidden) return;
  const context = audio;
  const version = playbackVersion;
  const requested = performance.now();
  if (context.state !== "running" && !unlocking) return;
  void Promise.all([loadBuffer(name, context), unlocking]).then(([buffer]) => {
    if (!buffer || context !== audio || context.state !== "running" || version !== playbackVersion ||
        !enabled || !volume || globalThis.document?.hidden || performance.now() - requested > 180) return;
    const voice = createVoice(buffer, effects[name]);
    playing.set(voice.source, voice);
  }).catch(() => {
    // Audio can stop while switching apps or changing an output device.
  });
}

function wantsMusic() {
  return musicEnabled && musicActive && volume > 0 && !globalThis.document?.hidden;
}

function pauseMusic() {
  if (!musicVoice && !musicLoading) return;
  musicVersion++;
  musicLoading = false;
  if (!musicVoice) return;
  const voice = musicVoice;
  musicVoice = null;
  musicOffset = (voice.offset + Math.max(0, voice.context.currentTime - voice.start)) % voice.source.buffer.duration;
  stopVoice(voice);
}

function syncMusic() {
  if (!wantsMusic()) {
    pauseMusic();
    return;
  }
  if (!audio || audio.state !== "running" || musicVoice || musicLoading) return;
  const context = audio;
  const version = ++musicVersion;
  musicLoading = true;
  void loadBuffer("music", context).then(buffer => {
    if (version !== musicVersion) return;
    musicLoading = false;
    if (!buffer || audio !== context || context.state !== "running" || !wantsMusic()) return;
    musicVoice = createVoice(buffer, musicLevel, true, musicOffset % buffer.duration);
  }).catch(() => {
    if (version === musicVersion) musicLoading = false;
  });
}
