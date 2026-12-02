"use strict";

const app = document.querySelector("#app");
const storageKey = "worldball.expeditions.v1";
const sessionKey = "worldball.expeditions.active.v1";
const tutorialKey = "worldball.expeditions.tutorial.v1";
const mapRegionNames = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"];
const regionTints = ["#ffd28d", "#ffb2a0", "#d8bcff", "#a1e0c8", "#c7d693", "#9fd7fa"];
const compassMarks = [
  '<path d="M12 2v4M22 12h-4M12 22v-4M2 12h4M15.5 8.5 13.6 13.6l-5.1 1.9 1.9-5.1Z"/>',
  '<path d="M3 18 9 7l4 6 3-5 5 10ZM13 13l2 3"/>',
  '<path d="M4 10 12 4l8 6M6 10v9m4-9v9m4-9v9m4-9v9M4 20h16M5 10h14"/>',
  '<path d="M3 18 10 7l2 4 2-2 7 9ZM8.5 9.5l2 2 1.5-.5"/>',
  '<path d="M3 19h18M5 19l2-8 3 4 2-10 3 7 2-2 2 9"/>',
  '<path d="M3 9c2 0 2 2 4 2s3-2 5-2 3 2 5 2 2-2 4-2M3 15c2 0 2 2 4 2s3-2 5-2 3 2 5 2 2-2 4-2"/>',
];
const icons = {
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>',
  passport: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="11" r="3"/><path d="M9 16h6m-3-8c1.2 1 1.2 5 0 6m0-6c-1.2 1-1.2 5 0 6M9 11h6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16"/>',
  flag: '<path d="M5 21V4m0 1c4-4 8 3 14-1v11c-6 4-10-3-14 1"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  mixed: '<path d="M4 6c9 1 7 11 16 12M4 18c9-1 7-11 16-12m-4 0 4 0m-4 12 4 0"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="18" r="1"/>',
};

let atlas;
let countries;
let byId;
let subregions;
let byRegion;
let progress = readStorage(storageKey, {});
let expedition = readStorage(sessionKey, null);
let tutorialSeen = readStorage(tutorialKey, false);
let renderedRoute = "";
let unmountGlobe;

function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current expedition remains available while the app stays open.
  }
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character]));
}

function icon(name, size = 22) {
  const paths = icons[name] ?? name;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

function flagPath(id) {
  return `../shared/flags/${id.toLowerCase()}.svg`;
}

function ball(id, className = "", mood = "excited") {
  return `<span class="ball ${className} ${mood}" aria-hidden="true">
    <span class="flag-skin"><img src="${flagPath(id)}" alt="" loading="lazy"></span><span class="eyes"><i></i><i></i></span>
  </span>`;
}

function shuffle(values) {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[target]] = [copy[target], copy[index]];
  }
  return copy;
}

function visited(countryId, mode) {
  return progress[countryId]?.[mode] === true;
}

function isStamped(countryId) {
  return visited(countryId, "map") && visited(countryId, "flag");
}

function routeNames(route) {
  const subdivision = byRegion.get(route);
  if (subdivision) {
    const ids = new Set(subdivision.countries);
    return countries.filter(country => ids.has(country.id));
  }
  return route === "World" ? countries : countries.filter(country => country.region === route);
}

function routeLabel(route) {
  return byRegion.get(route)?.name ?? route;
}

function linkFor(route, value) {
  return value ? `#${route}/${encodeURIComponent(value)}` : `#${route}`;
}

function getLocation() {
  const [section = "", argument = ""] = window.location.hash.slice(1).split("/");
  try {
    return [section || "home", decodeURIComponent(argument)];
  } catch {
    return ["home", ""];
  }
}

function frame(content, { tab, title, back, canSkip } = {}) {
  const backButton = back ? `<a class="toolbar-action" href="${back}" data-back aria-label="Back">${icon("back")}</a>` : "";
  const header = title
    ? `<p class="toolbar-label">${escapeHtml(title)}</p>`
    : `<a class="wordmark" href="#home">${icon("compass", 23)} Worldball</a>`;

  const navigation = tab ? `<nav class="tabs" aria-label="Main menu">
    <a class="tab" href="#home" ${tab === "home" ? 'aria-current="page"' : ""}>${icon("compass")}Expeditions</a>
    <a class="tab" href="#passport" ${tab === "passport" ? 'aria-current="page"' : ""}>${icon("passport")}Passport</a>
  </nav>` : "";

  const skipButton = canSkip ? '<button class="toolbar-skip" data-skip aria-label="Skip launch tutorial">Skip</button>' : "";
  return `<div class="shell"><header class="toolbar">${backButton}${header}${skipButton}</header><main id="screen" class="screen">${content}</main>${navigation}</div>`;
}

function resumeButton() {
  if (!expedition || expedition.index >= expedition.questions.length) return "";
  return '<a href="#play" class="button secondary resume-button">Resume current expedition</a>';
}

function renderHome() {
  const regionCards = mapRegionNames.map((region, index) => {
    const regionCountries = routeNames(region);
    const stamped = regionCountries.filter(country => isStamped(country.id)).length;
    return `<a href="${linkFor("region", region)}" class="region-card">
      <span class="icon-tile" style="--tint:${regionTints[index]}">${icon(compassMarks[index])}</span>
      <h3>${region}</h3><small>${stamped ? `${stamped}/${regionCountries.length} stamped` : `${regionCountries.length} countries`}</small>
    </a>`;
  }).join("");

  return frame(`
    <section class="hero">
      <div class="hero-art" aria-hidden="true">
        ${ball("pl", "mascot-large")}
      </div>
      <div class="hero-copy">
        <p class="eyebrow">Worldball expeditions</p>
        <h1>Pack your bags.</h1>
        <p class="body-copy">Find countries, meet their flagballs, and fill your passport with stamps.</p>
        <button class="button primary" data-start="map" data-region="World">${icon("compass", 19)} Launch into the globe</button>
      </div>
    </section>
    ${resumeButton()}
    <section class="section" aria-labelledby="regions-title">
      <div class="section-heading"><h2 id="regions-title">Choose a region</h2><small>${countries.length} countries</small></div>
      <div class="region-grid">${regionCards}</div>
    </section>
  `, { tab: "home" });
}

function renderRegion(region) {
  const regionCountries = routeNames(region);
  const stamped = regionCountries.filter(country => isStamped(country.id)).length;
  const subdivision = byRegion.get(region);
  const label = routeLabel(region);
  const children = subregions[region] ?? [];
  const modes = [
    ["map", "Globe Launch", "Fire flagballs onto their countries."],
    ["flag", "Flag identities", "Recognize countries by their flagballs."],
    ["mixed", "Mixed expedition", "Practice both skills on the same route."],
  ];

  const cards = modes.map(([mode, name, description]) => `<button class="button route-card" data-start="${mode}" data-region="${region}">
    <span class="icon-tile">${icon(mode)}</span><span><strong>${name}</strong><small>${description}</small></span>
  </button>`).join("");

  const subdivisionCards = children.map((child, index) => {
    const visited = child.countries.filter(isStamped).length;
    return `<a href="${linkFor("region", child.id)}" class="region-card">
      <span class="icon-tile" style="--tint:${regionTints[index % regionTints.length]}">${icon(compassMarks[index % compassMarks.length])}</span>
      <h3>${escapeHtml(child.name)}</h3><small>${visited ? `${visited}/${child.countries.length} stamped` : `${child.countries.length} countries`}</small>
    </a>`;
  }).join("");

  return frame(`
    <section class="region-intro">
      <p class="eyebrow">${subdivision ? escapeHtml(subdivision.parent) : "Regional expedition"}</p>
      <h1>${escapeHtml(label)}</h1>
      <p class="body-copy">${stamped} of ${regionCountries.length} country stamps earned.</p>
      <progress class="meter" value="${stamped}" max="${regionCountries.length}" aria-label="Country stamps earned"></progress>
    </section>
    <section class="section" aria-labelledby="choose-route">
      <div class="section-heading"><h2 id="choose-route">Pick your route</h2><small>${Math.min(5, regionCountries.length)} questions</small></div>
      <div class="route-list">${cards}</div>
    </section>
    ${subdivisionCards ? `<section class="section" aria-labelledby="focus-regions">
      <div class="section-heading"><h2 id="focus-regions">Focus regions</h2></div>
      <div class="region-grid">${subdivisionCards}</div>
    </section>` : ""}
  `, { title: label, back: subdivision ? linkFor("region", subdivision.parent) : "#home" });
}

function mapDataFor(region) {
  return region === "Oceania" && atlas.pacific ? atlas.pacific : atlas;
}

function geometryFor(country) {
  const data = mapDataFor(country.region);
  return data === atlas ? country : (data.countries.find(candidate => candidate.id === country.id) ?? country);
}

function flagOptions(target, region) {
  const similar = { MC: ["ID"], ID: ["MC"], TD: ["RO"], RO: ["TD"] };
  const other = country => country.id !== target.id && !similar[target.id]?.includes(country.id);
  const nearby = shuffle(routeNames(region === "World" ? target.region : region).filter(other));
  const nearbyIds = new Set(nearby.map(country => country.id));
  const extras = shuffle(routeNames(target.region).filter(country => other(country) && !nearbyIds.has(country.id)));
  return shuffle([target.id, ...[...nearby, ...extras].slice(0, 3).map(country => country.id)]);
}

function startExpedition(region, mode) {
  if (!tutorialSeen) {
    startTutorial(region, mode);
    return;
  }
  const pool = routeNames(region);
  const count = Math.min(5, pool.length);
  const modes = mode === "mixed"
    ? shuffle(["map", "flag", "map", "flag", Math.random() < .5 ? "map" : "flag"].slice(0, count))
    : Array(count).fill(mode);
  const drawn = new Set();
  const questions = modes.map(skill => {
    // An unanswered or missed skill stays near the front of the practice queue.
    const remaining = shuffle(pool).filter(country => !drawn.has(country.id));
    const country = remaining.find(candidate => !visited(candidate.id, skill)) ?? remaining[0];
    drawn.add(country.id);
    return { target: country.id, mode: skill, options: skill === "flag" ? flagOptions(country, region) : [], answer: null };
  });

  expedition = { region, mode, questions, index: 0, newStamps: 0 };
  writeStorage(sessionKey, expedition);
  enterPlay();
}

function enterPlay() {
  if (window.location.hash === "#play") renderRoute();
  else window.location.hash = "#play";
}

function startTutorial(nextRegion, nextMode) {
  tutorialSeen = true;
  writeStorage(tutorialKey, true);
  expedition = {
    region: "South America", mode: "map", index: 0, newStamps: 0, tutorial: true,
    nextRegion, nextMode,
    questions: [{ target: "BR", mode: "map", options: [], answer: null }],
  };
  writeStorage(sessionKey, expedition);
  enterPlay();
}

function mapViewBox(places, singleCountry) {
  const xs = places.map(place => place.anchor[0]);
  const ys = places.map(place => place.anchor[1]);
  let minX = Math.min(...xs);
  let minY = Math.min(...ys);
  let maxX = Math.max(...xs);
  let maxY = Math.max(...ys);

  if (singleCountry) {
    const [left, top, right, bottom] = singleCountry.bounds;
    minX = Math.max(minX - 65, Math.min(minX, left));
    minY = Math.max(minY - 50, Math.min(minY, top));
    maxX = Math.min(maxX + 65, Math.max(maxX, right));
    maxY = Math.min(maxY + 50, Math.max(maxY, bottom));
  }

  const width = Math.max(singleCountry ? 96 : 66, (maxX - minX) * 1.32);
  const height = Math.max(singleCountry ? 61 : 42, (maxY - minY) * 1.34);
  const cropWidth = Math.max(width, height * 1.56);
  const cropHeight = cropWidth / 1.56;
  return [(minX + maxX - cropWidth) / 2, (minY + maxY - cropHeight) / 2, cropWidth, cropHeight];
}

function renderMap(id) {
  const mainCountry = byId.get(id);
  const collection = mapDataFor(mainCountry.region);
  const country = geometryFor(mainCountry);
  const crop = mapViewBox([country], country);
  const radius = crop[2] * .026;
  const gridSpacing = crop[2] / 12;

  const context = collection.context.map(nearby => `<path class="map-context" d="${nearby.path}"/>`).join("");
  const land = collection.countries.map(other => `<path class="map-land ${other.id === id ? "map-selected" : ""}" d="${other.path}"/>`).join("");
  const [x, y] = country.anchor;
  const pin = `<g class="map-pin" data-state="correct" transform="translate(${x} ${y})"><circle r="${radius}"/></g>`;

  return `<div class="map-frame"><svg viewBox="${crop.join(" ")}" aria-label="Map highlighting ${escapeHtml(mainCountry.name)}" role="img">
    <defs><pattern id="map-pencil-grid" width="${gridSpacing}" height="${gridSpacing}" patternUnits="userSpaceOnUse">
      <path class="map-outline" d="M0 ${gridSpacing} V0 H${gridSpacing}" fill="none" stroke="#76547f"/>
    </pattern></defs>
    <rect class="map-grid" x="${crop[0]}" y="${crop[1]}" width="${crop[2]}" height="${crop[3]}" fill="url(#map-pencil-grid)"/>
    ${context}${land}${pin}</svg></div>`;
}

function renderGlobe(target, resolved) {
  return `<div class="globe-stage">
    <div id="globe" tabindex="0" role="group" aria-label="Rotatable Earth. Swipe or use the arrow keys to turn.${resolved ? "" : " Press Enter to launch at the center."}"></div>
    <div class="globe-tools" aria-label="Globe zoom">
      <button data-globe-zoom="1" aria-label="Zoom in">+</button>
      <button data-globe-zoom="-1" aria-label="Zoom out">−</button>
    </div>
  </div>
  ${resolved ? "" : `<div class="launcher">
    <svg class="launcher-sketch" viewBox="0 0 90 66" fill="none" aria-hidden="true">
      <path d="M15 56c4-9 9-31 14-47l7 2c-5 18-8 35-14 49m46-3c-2-9-5-32-9-47l-7 2c4 18 5 38 8 49M29 14l13 13 16-12M29 17l14 14 16-14M13 61q36-7 58 0" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M21 49l7-3m-8 9 6-3m35-6 5 3m-4 3 5 3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
    </svg>
    <button id="launch-ball" class="launch-ball" aria-pressed="false" aria-label="Arm the ${escapeHtml(target.name)} ball to launch">${ball(target.id, "mascot-launch", "excited")}</button>
    <p class="launch-label">Pull back and release.</p>
    <p class="launch-help" aria-live="polite">Or tap the ball, then tap the globe.</p>
  </div>`}`;
}

function renderPlay() {
  const question = expedition.questions[expedition.index];
  const target = byId.get(question.target);
  const mapRound = question.mode === "map";
  const resolved = question.answer != null;
  const tutorial = expedition.tutorial;
  const correct = resolved && question.target === question.answer;
  const title = mapRound ? escapeHtml(target.name) : "Who’s this explorer?";
  const art = mapRound ? renderGlobe(target, resolved)
    : `<div class="quiz-art" role="img" aria-label="Countryball covered by the mystery flag">${ball(target.id, "mascot-question", "curious")}</div>`;

  const answers = question.options.map(id => {
    const status = resolved && id === question.target ? "correct" : resolved && id === question.answer ? "missed" : "";
    const label = byId.get(id).name;
    return `<button class="answer" data-answer="${id}" data-state="${status}" ${resolved ? "disabled" : ""}>${escapeHtml(label)}</button>`;
  }).join("");

  const feedback = resolved ? `<div class="feedback ${correct ? "success" : "missed"}" role="status">
    <img class="plain-flag" src="${flagPath(target.id)}" alt="">
    <p><strong>${correct ? "Correct!" : "The answer was"} ${escapeHtml(target.name)}.</strong>${mapRound ? (correct ? "Right on target." : question.answer === "ocean" ? "You landed in water. The ring marks the target." : `You hit ${escapeHtml(byId.get(question.answer)?.name ?? "another place")}. The ring marks the target.`) : `Find it in ${target.region}.`}</p>
  </div><div class="round-footer"><button class="button primary" data-next>${tutorial ? (correct ? "Start expedition" : "Try the launch again") : expedition.index === expedition.questions.length - 1 ? "View field report" : "Next question"}</button></div>` : "";
  const track = expedition.questions.map((entry, index) => {
    const state = entry.answer != null ? (entry.answer === entry.target ? "correct" : "missed")
      : index === expedition.index ? "current" : "later";
    return `<span data-state="${state}"></span>`;
  }).join("");

  return frame(`
    <div class="round-track" aria-hidden="true" style="--steps:${expedition.questions.length}">${track}</div>
    <header class="round-title">
      <p class="eyebrow">${mapRound ? escapeHtml((byRegion.has(expedition.region) ? routeLabel(expedition.region) : target.region) + " · Globe Launch") : "Flag identity"}</p>
      <h1>${title}</h1>
    </header>
    ${mapRound ? (resolved
      ? `<p class="map-label${tutorial ? " tutorial-step" : ""}">${correct ? "Flag revealed. Swipe to explore." : "Swipe the globe to explore."}</p>`
      : tutorial
      ? '<p class="map-label tutorial-step" aria-live="polite">Swipe the globe to turn it. Brazil is circled in gold.</p>'
      : '<p class="map-label">Swipe the globe to turn it.</p>') : ""}
    ${art}
    ${mapRound ? "" : `<div class="answer-grid" aria-label="Answers">${answers}</div>`}
    ${feedback}
  `, { title: tutorial ? "Launch tutorial" : `Question ${expedition.index + 1} of ${expedition.questions.length}`, back: tutorial || expedition.region === "World" ? "#home" : linkFor("region", expedition.region), canSkip: tutorial });
}

function renderSummary() {
  const correct = expedition.questions.filter(question => question.answer === question.target).length;
  const success = correct >= 4;
  return frame(`<section class="hero summary-card">
    ${ball(success ? "pl" : "jp", "mascot-summary", success ? "excited" : "curious")}
    <p class="eyebrow">Expedition complete</p>
    <h1>Field report</h1>
    <p class="body-copy">${success ? "Your flagball crew made good time." : "Every route teaches you something new."}</p>
    <div class="stat-row">
      <div class="stat"><span class="stat-number">${correct}/${expedition.questions.length}</span><div class="stat-label">Correct answers</div></div>
      <div class="stat"><span class="stat-number">${expedition.newStamps}</span><div class="stat-label">New country stamps</div></div>
    </div>
    <button class="button primary" data-start="${expedition.mode}" data-region="${expedition.region}">Take another expedition</button>
    <a class="button secondary" href="#passport">Open passport</a>
  </section>`, { title: expedition.region === "World" ? "World expedition" : routeLabel(expedition.region), back: "#home" });
}

function stamp(countryId, mode) {
  const earned = visited(countryId, mode);
  const label = `${mode === "map" ? "Map coordinates" : "Flag identity"} ${earned ? "earned" : "to practice"}`;
  return `<span class="stamp ${earned ? "earned" : ""}" title="${label}">${icon(mode, 15)}<span class="sr-only">${label}</span></span>`;
}

function passportRows(value = "") {
  const query = value.trim().toLocaleLowerCase();
  const matches = countries.filter(country =>
    [country.name, country.region, ...(country.aliases ?? [])].some(name => name.toLocaleLowerCase().includes(query)),
  );
  if (matches.length === 0) return '<p class="empty">No countries match that search.</p>';
  return matches.map(country => `<a class="passport-row" href="${linkFor("country", country.id)}">
    ${ball(country.id, "mascot-list")}
    <span class="name">${escapeHtml(country.name)}</span>
    ${stamp(country.id, "map")}${stamp(country.id, "flag")}
  </a>`).join("");
}

function renderPassport() {
  const stamped = countries.filter(country => isStamped(country.id)).length;
  return frame(`
    <header class="passport-header">
      <p class="eyebrow">Your collection</p>
      <h1>Passport</h1>
      <p class="body-copy">Earn a country stamp by getting both its location and flag right.</p>
    </header>
    <div class="stat-row passport-stats">
      <div class="stat"><span class="stat-number">${stamped}/${countries.length}</span><div class="stat-label">Country stamps</div></div>
      <div class="stat"><span class="stat-number">${Object.keys(progress).length}</span><div class="stat-label">Countries practiced correctly</div></div>
    </div>
    <label class="passport-search">${icon("search", 18)}<span class="sr-only">Search countries</span><input type="search" placeholder="Search countries" id="country-search" autocomplete="off"></label>
    <div class="passport-list" id="passport-list">${passportRows()}</div>
  `, { tab: "passport" });
}

function renderCountry(id) {
  const country = byId.get(id);
  return frame(`
    <section class="region-intro country-card">
      <div>
        <p class="eyebrow">${country.region}</p>
        <h1>${escapeHtml(country.name)}</h1>
        <div class="country-stamps">${stamp(id, "map")}${stamp(id, "flag")}</div>
      </div>
      ${ball(id, "mascot-detail")}
    </section>
    <section class="section country-map"><div class="section-heading"><h2>Location</h2></div>${renderMap(id)}</section>
    <section class="section"><h2>Flag</h2><img src="${flagPath(id)}" class="country-flag" alt="${escapeHtml(country.name)} flag"></section>
  `, { title: "Country passport", back: "#passport" });
}

function renderRoute({ keepScroll = false, keepGlobe = false } = {}) {
  const [section, argument] = getLocation();
  let html;
  if (section === "region" && (mapRegionNames.includes(argument) || byRegion.has(argument))) html = renderRegion(argument);
  else if (section === "play" && expedition?.questions[expedition.index]) html = renderPlay();
  else if (section === "summary" && expedition) html = renderSummary();
  else if (section === "passport") html = renderPassport();
  else if (section === "country" && byId.has(argument)) html = renderCountry(argument);
  else html = renderHome();
  const routeChanged = renderedRoute !== window.location.hash;
  renderedRoute = window.location.hash;
  const current = expedition?.questions[expedition.index];
  const globeStage = keepGlobe && document.querySelector(".globe-stage");
  if (globeStage) {
    const next = document.createRange().createContextualFragment(html);
    const nextStage = next.querySelector(".globe-stage");
    const accessibilityLabel = nextStage.querySelector("#globe").getAttribute("aria-label");
    globeStage.querySelector("#globe").setAttribute("aria-label", accessibilityLabel);
    nextStage.replaceWith(globeStage);
    app.replaceChildren(next);
  } else {
    unmountGlobe?.();
    unmountGlobe = null;
    app.innerHTML = html;
  }
  if (!globeStage && section === "play" && current?.mode === "map") {
    unmountGlobe = mountGlobe({
      atlas,
      target: byId.get(current.target),
      answer: current.answer,
      impact: current.impact,
      tutorial: expedition.tutorial,
      focusIds: byRegion.get(expedition.region)?.countries,
      onDrop: submitAnswer,
    });
  }
  if (!keepScroll || routeChanged) window.scrollTo(0, 0);
}

function submitAnswer(id, impact) {
  const question = expedition?.questions[expedition.index];
  if (!question || question.answer != null || (question.mode === "flag" && !question.options.includes(id))) return;

  question.answer = id;
  if (impact) question.impact = impact;
  if (!expedition.tutorial && id === question.target) {
    const alreadyStamped = isStamped(id);
    progress[id] = { ...progress[id], [question.mode]: true };
    if (!alreadyStamped && isStamped(id)) expedition.newStamps += 1;
    writeStorage(storageKey, progress);
  }
  writeStorage(sessionKey, expedition);
  renderRoute({ keepScroll: true, keepGlobe: question.mode === "map" });
  const nextButton = document.querySelector("[data-next]");
  nextButton.focus({ preventScroll: true });
  nextButton.scrollIntoView({ block: "nearest" });
}

function nextQuestion() {
  if (expedition?.questions[expedition.index]?.answer == null) return;
  const current = expedition.questions[expedition.index];
  if (expedition.tutorial) {
    if (current.answer === current.target) {
      finishTutorial();
      return;
    }
    current.answer = null;
  } else {
    expedition.index += 1;
  }
  writeStorage(sessionKey, expedition);
  if (expedition.index === expedition.questions.length) {
    history.replaceState(null, "", "#summary");
  }
  renderRoute();
}

function finishTutorial() {
  startExpedition(expedition.nextRegion ?? "World", expedition.nextMode ?? "map");
}

app.addEventListener("click", event => {
  const button = event.target.closest("[data-start], [data-answer], [data-next], [data-back], [data-skip]");
  if (!button || !atlas) return;
  if (button.hasAttribute("data-back")) {
    if (history.length > 1 && window.location.hash !== "#home") {
      event.preventDefault();
      history.back();
    }
    return;
  }
  if (button.dataset.start) startExpedition(button.dataset.region, button.dataset.start);
  else if (button.dataset.answer) submitAnswer(button.dataset.answer);
  else if (button.hasAttribute("data-next")) nextQuestion();
  else if (button.hasAttribute("data-skip")) finishTutorial();
});

app.addEventListener("input", event => {
  if (event.target.id === "country-search") {
    document.querySelector("#passport-list").innerHTML = passportRows(event.target.value);
  }
});

document.addEventListener("load", event => {
  if (event.target instanceof HTMLImageElement && event.target.parentElement?.classList.contains("flag-skin")) {
    event.target.style.setProperty("--flag-ratio", event.target.naturalWidth / event.target.naturalHeight);
  }
}, true);

window.addEventListener("hashchange", () => {
  if (atlas) renderRoute();
});

if ("scrollRestoration" in history) history.scrollRestoration = "manual";

async function loadData(filename) {
  const response = await fetch(`../shared/data/${filename}`);
  if (!response.ok) throw new Error(`${filename} request returned ${response.status}.`);
  return response.json();
}

Promise.all([loadData("atlas.json"), loadData("regions.json")]).then(([data, regions]) => {
  atlas = data;
  countries = [...atlas.countries].sort((a, b) => a.name.localeCompare(b.name));
  byId = new Map(countries.map(country => [country.id, country]));
  subregions = regions;
  byRegion = new Map(Object.entries(subregions).flatMap(([parent, children]) =>
    children.map(child => [child.id, { ...child, parent }]),
  ));
  renderRoute();
}).catch(error => {
  console.error(error);
  app.innerHTML = '<main class="loading"><h1>Couldn’t open the atlas.</h1><p>Close Worldball and open it again to retry.</p></main>';
});
