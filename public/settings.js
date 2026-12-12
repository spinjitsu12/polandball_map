import { icon } from "./icons.js";
import { setSoundEnabled, setSoundVolume, soundEnabled } from "./sound.js";

const preferenceKey = "worldball-settings-v1";
const defaults = { theme: "system", unit: "km", volume: 1, timed: true, controls: "auto" };
const themes = ["system", "light", "dark"];
const globeControls = ["auto", "launch", "pick"];

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey)) ?? {};
    return {
      theme: themes.includes(saved.theme) ? saved.theme : defaults.theme,
      unit: saved.unit === "mi" ? "mi" : defaults.unit,
      volume: Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : defaults.volume,
      timed: saved.timed !== false,
      controls: globeControls.includes(saved.controls) ? saved.controls : defaults.controls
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

export function setupSettings({ trigger, onChange, onOpen, onClose }) {
  let preferences = readPreferences();
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  const dialog = document.createElement("dialog");
  dialog.id = "worldball-settings";
  dialog.className = "settings-dialog";
  dialog.setAttribute("aria-labelledby", "settings-title");
  dialog.innerHTML = `<div class="settings-header">
    <h2 id="settings-title">Settings</h2>
    <button class="settings-close" type="button" aria-label="Close settings">${icon("close")}</button>
  </div>
  <form class="settings-form" method="dialog">
    <div class="settings-row">
      <label for="settings-theme">Theme</label>
      <select class="settings-select" id="settings-theme" autofocus>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
    <div class="settings-row">
      <label for="settings-unit">Distance units</label>
      <select class="settings-select" id="settings-unit">
        <option value="km">Kilometers (km)</option>
        <option value="mi">Miles (mi)</option>
      </select>
    </div>
    <div class="settings-row">
      <label for="settings-timed">Question timer</label>
      <select class="settings-select" id="settings-timed">
        <option value="timed">Timed (20s)</option>
        <option value="untimed">Untimed</option>
      </select>
    </div>
    <div class="settings-row">
      <label for="settings-controls">Globe controls</label>
      <select class="settings-select" id="settings-controls">
        <option value="auto">Automatic</option>
        <option value="launch">Drag to launch</option>
        <option value="pick">Click or tap</option>
      </select>
    </div>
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
    <div class="settings-actions">
      <button class="settings-done primary" type="submit">Done</button>
    </div>
  </form>`;
  document.body.append(dialog);

  const theme = dialog.querySelector("#settings-theme");
  const unit = dialog.querySelector("#settings-unit");
  const timed = dialog.querySelector("#settings-timed");
  const controls = dialog.querySelector("#settings-controls");
  const volume = dialog.querySelector("#settings-volume");
  const volumeLabel = dialog.querySelector(".settings-volume-value");
  const sfx = dialog.querySelector("#settings-sfx");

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

  function update() {
    const next = {
      theme: theme.value,
      unit: unit.value,
      volume: Number(volume.value) / 100,
      timed: timed.value === "timed",
      controls: controls.value
    };
    const soundChanged = sfx.checked !== soundEnabled();
    const settingsChanged = Object.keys(defaults).some(key => next[key] !== preferences[key]);
    if (!soundChanged && !settingsChanged) return;

    preferences = next;
    if (soundChanged) setSoundEnabled(sfx.checked);
    setSoundVolume(preferences.volume);
    showVolume();
    applyTheme();
    writePreferences(preferences);
    onChange?.(current());
  }

  function open() {
    if (dialog.open) return;
    theme.value = preferences.theme;
    unit.value = preferences.unit;
    timed.value = preferences.timed ? "timed" : "untimed";
    controls.value = preferences.controls;
    volume.value = Math.round(preferences.volume * 100);
    sfx.checked = soundEnabled();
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
  dialog.addEventListener("change", update);
  volume.addEventListener("input", update);
  systemDark.addEventListener("change", applyTheme);
  applyTheme();
  setSoundVolume(preferences.volume);

  return { current, open, close, isOpen: () => dialog.open };
}
