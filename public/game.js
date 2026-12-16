const storageKey = "worldball-browser-v1";
const kinds = ["map", "flag"];
const day = 24 * 60 * 60 * 1000;
const relearnDelay = 10 * 60 * 1000;
const reviewDays = [1, 3, 7, 14, 30, 60];
const masteryStage = 3;
const uint32Range = 2 ** 32;
const randomValues = new Uint32Array(128);
let remainingValues = 0;
export const regions = ["Africa", "Asia", "Europe", "North America", "Oceania", "South America"];

export function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.countries) {
      delete saved.xp;
      delete saved.points;
      return saved;
    }
  } catch {
    // Private browsing can block storage.
  }
  return { countries: {}, streak: 0, bestStreak: 0, answers: 0 };
}

export function saveProgress(progress) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(progress));
  } catch {
    // The current play session still works in memory.
  }
}

export function bankFor(countries, region) {
  return region === "world" ? countries : countries.filter(country => country.region === region);
}

export function studied(progress, id) {
  const country = progress.countries[id];
  return Boolean(country?.map?.correct || country?.flag?.correct);
}

export function mastered(progress, id) {
  const country = progress.countries[id];
  return kinds.every(kind => (country?.[kind]?.stage ?? 0) >= masteryStage);
}

export function reviewBank(countries, progress, { kind } = {}) {
  const skills = kind === undefined ? kinds : kinds.filter(skill => skill === kind);
  const ids = [...new Set(countries.map(country => country.id))];
  return ids.flatMap(id => skills
    .filter(skill => progress.countries[id]?.[skill]?.missed)
    .map(skill => ({ id, kind: skill })));
}

export function practiceSummary(countries, progress, { now = Date.now() } = {}) {
  let due = 0;
  let learning = 0;
  let complete = 0;
  let nextDue = null;
  for (const { id } of countries) {
    for (const kind of kinds) {
      const stats = progress.countries[id]?.[kind];
      if (!stats) continue;
      if ((stats.stage ?? 0) < masteryStage) learning++;
      // Existing saves preserve their raw scores and are ready for a first spaced review.
      const dueAt = stats.dueAt ?? 0;
      if (dueAt <= now) due++;
      else if (nextDue === null || dueAt < nextDue) nextDue = dueAt;
    }
    if (mastered(progress, id)) complete++;
  }
  return { due, learning, mastered: complete, nextDue };
}

function randomIndex(length) {
  const crypto = globalThis.crypto;
  if (!crypto?.getRandomValues) return Math.floor(Math.random() * length);

  // Reject the incomplete interval so every index has the same number of possible draws.
  const limit = uint32Range - uint32Range % length;
  let value;
  do {
    if (remainingValues === 0) {
      crypto.getRandomValues(randomValues);
      remainingValues = randomValues.length;
    }
    value = randomValues[--remainingValues];
  } while (value >= limit);
  return value % length;
}

export function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function createRound(countries, mode, progress, { recall = false, now = Date.now(), reviewKind = "map" } = {}) {
  if (mode === "review") return shuffle(reviewBank(countries, progress, { kind: reviewKind }));
  if (!kinds.includes(mode)) return [];

  const ids = shuffle([...new Set(countries.map(country => country.id))]);
  if (!recall) return ids.map(id => ({ id, kind: mode }));

  // A stable sort keeps the shuffled order within each recall priority.
  return ids.map(id => {
    const stats = progress.countries[id]?.[mode];
    const priority = !stats ? 1 : (stats.dueAt ?? 0) <= now ? 0 : 2;
    return { id, priority };
  }).sort((a, b) => a.priority - b.priority).map(({ id }) => ({ id, kind: mode }));
}

// These designs can look identical at the size and proportions used in the quiz.
const lookalikes = [["ID", "MC"], ["TD", "RO"]];

export function flagChoices(country, countries, practiceIds = []) {
  const avoid = lookalikes.find(pair => pair.includes(country.id)) ?? [country.id];
  const candidates = countries.filter(other => !avoid.includes(other.id));
  const preferred = new Set(practiceIds);
  const focused = [], regional = [], elsewhere = [];
  for (const candidate of candidates) {
    if (preferred.has(candidate.id)) focused.push(candidate);
    else if (candidate.region === country.region) regional.push(candidate);
    else elsewhere.push(candidate);
  }
  const distractors = [...shuffle(focused), ...shuffle(regional), ...shuffle(elsewhere)].slice(0, 3);
  return shuffle([country, ...distractors]);
}

export function recordAnswer(progress, question, correct, { assisted = question.hinted, retry = question.retry, now = Date.now() } = {}) {
  const details = (progress.countries[question.id] ??= {});
  const stats = (details[question.kind] ??= { correct: 0, last: 0, missed: false });
  stats.last = ++progress.answers;
  if (!correct || !assisted) stats.missed = !correct;

  const stage = stats.stage ?? 0;
  if (!correct || assisted) {
    // Shorten the wait after relearning without skipping a spacing interval.
    stats.stage = retry ? stage : Math.max(0, stage - 1);
    stats.dueAt = now + relearnDelay;
  } else if (!retry && now >= (stats.dueAt ?? 0)) {
    stats.stage = Math.min(stage + 1, reviewDays.length);
    stats.dueAt = now + reviewDays[stats.stage - 1] * day;
  }

  if (correct) stats.correct++;
  if (correct && !assisted) {
    progress.streak++;
    progress.bestStreak = Math.max(progress.streak, progress.bestStreak);
  } else {
    progress.streak = 0;
  }
  saveProgress(progress);
}
