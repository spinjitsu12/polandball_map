import { icon } from "./icons.js";
import { chooseOption } from "./region-dialog.js?v=0.10.0";
import { setMusicEnabled, setSoundEnabled, setSoundVolume, soundEnabled } from "./sound.js?v=0.10.0";

const preferenceKey = "worldball-settings-v1";
const defaults = { theme: "system", unit: "km", volume: 1, music: false, haptics: true, timed: true, controls: "launch", keepGuessing: true, autoAdvance: true };
const themes = [
  { id: "system", name: "System" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" }
];
const globeControls = [
  { id: "launch", name: "Drag to launch" },
  { id: "pick", name: "Click or tap" }
];
const pickers = [
  { key: "theme", title: "Theme", options: themes },
  {
    key: "unit", title: "Distance units",
    options: [{ id: "km", name: "Kilometers (km)" }, { id: "mi", name: "Miles (mi)" }]
  },
  {
    key: "timed", title: "Question timer",
    options: [{ id: "timed", name: "Timed (20s)", value: true }, { id: "untimed", name: "Untimed", value: false }]
  },
  { key: "controls", title: "Globe controls", options: globeControls },
  {
    key: "keepGuessing", title: "After a wrong guess",
    options: [
      {
        id: "keep", name: "Keep guessing", value: true,
        description: "See how far off your shot landed and try the same country again. The answer stays hidden."
      },
      {
        id: "next", name: "Move to next question", value: false,
        description: "Show the answer so you can move on to the next question."
      }
    ]
  },
  {
    key: "autoAdvance", title: "Next question",
    options: [
      { id: "auto", name: "Automatic", value: true, description: "Continue automatically after feedback." },
      { id: "manual", name: "Press Next", value: false, description: "Take time to review feedback before continuing." }
    ]
  }
];

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey)) ?? {};
    return {
      theme: themes.some(option => option.id === saved.theme) ? saved.theme : defaults.theme,
      unit: saved.unit === "mi" ? "mi" : defaults.unit,
      volume: Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : defaults.volume,
      music: saved.music === true,
      haptics: saved.haptics !== false,
      timed: saved.timed !== false,
      controls: globeControls.some(option => option.id === saved.controls) ? saved.controls : defaults.controls,
      keepGuessing: saved.keepGuessing !== false,
      autoAdvance: saved.autoAdvance !== false
    };
  } catch {
    return { ...defaults };
  }
}

function writePreferences(preferences) {
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(preferences));
  } catch {
    // Settings still work for the current page when storage is unavailable.
  }
}

function pickerRow({ key, title }) {
  const id = `settings-${key}`;
  return `<div class="settings-row">
    <label for="${id}" id="${id}-label">${title}</label>
    <button class="picker-trigger" id="${id}" type="button" aria-haspopup="dialog"
      aria-labelledby="${id}-label ${id}-value" ${key === "theme" ? "autofocus" : ""}>
      <span class="picker-value" id="${id}-value"></span>${icon("chevron", 16)}
    </button>
  </div>`;
}

export function setupSettings({ trigger, onChange, onOpen, onClose }) {
  let preferences = readPreferences();
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  const touchDevice = matchMedia("(pointer: coarse)");
  const supportsHaptics = typeof navigator.vibrate === "function";
  const dialog = document.createElement("dialog");
  dialog.id = "worldball-settings";
  dialog.className = "settings-dialog";
  dialog.setAttribute("aria-labelledby", "settings-title");
  dialog.innerHTML = `<div class="settings-header">
    <h2 id="settings-title">Settings</h2>
    <button class="settings-close" type="button" aria-label="Close settings">${icon("close")}</button>
  </div>
  <form class="settings-form" method="dialog">
    ${pickers.map(pickerRow).join("")}
    <div class="settings-row">
      <label for="settings-volume">Volume</label>
      <div class="settings-volume-control">
        <input class="settings-volume" id="settings-volume" type="range" min="0" max="100" step="1">
        <output class="settings-volume-value" for="settings-volume"></output>
      </div>
    </div>
    <div class="settings-row">
      <label for="settings-sfx">Sound effects</label>
      <label class="settings-switch-control" for="settings-sfx">
        <input class="settings-switch" id="settings-sfx" type="checkbox" role="switch">
      </label>
    </div>
    <div class="settings-row">
      <label for="settings-music">Music</label>
      <label class="settings-switch-control" for="settings-music">
        <input class="settings-switch" id="settings-music" type="checkbox" role="switch">
      </label>
    </div>
    <div class="settings-row" id="settings-haptics-row" ${touchDevice.matches ? "" : "hidden"}>
      <label for="settings-haptics">Haptic feedback${supportsHaptics ? "" : '<small class="settings-haptic-note" id="settings-haptic-note">Unavailable in this browser</small>'}</label>
      <label class="settings-switch-control" for="settings-haptics">
        <input class="settings-switch" id="settings-haptics" type="checkbox" role="switch" ${supportsHaptics ? "" : 'disabled aria-describedby="settings-haptic-note"'}>
      </label>
    </div>
    <div class="settings-actions">
      <button class="settings-done primary" type="submit">Done</button>
    </div>
  </form>`;
  document.body.append(dialog);

  const choices = pickers.map(picker => ({ ...picker, button: dialog.querySelector(`#settings-${picker.key}`) }));
  const volume = dialog.querySelector("#settings-volume");
  const volumeLabel = dialog.querySelector(".settings-volume-value");
  const sfx = dialog.querySelector("#settings-sfx");
  const music = dialog.querySelector("#settings-music");
  const haptics = dialog.querySelector("#settings-haptics");
  const hapticsRow = dialog.querySelector("#settings-haptics-row");

  function current() {
    return { ...preferences, sfx: soundEnabled() };
  }

  function applyTheme() {
    const scheme = preferences.theme === "system" ? (systemDark.matches ? "dark" : "light") : preferences.theme;
    document.documentElement.dataset.theme = scheme;
    document.documentElement.style.colorScheme = scheme;
  }

  function showVolume() {
    volumeLabel.value = `${volume.value}%`;
    volume.setAttribute("aria-valuetext", `${volume.value} percent`);
  }

  function chosenOption(key, options) {
    return options.find(option => (option.value ?? option.id) === preferences[key]);
  }

  function showChoices() {
    for (const { key, button, options } of choices) {
      button.querySelector(".picker-value").textContent = chosenOption(key, options).name;
    }
  }

  function update(next, sound = soundEnabled()) {
    const soundChanged = sound !== soundEnabled();
    const settingsChanged = Object.keys(defaults).some(key => next[key] !== preferences[key]);
    if (!soundChanged && !settingsChanged) return;

    preferences = next;
    if (soundChanged) setSoundEnabled(sound);
    setSoundVolume(preferences.volume);
    setMusicEnabled(preferences.music);
    showVolume();
    showChoices();
    applyTheme();
    writePreferences(preferences);
    onChange?.(current());
  }

  function open() {
    if (dialog.open) return;
    showChoices();
    volume.value = Math.round(preferences.volume * 100);
    sfx.checked = soundEnabled();
    music.checked = preferences.music;
    haptics.checked = supportsHaptics && preferences.haptics;
    hapticsRow.hidden = !touchDevice.matches;
    showVolume();
    dialog.showModal();
    onOpen?.();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  trigger?.setAttribute("aria-haspopup", "dialog");
  trigger?.setAttribute("aria-controls", dialog.id);
  trigger?.addEventListener("click", open);
  dialog.querySelector(".settings-close").addEventListener("click", close);
  dialog.addEventListener("close", () => {
    trigger?.focus({ preventScroll: true });
    onClose?.();
  });
  for (const { key, title, options, button } of choices) {
    button.addEventListener("click", () => {
      chooseOption({
        opener: button,
        title,
        groups: [{ label: "", options }],
        selected: chosenOption(key, options).id,
        onClose(id) {
          const choice = options.find(option => option.id === id);
          if (choice) update({ ...preferences, [key]: choice.value ?? choice.id });
        }
      });
    });
  }
  const updateVolume = () => update({ ...preferences, volume: Number(volume.value) / 100 });
  volume.addEventListener("input", updateVolume);
  volume.addEventListener("change", updateVolume);
  sfx.addEventListener("change", () => update(preferences, sfx.checked));
  music.addEventListener("change", () => update({ ...preferences, music: music.checked }));
  haptics.addEventListener("change", () => update({ ...preferences, haptics: haptics.checked }));
  systemDark.addEventListener("change", applyTheme);
  applyTheme();
  setSoundVolume(preferences.volume);
  setMusicEnabled(preferences.music);

  return { current, open, close, isOpen: () => dialog.open };
}
