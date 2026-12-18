import { icon } from "./icons.js";
import { bankFor, createRound, flagChoices, loadProgress, mastered, practiceSummary, recordAnswer, regions, reviewBank, saveProgress, studied } from "./game.js?v=0.9.0";
import { mountMap } from "./map.js?v=0.9.0";
import { mountGlobe } from "./globe.js?v=0.9.0";
import { mountLauncher } from "./launch.js?v=0.9.0";
import { playSound, stopSounds, unlockSound, setMusicActive } from "./sound.js?v=0.9.0";
import { setupSettings } from "./settings.js?v=0.9.0";
import { chooseOption, chooseRegions } from "./region-dialog.js?v=0.9.0";
import { mountQuestionTimer } from "./question-timer.js?v=0.9.0";
import { distanceToCountry } from "./distance.js?v=0.9.0";

const screen = document.querySelector("#screen");
const progress = loadProgress();
if (progress.globeControlsSeen === undefined && Object.values(progress.countries).some(country => country?.map?.correct > 0)) {
  progress.globeControlsSeen = true;
  saveProgress(progress);
}
const numbers = new Intl.NumberFormat();
const hitLeewayKm = 2;
const openWaterLeewayKm = 20;
const missedAnswerDelay = 2000;
const launchInstruction = "Pull back to aim\nRelease to launch";
const desktopLaunch = matchMedia("(hover: hover) and (pointer: fine)");
const state = { started: false, startRegion: "", mode: "map", review: false, recall: false, region: "world", atlasRegion: "world", atlasQuery: "", atlasId: null };
const modes = [
  { id: "map", name: "Globe Launch", symbol: "globe", description: "Find the country on the globe." },
  { id: "flag", name: "Flag Match", symbol: "flag", description: "Name the country that flies the flag." }
];

let atlas;
let byId;
let regionGroups;
let subregionsById;
let map;
let launcher;
let timer;
let timerQuestion;
let round;
let gameFrame;
let zoomDismiss;
let advanceTimer;
let pickerOpen = false;

for (const element of document.querySelectorAll("[data-icon]")) {
  element.insertAdjacentHTML("afterbegin", icon(element.dataset.icon, 18));
}

const settings = setupSettings({
  trigger: document.querySelector("#settings-toggle"),
  onChange(updated) {
    syncQuestionTimer(updated.timed);
    syncGlobeControls();
    const next = screen.querySelector("#next-question");
    if (next) next.hidden = updated.autoAdvance;
    const distance = screen.querySelector("[data-distance-km]");
    if (distance) distance.textContent = formatDistance(Number(distance.dataset.distanceKm), updated.unit);
  },
  onOpen() {
    stopSounds();
    syncGameMusic();
    launcher?.disarm();
    timer?.pause();
    clearTimeout(advanceTimer);
  },
  onClose() {
    syncGameMusic();
    if (!pickerOpen && !screen.querySelector(".shot-active")) timer?.resume();
    scheduleAutoAdvance();
  }
});
for (const event of ["pointerdown", "pointerup", "click", "keydown"]) {
  document.addEventListener(event, unlockSound, { capture: true, passive: true });
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopSounds();
  syncGameMusic();
  scheduleAutoAdvance();
});
window.addEventListener("pagehide", () => {
  stopSounds();
  setMusicActive(false);
});
window.addEventListener("pageshow", syncGameMusic);

const symbols = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = value => String(value).replace(/[&<>"']/g, char => symbols[char]);
const flagUrl = id => `./flags/${id.toLowerCase()}.svg`;
const countryball = (id, className = "") => `<span class="countryball ${className}" aria-hidden="true" style="--flag:url('${flagUrl(id)}')"><span class="eyes"></span></span>`;
const currentPage = () => ["home", "atlas", "progress"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "play";
const currentQuestion = () => round?.questions[round.index];
const currentMode = () => modes.find(mode => mode.id === state.mode);

function syncGameMusic() {
  setMusicActive(state.started && currentPage() === "play" && Boolean(currentQuestion()) &&
    !pickerOpen && !settings.isOpen() && !document.hidden);
}

function playGameSound(name) {
  if (currentPage() === "play" && !pickerOpen && !settings.isOpen()) playSound(name);
}

function regionName(region) {
  if (Array.isArray(region)) return `${region.length} regions`;
  return region === "world" ? "Whole world" : subregionsById.get(region)?.name ?? region;
}

function regionBank(region) {
  if (Array.isArray(region)) return atlas.countries.filter(country => countryInRegion(country, region));
  const subregion = subregionsById.get(region);
  return subregion ? subregion.countries.map(id => byId.get(id)) : bankFor(atlas.countries, region);
}

function countryInRegion(country, region) {
  if (Array.isArray(region)) return region.some(group => countryInRegion(country, group));
  const subregion = subregionsById.get(region);
  return subregion ? subregion.countries.includes(country.id) : region === "world" || country.region === region;
}

function regionalMap(region) {
  if (Array.isArray(region)) {
    const frames = region.map(regionalMap);
    const source = frames[0].source;
    if (frames.some(frame => frame.source !== source)) return { source: atlas };
    if (frames.some(frame => !frame.bounds)) return { source };
    const edges = index => frames.map(frame => frame.bounds[index]);
    return { source, bounds: [Math.min(...edges(0)), Math.min(...edges(1)), Math.max(...edges(2)), Math.max(...edges(3))] };
  }
  const subregion = subregionsById.get(region);
  const continent = subregion?.continent ?? region;
  const source = continent === "Oceania" && atlas.pacific ? atlas.pacific : atlas;
  return { source, bounds: subregion?.bounds ?? source.regionBounds?.[continent] };
}

async function loadData(file) {
  const url = new URL(`./data/${file}`, import.meta.url);
  url.search = new URL(import.meta.url).search;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${file} request failed (${response.status})`);
  return response.json();
}

try {
  const [mapData, subregions, packs] = await Promise.all([loadData("atlas.json"), loadData("regions.json"), loadData("packs.json")]);
  atlas = mapData;
  byId = new Map(atlas.countries.map(country => [country.id, country]));
  regionGroups = [
    ...regions.map(region => ({ label: region, options: [{ id: region, name: `All of ${region}` }, ...subregions[region]] })),
    { label: "Study packs", options: packs }
  ];
  subregionsById = new Map([
    ...Object.entries(subregions).flatMap(([continent, groups]) => groups.map(group => [group.id, { ...group, continent }])),
    ...packs.map(group => [group.id, group])
  ]);
  render();
  window.addEventListener("hashchange", () => {
    stopSounds();
    render();
  });
} catch (error) {
  console.error(error);
  screen.innerHTML = `<section class="panel empty-panel"><h2>The atlas couldn’t load.</h2><p>Reload the page to try again.</p><button class="primary" type="button" id="retry">Reload</button></section>`;
  screen.querySelector("#retry").addEventListener("click", () => location.reload());
}

function startRound(reviewIds) {
  const mode = state.review ? "review" : state.mode;
  const questions = reviewIds
    ? createRound([...reviewIds].map(id => byId.get(id)), state.mode, progress)
    : createRound(regionBank(state.region), mode, progress, { recall: state.recall, reviewKind: state.mode });
  state.recall = false;
  round = { questions, index: 0, correct: 0, found: new Set(), missed: new Set() };
  prepareQuestion();
  render();
}

function prepareQuestion() {
  const question = currentQuestion();
  if (question?.kind === "flag") {
    const preferred = Array.isArray(state.region)
      ? regionBank(state.region).map(country => country.id)
      : subregionsById.get(state.region)?.countries;
    question.options = flagChoices(byId.get(question.id), atlas.countries, preferred);
  }
}

function nextQuestion(question) {
  if (currentQuestion() !== question || !question?.result) return;
  round.index++;
  prepareQuestion();
  if (!currentQuestion()) playGameSound("complete");
  render();
  if (question.result.aimView && currentQuestion()?.kind === "map") {
    map.restoreAimView(question.result.aimView);
  }
  screen.querySelector("#question-title")?.focus({ preventScroll: true });
}

function canAutoAdvance() {
  return currentPage() === "play" && settings.current().autoAdvance && !document.hidden && !pickerOpen && !settings.isOpen();
}

function scheduleAutoAdvance() {
  clearTimeout(advanceTimer);
  if (!canAutoAdvance()) return;
  const question = currentQuestion();
  if (!question?.result) return;
  advanceTimer = setTimeout(() => {
    if (canAutoAdvance()) nextQuestion(question);
  }, question.result.correct ? 0 : missedAnswerDelay);
}

function answer(id, { shot = false, timedOut = false, miss = null } = {}) {
  const question = currentQuestion();
  if (!question || question.result || question.hidden?.has(id) || question.rejected?.has(id)) return;
  if (!shot && !timedOut && timer?.pause() <= 0) return answer(null, { timedOut: true });
  const correct = id === question.id;
  const assisted = Boolean(question.hinted);
  const aimView = question.kind === "map" ? map?.getAimView() : undefined;
  const missedBefore = round.missed.has(question.id);
  const { keepGuessing } = settings.current();
  if (!correct || assisted) round.missed.add(question.id);
  if (correct && !assisted) {
    if (!missedBefore) round.correct++;
    if (shot) round.found.add(id);
  }
  if (correct || !missedBefore) recordAnswer(progress, question, correct, { assisted, retry: missedBefore });
  const advanceNow = correct && canAutoAdvance();
  const finishingRound = advanceNow && round.index === round.questions.length - 1;
  if (question.kind === "flag" && id && !finishingRound) playGameSound(correct ? "correct" : "wrong");
  if (keepGuessing && !correct && (shot || id || timedOut)) {
    question.attempt = { km: miss?.km, timedOut };
    if (timedOut) question.clockExpired = true;
    if (question.kind === "flag" && id) (question.rejected ??= new Set()).add(id);
    render();
    if (aimView) map.restoreAimView(aimView);
    if (!settings.isOpen()) screen.querySelector(".attempt-feedback")?.focus({ preventScroll: true });
    return;
  }
  question.result = { id, correct, shot, timedOut, miss, assisted, aimView, reveal: !keepGuessing };
  if (advanceNow) {
    nextQuestion(question);
    return;
  }
  render();
  if (!settings.isOpen()) {
    const focus = settings.current().autoAdvance ? ".result-message" : "#next-question";
    screen.querySelector(focus)?.focus({ preventScroll: true });
  }
}

function showHint() {
  const question = currentQuestion();
  if (!question || question.hinted || question.result) return;
  if (timer?.timeLeft() <= 0) return answer(null, { timedOut: true });
  question.hinted = true;
  if (question.kind === "flag") {
    const distractors = question.options.filter(option => option.id !== question.id);
    question.hidden = new Set(distractors.slice(1).map(option => option.id));
  }
  render();
  if (question.kind === "map") {
    const country = byId.get(question.id);
    map.focus(question.id, country.marker || state.region !== "world");
    screen.querySelector(".map-stage")?.focus({ preventScroll: true });
  } else {
    screen.querySelector(".flag-option:not([disabled])")?.focus({ preventScroll: true });
  }
}

function stopQuestionTimer() {
  if (!timer) return;
  timerQuestion.remaining = timer.timeLeft();
  timer.destroy();
  timer = null;
  timerQuestion = null;
}

function syncQuestionTimer(timed) {
  const host = screen.querySelector("#question-timer");
  if (!host) return;
  const question = currentQuestion();
  timed &&= !question.clockExpired;
  host.hidden = !timed;
  if (!timed) {
    stopQuestionTimer();
    delete question.remaining;
  } else if (!timer) {
    timerQuestion = question;
    timer = mountQuestionTimer({
      host,
      remaining: question.remaining,
      paused: pickerOpen || settings.isOpen() || Boolean(screen.querySelector(".shot-active")),
      onExpire() {
        if (currentQuestion() === question) answer(null, { timedOut: true });
      }
    });
  }
}

function render() {
  clearTimeout(advanceTimer);
  clearTimeout(zoomDismiss);
  stopQuestionTimer();
  launcher?.destroy();
  launcher = null;
  map?.destroy();
  map = null;
  const page = currentPage();
  const intro = page === "home" || page === "play" && !state.started;
  document.body.dataset.page = page;
  document.body.dataset.playState = intro ? "intro" : page === "play" ? "arena" : "";
  document.querySelector("#streak-value").textContent = progress.streak;
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (link.dataset.nav === (intro ? "play" : page)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (intro) renderIntro();
  else if (page === "play") renderPlay();
  else if (page === "atlas") renderAtlas();
  else renderProgress();
  syncGameMusic();
}

function regionOptionValue(region) {
  return Array.isArray(region) ? "selected-regions" : region;
}

function pickerButton(id, label, value, display, symbol) {
  return `<button class="picker-trigger" type="button" id="${id}" value="${escape(value)}"
    data-picker-label="${escape(label)}" aria-label="${escape(`${label}, ${display}`)}" aria-haspopup="dialog">
    ${icon(symbol, 17)}<span class="picker-value">${escape(display)}</span>${icon("chevron", 16)}
  </button>`;
}

function updatePicker(button, value, display) {
  button.value = value;
  button.querySelector(".picker-value").textContent = display;
  button.setAttribute("aria-label", `${button.dataset.pickerLabel}, ${display}`);
}

function openPicker(button, choose, options, onSelect) {
  pickerOpen = true;
  stopSounds();
  syncGameMusic();
  launcher?.disarm();
  timer?.pause();
  clearTimeout(advanceTimer);
  choose({
    ...options,
    opener: button,
    onClose(value) {
      pickerOpen = false;
      if (value !== null && button.isConnected) onSelect(value);
      syncGameMusic();
      if (!settings.isOpen() && !screen.querySelector(".shot-active")) timer?.resume();
      scheduleAutoAdvance();
    }
  });
}

function regionPicker(id, selected, label) {
  return pickerButton(id, label, regionOptionValue(selected), selected ? regionName(selected) : "Choose a region…", "globe");
}

function connectRegionPicker(button, selected, onSelect) {
  button.addEventListener("click", () => {
    openPicker(button, chooseRegions, {
      groups: regionGroups,
      selected,
      countCountries: ids => regionBank(ids).length
    }, region => {
      const sameMix = Array.isArray(region) && Array.isArray(selected)
        && region.length === selected.length && region.every(id => selected.includes(id));
      if (region === selected || sameMix) return;
      selected = region;
      updatePicker(button, regionOptionValue(region), regionName(region));
      onSelect(region);
    });
  });
}

function modePicker(id) {
  const mode = currentMode();
  return pickerButton(id, "Game mode", mode.id, mode.name, "play");
}

function connectModePicker(button, onSelect) {
  button.addEventListener("click", () => {
    openPicker(button, chooseOption, {
      title: "Choose a game mode",
      groups: [{ options: modes }],
      selected: button.value
    }, id => {
      if (id === button.value) return;
      updatePicker(button, id, modes.find(mode => mode.id === id).name);
      onSelect?.(id);
    });
  });
}

function renderIntro() {
  const showGuide = !progress.globeIntroSeen;
  screen.innerHTML = `<section class="cartoon-intro${showGuide ? " intro-first" : ""}" aria-labelledby="intro-title">
    <div class="intro-world-art" aria-hidden="true">
      <div class="intro-orbit"></div>
      <div class="title-world"></div>
      <span class="earth-eyes"><i></i><i></i></span>
      ${countryball("PL", "intro-ball intro-ball-pl")}
      ${countryball("BR", "intro-ball intro-ball-br")}
      ${countryball("JP", "intro-ball intro-ball-jp")}
      <span class="intro-star intro-star-one">✦</span>
      <span class="intro-star intro-star-two">✧</span>
      <span class="intro-star intro-star-three">✦</span>
    </div>
    <div class="intro-copy">
      <h1 id="intro-title">World<span>ball!</span></h1>
      <p class="intro-lede">195 countryballs. Can you send them all home?</p>
      <form class="start-round" id="start-round">
        <div class="start-options">
          <div class="start-option">
            <label for="start-mode">Game mode</label>
            ${modePicker("start-mode")}
          </div>
          <div class="start-option">
            <div class="start-region-heading">
              <label for="start-region">Region</label>
              <span id="start-region-count" aria-live="polite"></span>
            </div>
            ${regionPicker("start-region", state.startRegion, "Region")}
          </div>
        </div>
        ${showGuide ? `<ol class="intro-instructions">
          <li><i>${icon("globe", 24)}</i><div><strong>Explore the globe.</strong> Drag or scroll to spin. Pinch to zoom, or tap the globe for zoom buttons.</div></li>
          <li><i>${icon("pin", 24)}</i><div><strong>Send the ball home.</strong> Pull back the ball and release when the dotted ring is on the country.</div></li>
          <li><i>${icon("flag", 24)}</i><div><strong>Try Flag Match.</strong> Pick the country that flies the flag.</div></li>
        </ol>
        <p class="intro-timer-note">For unlimited time, choose <strong>Untimed</strong> under <strong>Question timer</strong> in Settings.</p>` : ""}
        <button class="start-game" id="start-game" type="submit" disabled>${icon("play", 23)} Let’s play!</button>
      </form>
    </div>
  </section>`;
  map = mountGlobe(screen.querySelector(".title-world"), atlas, { initial: [-26, 13, .9], enabled: false });
  const form = screen.querySelector("#start-round");
  const mode = form.querySelector("#start-mode");
  const region = form.querySelector("#start-region");
  const button = form.querySelector("#start-game");
  const regionCount = form.querySelector("#start-region-count");
  function updateChoice() {
    button.disabled = !state.startRegion;
    const count = state.startRegion ? regionBank(state.startRegion).length : 0;
    regionCount.textContent = count ? `${count} ${count === 1 ? "country" : "countries"}` : "";
  }
  connectModePicker(mode);
  connectRegionPicker(region, state.startRegion, selected => {
    state.startRegion = selected;
    updateChoice();
  });
  updateChoice();
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!state.startRegion) return;
    state.mode = mode.value;
    state.review = false;
    state.region = state.startRegion;
    progress.globeIntroSeen = true;
    state.started = true;
    saveProgress(progress);
    if (currentPage() === "home") history.replaceState(history.state, "", "#play");
    startRound();
    screen.querySelector("#question-title")?.focus({ preventScroll: true });
  });
}

function playControls() {
  return `<div class="play-controls">
    ${modePicker("play-mode")}
    ${regionPicker("play-region", state.region, "Play region")}
  </div>`;
}

function renderPlay() {
  const mode = currentMode();
  const question = currentQuestion();
  screen.innerHTML = `<section class="arcade-game ${question?.kind === "map" ? "arcade-map" : "arcade-card"}" aria-label="${mode.name}${state.review ? " review" : ""}">
      <header class="arcade-hud">
        ${playControls()}
        ${round.questions.length ? `<div class="quiz-hud">
          <div class="round-progress"><span>${question ? `${state.review ? "Review" : "Question"} ${round.index + 1}` : "Complete"}</span>
            <div class="meter" role="progressbar" aria-label="Questions completed" aria-valuemin="0" aria-valuemax="${round.questions.length}" aria-valuenow="${round.index + Number(Boolean(question?.result))}"><span style="width:${(round.index + Number(Boolean(question?.result))) / round.questions.length * 100}%"></span></div></div>
          <div class="round-score" title="Correct on the first try without hints" aria-label="${round.correct} out of ${round.questions.length} correct on the first try without hints">${round.correct} / ${round.questions.length} <small>correct</small></div>
        </div>` : ""}
      </header>
      ${question ? questionMarkup(question) : roundMarkup()}
  </section>`;
  connectModePicker(screen.querySelector("#play-mode"), id => {
    state.mode = id;
    state.review = false;
    startRound();
    screen.querySelector("#play-mode").focus({ preventScroll: true });
  });
  connectRegionPicker(screen.querySelector("#play-region"), state.region, region => {
    state.region = region;
    startRound();
    screen.querySelector("#play-region").focus();
  });
  screen.querySelector("#skip")?.addEventListener("click", () => answer(null));
  screen.querySelector("#hint")?.addEventListener("click", showHint);
  screen.querySelector("#next-question")?.addEventListener("click", () => nextQuestion(question));
  screen.querySelector("#review-round-misses")?.addEventListener("click", () => {
    state.review = true;
    startRound(round.missed);
    screen.querySelector("#question-title")?.focus({ preventScroll: true });
  });
  screen.querySelector("#restart")?.addEventListener("click", () => {
    state.review = false;
    startRound();
    screen.querySelector("#question-title")?.focus({ preventScroll: true });
  });
  if (!question) return;
  syncQuestionTimer(settings.current().timed);
  if (question.kind === "map") mountPlayMap(question);
  scheduleAutoAdvance();
  for (const option of screen.querySelectorAll("[data-option]")) {
    option.addEventListener("click", () => answer(option.dataset.option));
  }
  const flatButton = screen.querySelector("#flat-flag");
  flatButton?.addEventListener("click", () => {
    const flat = screen.querySelector(".flat-flag");
    question.flatFlag = !question.flatFlag;
    flat.hidden = !question.flatFlag;
    flatButton.setAttribute("aria-expanded", String(question.flatFlag));
    flatButton.textContent = question.flatFlag ? "Hide flat flag" : "Show flat flag";
  });
}

function questionMarkup(question) {
  const country = byId.get(question.id);
  const isMap = question.kind === "map";
  return `<div class="quiz-body ${question.result ? "quiz-resolved" : ""}">
    <div class="prompt"><div>
      <h3 id="question-title" class="${isMap && country.name.length > 24 ? "long-country" : ""}" tabindex="-1">${isMap ? `Find <em>${escape(country.name)}</em>` : "Whose flag is this?"}</h3>
      <p>${isMap ? escape(regionName(state.region)) : "Match the countryball to its country."}</p>
    </div>${question.result ? "" : `<div id="question-timer" class="question-timer"></div>`}</div>
    ${isMap ? launchMarkup(question, country) : flagMarkup(question)}
    ${question.result ? feedback(question) : `<div class="quiz-actions">
      <button class="subtle" type="button" id="skip">Skip</button>
      ${question.attempt ? attemptFeedback(question.attempt) : ""}
      <button class="secondary" type="button" id="hint" ${question.hinted ? "disabled" : ""}>${icon("bulb", 19)} ${question.hinted ? "Hint shown" : "Hint"}</button>
    </div>`}
  </div>`;
}

function slingshotArt(desktop) {
  if (!desktop) return `<svg class="launch-fork launch-fork-mobile" width="76" height="62" viewBox="0 0 76 62" fill="none" aria-hidden="true">
    <path d="M5 45c17 12 47 14 65 1M18 17c-1 13 5 27 17 34l-2 7 10 1 3-9c8-7 14-22 13-34" stroke="#322c40" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M18 17c-1 13 5 27 17 34l-2 7 10 1 3-9c8-7 14-22 13-34" stroke="#c57e43" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="m12 18 11-2m32 0 10 1" stroke="#ffedab" stroke-width="4" stroke-linecap="round"/>
  </svg>`;

  return `<svg class="launch-fork launch-fork-desktop" width="76" height="62" viewBox="0 0 76 62" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="launch-wood" x1="10%" y1="0%" x2="90%" y2="85%">
        <stop stop-color="#ffdd91"/><stop offset=".53" stop-color="#d17c49"/><stop offset="1" stop-color="#8b4639"/>
      </linearGradient>
    </defs>
    <path d="M10 12q5-8 13-3c-.8 10 1.4 17 9 24l6 4c10-6 16-15 17-27q6-5 13 0c.4 20-12 31-23 38l2 7q.4 5-6 5l-10-.5q-4-.4-3-5l1-7C15 39 8 26 10 12Z"
      fill="url(#launch-wood)" stroke="#1c2338" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M13 13c-2 10 3 23 14 29m30-17c-3 6-7 12-14 16m20-29c-.2 11-3 18-8 24"
      stroke="#884739" stroke-opacity=".75" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M14 12c-.9 8 2 14 5 18m3 4 4 4m24-8c6-5 9-11 10-18m-4 23-4 5"
      stroke="#ffe3a3" stroke-width="1.2" stroke-linecap="round"/>
    <path d="M29 46q7 2 16-.7l2 10q.6 5-7 5l-8-.4q-6-.1-4-5Z"
      fill="#326576" stroke="#20283c" stroke-width="1.9" stroke-linejoin="round"/>
    <path d="m29 49 15-1.7m-15 5 16-1.5m-17 5 17-1.2m-15 4 13-.9"
      stroke="#9accbe" stroke-opacity=".78" stroke-width="1.2" stroke-linecap="round"/>
    <path class="launch-rest-band" d="M18 17q19 14 43 0" stroke="#563340" stroke-width="4.3" stroke-linecap="round"/>
    <path d="m11 14 13 1.5m31 .3 13-2m-56 4.8 11 1.3m32 .4 12-2"
      stroke="#f6c778" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="18" cy="17" r="1.6" fill="#fff3c9"/><circle cx="61" cy="17" r="1.6" fill="#fff3c9"/>
  </svg>`;
}

function idleLaunchStatus(direct) {
  if (progress.globeControlsSeen) return "";
  return direct ? "Pick a country" : launchInstruction;
}

function launchMarkup(question, country) {
  const resolved = Boolean(question.result);
  const controls = settings.current().controls;
  const direct = controls === "pick";
  const desktop = desktopLaunch.matches;
  return `<div class="launch-arena ${resolved ? "launch-resolved" : ""}" data-controls="${controls}" data-desktop="${desktop}" data-guide-seen="${Boolean(progress.globeControlsSeen)}">
    ${mapMarkup(globeInstructions(direct))}
    <div class="launch-deck">
      <span class="launch-label" aria-hidden="true">${icon("rotate", 16)} <span>Drag globe to spin</span></span>
      <div class="launch-cradle">
        ${slingshotArt(desktop)}
        <button class="launch-ball" type="button" id="launch-ball" aria-label="Arm countryball for ${escape(country.name)}" aria-pressed="false" aria-hidden="${direct}" ${resolved || direct ? "disabled" : ""}>${countryball(country.id, "launcher-ball")}</button>
      </div>
      <p class="launch-status" id="launch-status" role="status">${resolved ? (question.result.correct ? "Home!" : "Try another") : idleLaunchStatus(direct)}</p>
    </div>
    <div class="launch-cancel-zone" data-cancel-drop hidden aria-hidden="true">
      ${icon("close", 23)}
      <span class="launch-cancel-label"><strong>Release in ring to cancel</strong><small><kbd>Esc</kbd> also cancels</small></span>
    </div>
    <svg class="launch-overlay" aria-hidden="true"></svg>
  </div>`;
}

function globeInstructions(direct) {
  const aim = direct ? "Click or tap a country to select it." : "Pull back the ball and release to launch. Return to the ring around the slingshot and release to cancel. Escape and right-click also cancel. Select the ball and then the country to launch with two taps or clicks.";
  return `Interactive globe. Drag or scroll to spin. Pinch, use the zoom buttons, or press plus and minus to zoom. ${aim} Use the arrow keys and Enter to select at the crosshair.`;
}

function mapMarkup(description) {
  return `<div class="map-stage" tabindex="0" role="group" aria-label="${escape(description)}">
    <div class="map-crosshair" aria-hidden="true">+</div>
    <div class="compass" aria-hidden="true"><span>N</span><svg width="31" height="34" viewBox="0 0 31 34" fill="none"><path d="M15 2l5 12 9 3-10 4-4 11-4-12-9-3 9-4Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="m15 2 .1 15H2l9-4Zm.1 15 4 4-4.1 11Z" fill="currentColor"/></svg></div>
    <div class="zoom-controls" aria-label="Map controls">
      <button type="button" data-zoom="in" aria-label="Zoom in">${icon("plus", 20)}</button>
      <button type="button" data-zoom="out" aria-label="Zoom out">${icon("minus", 20)}</button>
      <button type="button" data-zoom="reset" aria-label="Reset map view">${icon("fit", 19)}</button>
    </div>
  </div>`;
}

function syncGlobeControls() {
  const arena = screen.querySelector(".launch-arena:not(.launch-resolved)");
  if (!arena) return;
  const controls = settings.current().controls;
  if (arena.dataset.controls === controls) return;
  const direct = controls === "pick";
  launcher?.disarm();
  arena.dataset.controls = controls;
  const tray = arena.querySelector("#launch-ball");
  tray.disabled = direct;
  tray.setAttribute("aria-hidden", String(direct));
  arena.querySelector("#launch-status").textContent = idleLaunchStatus(direct);
  arena.querySelector(".map-stage").setAttribute("aria-label", globeInstructions(direct));
}

function mountPlayMap(question) {
  const country = byId.get(question.id);
  const result = question.result;
  const stage = screen.querySelector(".map-stage");
  const arena = screen.querySelector(".launch-arena");
  map = mountGlobe(stage, atlas, {
    initial: gameFrame,
    desktop: arena.dataset.desktop === "true",
    onFrame(frame) {
      gameFrame = frame;
      launcher?.refreshAim();
    },
    onInteraction() {
      if (!stage.dataset.showZoom) stage.dataset.showZoom = "true";
      clearTimeout(zoomDismiss);
      zoomDismiss = setTimeout(() => { delete stage.dataset.showZoom; }, 2100);
    },
    onPick(x, y, keyboard) {
      launcher?.shoot(x, y, { direct: keyboard || arena.dataset.controls === "pick" });
    },
    enabled: !result,
    selection: {
      target: question.id,
      correct: result?.correct || result?.reveal ? question.id : null,
      wrong: result?.id,
      hint: question.hinted ? country.id : null
    }
  });
  for (const id of round.found) map.showFlag(id);
  if (result) {
    if (result.correct) {
      if (result.shot && result.assisted) map.showFlag(country.id);
      map.restoreAimView(result.aimView);
    } else if (result.miss) map.showMiss(result.miss, result.aimView);
    else {
      map.restoreAimView(result.aimView);
      if (result.reveal) map.reveal(country.id);
    }
  }
  // Paint the new canvas before the question swap reaches the screen.
  map.flush();
  if (result) return;

  const notice = screen.querySelector("#launch-status");
  const actions = [...screen.querySelectorAll("#skip, #hint, #play-mode, #play-region")];
  const idleStatus = () => idleLaunchStatus(arena.dataset.controls === "pick");
  launcher = mountLauncher({
    arena,
    tray: screen.querySelector("#launch-ball"),
    overlay: screen.querySelector(".launch-overlay"),
    canAim: (x, y) => map.canAim(x, y),
    impactOutline: id => map.countryOutline(id),
    onAim(x, y, pointerX, pointerY) {
      if (x === null) map.setAimHighlight(null);
      else map.setAimHighlight(map.hitTest(x, y), x, y, pointerX, pointerY);
    },
    onCancelAim() {
      map.restoreAimView();
      notice.textContent = idleStatus();
    },
    resolveTarget({ x, y }) {
      if (pickerOpen || settings.isOpen()) return { playable: false };
      const bounds = stage.getBoundingClientRect();
      if (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) return { playable: false };
      const point = map.coordinatesAt(x, y);
      if (!point) return { playable: false };
      if (timer?.pause() <= 0) {
        queueMicrotask(() => {
          if (currentQuestion() === question) answer(null, { timedOut: true });
        });
        return { playable: false };
      }
      const picked = map.hitTest(x, y);
      const inside = picked === country.id || map.containsPoint(country.id, point);
      const distance = inside ? null : distanceToCountry(country, point);
      const correct = inside || distance?.km <= hitLeewayKm
        || (distance?.km <= openWaterLeewayKm && !picked && !map.isContextLand(point));
      map.setLocked(true);
      arena.classList.add("shot-active");
      for (const button of actions) button.disabled = true;
      return {
        playable: true,
        correct,
        id: correct ? country.id : picked,
        impact: correct ? distance?.destination ?? point : null,
        miss: correct ? null : distance,
        palette: correct ? map.flagPaintColors(country.id) : undefined
      };
    },
    onLaunch() {
      if (!progress.globeControlsSeen) {
        progress.globeControlsSeen = true;
        arena.dataset.guideSeen = "true";
        saveProgress(progress);
      }
      notice.textContent = idleStatus();
      playGameSound("launch");
    },
    onImpact(result) {
      playGameSound(result.correct ? "hit" : "miss");
      if (result.correct) {
        const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 185;
        map.showFlag(country.id, result.impact, duration);
      }
    },
    onFinish(result) { answer(result.id, { shot: true, miss: result.miss }); },
    onArmChange(armed) {
      arena.classList.toggle("is-armed", armed);
      notice.textContent = armed ? "Choose a spot on the globe" : idleStatus();
    },
    onNotice() { notice.textContent = "Aim inside the globe"; }
  });
}

function formatDistance(km, unit) {
  const value = unit === "mi" ? km / 1.609344 : km;
  return value > 0 && value < 1 ? `Under 1 ${unit}` : `${numbers.format(Math.round(value))} ${unit}`;
}

function attemptFeedback({ km, timedOut }) {
  const message = timedOut ? "Time’s up. Keep guessing."
    : km === undefined ? "Try another answer."
    : `<strong data-distance-km="${km}">${formatDistance(km, settings.current().unit)}</strong> away. Try again.`;
  return `<div class="attempt-feedback" role="status" tabindex="-1">${message}</div>`;
}

function flagMarkup(question) {
  return `<div class="flag-stage">
    <div class="flag-display">
      ${countryball(question.id, "featured-ball")}
      <img class="flat-flag" id="flat-flag-image" src="${flagUrl(question.id)}" alt="Same flag shown as a rectangle" ${question.flatFlag ? "" : "hidden"}>
      <button class="subtle flat-toggle" type="button" id="flat-flag" aria-controls="flat-flag-image" aria-expanded="${Boolean(question.flatFlag)}">${question.flatFlag ? "Hide flat flag" : "Show flat flag"}</button>
    </div>
    <div class="flag-answers">${question.options.map(option => {
      const rejected = question.rejected?.has(option.id);
      const className = (question.result?.correct || question.result?.reveal) && option.id === question.id ? "correct"
        : rejected || option.id === question.result?.id ? "wrong" : "";
      return `<button type="button" class="flag-option ${className}" data-option="${option.id}" ${question.result || rejected || question.hidden?.has(option.id) ? "disabled" : ""} ${question.hidden?.has(option.id) ? "hidden" : ""}>
        ${escape(option.name)}${className ? icon(className === "correct" ? "check" : "close", 19) : ""}</button>`;
    }).join("")}</div>
  </div>`;
}

function feedback(question) {
  const country = byId.get(question.id);
  const { correct, id, shot, timedOut, miss, assisted, reveal } = question.result;
  const heading = correct ? (assisted ? "Solved with a hint" : shot ? "Right on target!" : "You got it!") : timedOut ? "Time’s up" : id ? `You picked ${byId.get(id).name}.` : shot ? "Missed the country." : "Skipped for review.";
  const message = correct ? country.name : reveal ? `The answer is ${country.name}.` : "You can review it after the round.";
  return `<div class="quiz-actions result ${correct ? "result-right" : "result-wrong"}">
    <div class="result-message" role="status" tabindex="-1">
      <span class="result-icon">${icon(correct ? "check" : "pin", 19)}</span>
      <div><strong>${escape(heading)}</strong><small>${escape(message)}${miss ? ` <span data-distance-km="${miss.km}">${formatDistance(miss.km, settings.current().unit)}</span> away.` : ""}</small></div>
    </div>
    <button class="primary" type="button" id="next-question" ${settings.current().autoAdvance ? "hidden" : ""}>${round.index + 1 === round.questions.length ? "See results" : "Next question"}</button>
  </div>`;
}

function roundMarkup() {
  const played = round.questions.length;
  const emptyTitle = state.region === "world" ? "Your review list is clear" : `No misses in ${regionName(state.region)}`;
  const restartLabel = state.review ? `Back to ${currentMode().name}` : "Play another round";
  return `<div class="empty-panel">
    <span class="round-trophy">${icon(played ? "award" : "book", 39)}</span>
    <h3 id="question-title" tabindex="-1">${played ? "Round complete!" : escape(emptyTitle)}</h3>
    <p>${played ? `${round.correct} / ${played} correct on the first try without hints.` : "Missed questions appear here for extra practice."}</p>
    ${round.missed.size ? `<button class="primary" type="button" id="review-round-misses">Review misses (${round.missed.size})</button>` : ""}
    <button class="primary" type="button" id="restart">${restartLabel}</button>
  </div>`;
}

function searchKey(value) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

function renderAtlas() {
  screen.innerHTML = `<section class="page-heading"><h1>World atlas</h1><p>Pick a country to see where it is and meet its countryball.</p></section>
    <div class="atlas-layout">
      <section class="panel atlas-countries" aria-label="Country directory">
        <label class="search-box">${icon("search", 20)} <input type="search" id="atlas-search" placeholder="Search countries…" aria-label="Search countries" value="${escape(state.atlasQuery)}"></label>
        ${regionPicker("atlas-region", state.atlasRegion, "Atlas region")}
        <p class="list-count" id="list-count" role="status"></p>
        <div class="country-list"></div>
      </section>
      <section class="panel atlas-detail" aria-label="Atlas map">
        <div id="atlas-country"></div>
        ${mapMarkup("World atlas map. Drag or scroll to pan. Pinch or use the zoom buttons to zoom. Select a country to explore.")}
      </section>
    </div>`;
  const { source, bounds } = regionalMap(state.atlasRegion);
  map = mountMap(screen.querySelector(".map-stage"), source, {
    bounds,
    onSelect: id => showAtlasCountry(id)
  });
  screen.querySelector("#atlas-search").addEventListener("input", event => {
    state.atlasQuery = event.target.value;
    renderCountryList();
  });
  connectRegionPicker(screen.querySelector("#atlas-region"), state.atlasRegion, region => {
    state.atlasRegion = region;
    if (state.atlasId && !countryInRegion(byId.get(state.atlasId), state.atlasRegion)) {
      state.atlasId = null;
    }
    render();
    screen.querySelector("#atlas-region").focus();
  });
  showAtlasCountry(state.atlasId);
}

function renderCountryList() {
  const query = searchKey(state.atlasQuery);
  const countries = regionBank(state.atlasRegion)
    .filter(country => [country.name, country.id, ...(country.aliases ?? [])].some(name => searchKey(name).includes(query)))
    .sort((a, b) => a.name.localeCompare(b.name));
  screen.querySelector("#list-count").textContent = `${countries.length} ${countries.length === 1 ? "country" : "countries"}`;
  const list = screen.querySelector(".country-list");
  list.innerHTML = countries.map(country => `<button class="country-row" type="button" data-atlas-id="${country.id}" aria-pressed="${country.id === state.atlasId}">
    ${countryball(country.id, "mini-ball")} <span>${escape(country.name)}</span>
    ${studied(progress, country.id) ? icon("check", 16) : ""}
  </button>`).join("") || `<p class="no-matches">No countries match your search.</p>`;
  for (const button of list.querySelectorAll("[data-atlas-id]")) {
    button.addEventListener("click", () => showAtlasCountry(button.dataset.atlasId, { keepFocus: true }));
  }
}

function showAtlasCountry(id, { keepFocus = false } = {}) {
  const country = byId.get(id);
  if (country && Array.isArray(state.atlasRegion) && !countryInRegion(country, state.atlasRegion)) return;
  state.atlasId = id;
  if (country && !countryInRegion(country, state.atlasRegion)) {
    state.atlasRegion = country.region;
    render();
    return;
  }
  screen.querySelector("#atlas-country").innerHTML = country
    ? `<div class="atlas-country-title">${countryball(country.id, "atlas-ball")}<div><h2>${escape(country.name)}</h2><p>${escape(country.region)}</p></div></div>`
    : `<div class="atlas-country-title">${icon("globe", 34)}<div><h2>${escape(regionName(state.atlasRegion))}</h2><p>Select a country on the map or in the list.</p></div></div>`;
  if (country) {
    map.focus(id, country.marker || subregionsById.has(state.atlasRegion));
    map.locate(id);
  }
  const list = screen.querySelector(".country-list");
  const scroll = list.scrollTop;
  renderCountryList();
  list.scrollTop = scroll;
  if (keepFocus) list.querySelector(`[data-atlas-id="${id}"]`)?.focus({ preventScroll: true });
}

function renderProgress() {
  const total = atlas.countries.length;
  const learned = atlas.countries.filter(country => studied(progress, country.id)).length;
  const complete = atlas.countries.filter(country => mastered(progress, country.id)).length;
  const { due, nextDue } = practiceSummary(atlas.countries, progress);
  const missed = modes.map(mode => ({ ...mode, count: reviewBank(atlas.countries, progress, { kind: mode.id }).length }));
  screen.innerHTML = `<section class="page-heading"><h1>Your passport</h1><p>Recall both the location and flag without hints on three separate reviews to master a country.</p></section>
    <div class="stats-grid">
      ${[
        ["pin", learned, `Countries started out of ${total}`],
        ["award", complete, `Countries mastered out of ${total}`],
        ["flame", progress.bestStreak, "Best answer streak"],
        ["globe", numbers.format(progress.answers), "Questions answered"]
      ].map(([symbol, number, label]) => `<div class="panel stat"><span class="mode-icon">${icon(symbol, 22)}</span><b>${number}</b><p>${label}</p></div>`).join("")}
    </div>
    <section class="panel region-progress">
      <h2>By region</h2>
      <div class="region-grid">
      ${regions.map(region => {
        const countries = bankFor(atlas.countries, region);
        const count = countries.filter(country => studied(progress, country.id)).length;
        return `<div class="region-stat"><div><strong>${region}</strong><span>${count} / ${countries.length}</span></div><div class="meter" role="progressbar" aria-label="${region} countries learned" aria-valuenow="${count}" aria-valuemin="0" aria-valuemax="${countries.length}"><span style="width:${100 * count / countries.length}%"></span></div></div>`;
      }).join("")}
      </div>
    </section>
    <section class="panel review-card">
      <div><h2>Recall practice</h2><p>${due ? `${due} ${due === 1 ? "question is" : "questions are"} ready to revisit.` : nextDue ? `Next review ${escape(new Date(nextDue).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }))}.` : "Answer a few questions to start your review schedule."}</p></div>
      <button class="primary" type="button" id="practice-now">Start practice</button>
    </section>
    <section class="panel review-card">
      <div><h2>Review misses</h2><p>${missed.some(mode => mode.count) ? "Choose which skill to review." : "Missed questions will appear here."}</p></div>
      <div class="review-actions">${missed.filter(mode => mode.count).map(mode => `<button class="primary" type="button" data-review-kind="${mode.id}">
        Review ${mode.id === "map" ? "locations" : "flags"} (${mode.count})
      </button>`).join("")}</div>
    </section>`;
  for (const button of screen.querySelectorAll("[data-review-kind]")) {
    button.addEventListener("click", () => {
      state.mode = button.dataset.reviewKind;
      state.review = true;
      state.recall = false;
      state.region = "world";
      location.hash = "play";
      if (state.started) startRound();
    });
  }
  screen.querySelector("#practice-now").addEventListener("click", () => {
    state.review = false;
    state.recall = true;
    location.hash = "play";
    if (state.started) startRound();
  });
}
