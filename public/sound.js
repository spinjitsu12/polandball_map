const preferenceKey = "worldball-sound-v1";
const masterVolume = .44;
const silence = .0001;

const effects = {
  launch: {
    tones: [
      { pitch: 390, slide: 670, length: .069, volume: .12, wave: "triangle" },
      { pitch: 690, slide: 245, delay: .052, length: .124, volume: .19, wave: "triangle" },
      { pitch: 980, slide: 550, delay: .059, length: .065, volume: .085 }
    ],
    texture: { pitch: 1900, slide: 740, delay: .047, length: .13, volume: .10 }
  },
  hit: {
    tones: [
      { pitch: 265, slide: 86, length: .16, volume: .31 },
      { pitch: 740, slide: 310, length: .093, volume: .13, wave: "triangle" },
      { pitch: 698, delay: .064, length: .115, volume: .075 },
      { pitch: 1047, delay: .1, length: .125, volume: .07 }
    ],
    texture: { pitch: 1350, slide: 360, length: .16, volume: .25 }
  },
  miss: {
    tones: [
      { pitch: 330, slide: 137, length: .183, volume: .25, wave: "triangle" },
      { pitch: 206, slide: 118, delay: .096, length: .146, volume: .13 },
      { pitch: 177, slide: 102, delay: .184, length: .105, volume: .065 }
    ],
    texture: { pitch: 580, slide: 270, length: .081, volume: .075 }
  },
  correct: {
    tones: [
      { pitch: 523, length: .14, volume: .22, wave: "triangle" },
      { pitch: 659, delay: .062, length: .145, volume: .16 },
      { pitch: 784, delay: .105, length: .17, volume: .17 },
      { pitch: 1568, delay: .105, length: .065, volume: .035 }
    ]
  },
  wrong: {
    tones: [
      { pitch: 392, length: .104, volume: .15, wave: "triangle" },
      { pitch: 294, slide: 278, delay: .069, length: .156, volume: .17 }
    ]
  },
  complete: {
    tones: [
      { pitch: 392, length: .17, volume: .18, wave: "triangle" },
      { pitch: 494, delay: .068, length: .18, volume: .16, wave: "triangle" },
      { pitch: 587, delay: .136, length: .19, volume: .15 },
      { pitch: 784, delay: .204, length: .265, volume: .19 },
      { pitch: 1175, delay: .204, length: .205, volume: .074 }
    ]
  }
};

let enabled = true;
let volume = 1;
let audio;
let master;
let noise;
let unlocking;
let playbackVersion = 0;
const playing = new Map();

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
  try {
    globalThis.localStorage?.setItem(preferenceKey, enabled ? "on" : "off");
  } catch {
    // Keep the preference for the current page when storage is unavailable.
  }
  syncMasterVolume();
}

export function setSoundVolume(value) {
  if (!Number.isFinite(value)) return;
  volume = Math.max(0, Math.min(1, value));
  if (!volume) stopSounds();
  syncMasterVolume();
}

function syncMasterVolume() {
  if (master) master.gain.setTargetAtTime(enabled ? masterVolume * volume : 0, audio.currentTime, .012);
}

export function unlockSound(event) {
  if (event?.type === "pointerdown" && event.pointerType !== "mouse") return;
  if (!enabled || !volume || unlocking || globalThis.document?.hidden) return;

  const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContext) return;

  try {
    if (!audio || audio.state === "closed") {
      audio = new AudioContext();
      master = audio.createGain();
      master.gain.value = masterVolume * volume;
      const limiter = audio.createDynamicsCompressor();
      limiter.threshold.value = -15;
      limiter.knee.value = 14;
      limiter.ratio.value = 5;
      limiter.attack.value = .003;
      limiter.release.value = .1;
      master.connect(limiter);
      limiter.connect(audio.destination);
      noise = null;
    }
    if (audio.state !== "running") {
      unlocking = audio.resume();
      void unlocking.then(clearUnlock, clearUnlock);
    }
  } catch {
    // Play continues silently when the audio device is unavailable.
  }
}

function clearUnlock() {
  unlocking = null;
}

function envelope(volume, start, length) {
  const gain = audio.createGain();
  gain.gain.setValueAtTime(silence, start);
  gain.gain.linearRampToValueAtTime(volume, start + .009);
  gain.gain.exponentialRampToValueAtTime(silence, start + length);
  gain.connect(master);
  return gain;
}

function scheduleVoice(source, gain, start, length, filter) {
  playing.set(source, { gain: gain.gain, start });
  source.onended = () => {
    playing.delete(source);
    source.disconnect();
    filter?.disconnect();
    gain.disconnect();
  };
  source.start(start);
  source.stop(start + length + .01);
}

export function stopSounds() {
  playbackVersion++;
  if (!playing.size) return;
  const now = audio.currentTime;
  for (const [source, { gain, start }] of playing) {
    try {
      const fade = audio.state === "running" && start <= now;
      source.stop(now + (fade ? .025 : 0));
      if (fade) {
        if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
        else gain.cancelScheduledValues(now);
        gain.setTargetAtTime(0, now, .005);
      }
    } catch {
      // A voice can finish or its audio device can close before cancellation.
    }
  }
  playing.clear();
}

function tone({ pitch, slide, delay = 0, length, volume, wave = "sine" }, when) {
  const start = when + delay;
  const oscillator = audio.createOscillator();
  const gain = envelope(volume, start, length);
  oscillator.type = wave;
  oscillator.frequency.setValueAtTime(pitch, start);
  if (slide) oscillator.frequency.exponentialRampToValueAtTime(slide, start + length * .86);
  oscillator.connect(gain);
  scheduleVoice(oscillator, gain, start, length);
}

function noiseTexture({ pitch, slide, delay = 0, length, volume }, when) {
  if (!noise) {
    noise = audio.createBuffer(1, Math.ceil(audio.sampleRate * .22), audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  }

  const start = when + delay;
  const source = audio.createBufferSource();
  const filter = audio.createBiquadFilter();
  const gain = envelope(volume, start, length);
  source.buffer = noise;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(pitch, start);
  filter.frequency.exponentialRampToValueAtTime(slide, start + length);
  filter.Q.value = .85;
  source.connect(filter);
  filter.connect(gain);
  scheduleVoice(source, gain, start, length, filter);
}

export function playSound(name) {
  const sound = effects[name];
  if (!enabled || !volume || !audio || !sound?.tones || globalThis.document?.hidden) return;
  const version = playbackVersion;

  const play = () => {
    if (version !== playbackVersion || !enabled || !volume || audio.state !== "running" || globalThis.document?.hidden) return;
    try {
      const when = audio.currentTime + .012;
      for (const entry of sound.tones) tone(entry, when);
      if (sound.texture) noiseTexture(sound.texture, when);
    } catch {
      // Audio can stop while switching apps or changing an output device.
    }
  };

  if (audio.state === "running") play();
  else if (unlocking) {
    const requested = globalThis.performance.now();
    void unlocking.then(() => {
      if (globalThis.performance.now() - requested < 180) play();
    }, () => {});
  }
}
