const storageKey = "worldball-browser-v1";
const kinds = ["map", "flag"];
const roundSize = 10;
const day = 24 * 60 * 60 * 1000;
const relearnDelay = 10 * 60 * 1000;
const reviewDays = [1, 3, 7, 14, 30, 60];
const masteryStage = 3;
export const regions = ["Africa", "Asia", "Europe", "North America", "Oceania", "South America"];

export function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.countries) return saved;
  } catch {
    // Private browsing can block storage.
  }
  return { countries: {}, xp: 0, streak: 0, bestStreak: 0, answers: 0 };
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

export function reviewBank(countries, progress) {
  return countries.flatMap(country => kinds
    .filter(kind => progress.countries[country.id]?.[kind]?.missed)
    .map(kind => ({ id: country.id, kind })));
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

export function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function practiceRound(countries, progress, intro, now) {
  const pending = shuffle(countries.flatMap(({ id }) => kinds.map(kind => {
    const stats = progress.countries[id]?.[kind];
    const dueAt = stats?.dueAt ?? 0;
    const priority = !stats ? 1 : dueAt <= now ? 0 : 2;
    return { id, kind, priority, dueAt, missed: stats?.missed ?? false, last: stats?.last ?? 0 };
  }))).sort((a, b) =>
    a.priority - b.priority || a.dueAt - b.dueAt || Number(b.missed) - Number(a.missed) || a.last - b.last
  );

  const questions = [];
  while (questions.length < roundSize && pending.length) {
    let index = 0;
    if (intro && questions.length === 0) {
      index = Math.max(0, pending.findIndex(card => card.id === "BR" && card.kind === "map"));
    }
    const previous = questions.at(-1);
    if (previous) {
      const shouldMix = questions.length === 2 && questions[0].kind === previous.kind;
      const alternate = pending.findIndex(card => card.kind !== previous.kind && card.id !== previous.id &&
        (shouldMix || card.priority === pending[0].priority));
      if (alternate !== -1) index = alternate;
      else if (pending[0].id === previous.id) {
        const differentCountry = pending.findIndex(card => card.id !== previous.id && card.priority === pending[0].priority);
        if (differentCountry !== -1) index = differentCountry;
      }
    }
    const [{ id, kind }] = pending.splice(index, 1);
    questions.push({ id, kind });
  }
  return questions;
}

export function createRound(countries, mode, progress, { intro = false, now = Date.now() } = {}) {
  if (mode === "practice") return practiceRound(countries, progress, intro, now);
  if (mode === "review") return shuffle(reviewBank(countries, progress)).slice(0, roundSize);

  const ordered = shuffle(countries).sort((a, b) => {
    const seen = id => progress.countries[id]?.[mode]?.last ?? 0;
    return seen(a.id) - seen(b.id);
  });
  if (intro && mode === "map" && ordered.some(country => country.id === "BR")) {
    const brazil = ordered.findIndex(country => country.id === "BR");
    [ordered[0], ordered[brazil]] = [ordered[brazil], ordered[0]];
  }
  return ordered.slice(0, roundSize).map(country => ({ id: country.id, kind: mode }));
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

export function practiceFollowup(question, correct, { assisted = question.hinted } = {}) {
  if (question.retry || (correct && !assisted)) return null;
  return { id: question.id, kind: question.kind, retry: true };
}

export function recordAnswer(progress, question, correct, { assisted = question.hinted, now = Date.now() } = {}) {
  const details = (progress.countries[question.id] ??= {});
  const stats = (details[question.kind] ??= { correct: 0, last: 0, missed: false });
  stats.last = ++progress.answers;
  if (!correct || !assisted) stats.missed = !correct;

  const stage = stats.stage ?? 0;
  if (!correct || assisted) {
    // Shorten the wait after relearning without skipping a spacing interval.
    stats.stage = question.retry ? stage : Math.max(0, stage - 1);
    stats.dueAt = now + relearnDelay;
  } else if (!question.retry && now >= (stats.dueAt ?? 0)) {
    stats.stage = Math.min(stage + 1, reviewDays.length);
    stats.dueAt = now + reviewDays[stats.stage - 1] * day;
  }

  if (correct) {
    stats.correct++;
    progress.xp += 10;
    progress.streak++;
    progress.bestStreak = Math.max(progress.streak, progress.bestStreak);
  } else {
    progress.streak = 0;
  }
  saveProgress(progress);
}
