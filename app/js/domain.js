/* IronLog web app — pure domain functions (no DOM, no storage) */
const MUSCLES = ["CHEST", "BACK", "SHOULDERS", "TRAPS", "BICEPS", "TRICEPS", "FOREARMS", "QUADS", "HAMSTRINGS", "GLUTES", "CALVES", "ABS", "CORE"];

const MUSCLE_GROUPS = {
  "Upper body": ["CHEST", "BACK", "SHOULDERS", "TRAPS"],
  Arms: ["BICEPS", "TRICEPS", "FOREARMS"],
  Legs: ["QUADS", "HAMSTRINGS", "GLUTES", "CALVES"],
  Core: ["ABS", "CORE"]
};

const label = (value) => String(value || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const uid = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round1 = (value) => Math.round(value * 10) / 10;
const DAY_MS = 86400000;

function todayEpochDay() {
  const d = new Date();
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

function dateFromEpoch(epochDay) {
  const utc = new Date(epochDay * DAY_MS);
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
}

function epochFromDate(date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

function weekStart(epochDay) {
  const dow = dateFromEpoch(epochDay).getDay();
  return epochDay - ((dow + 1) % 7);
}

function addDays(epochDay, count) { return epochDay + count; }

function formatWeekRange(startDay) {
  const a = dateFromEpoch(startDay);
  const b = dateFromEpoch(startDay + 6);
  const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
  return `${fmt.format(a)} – ${fmt.format(b)}`;
}

function formatFullDate(epochDay) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" }).format(dateFromEpoch(epochDay));
}

function formatShortDate(epochDay) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(dateFromEpoch(epochDay));
}

function isoDate(epochDay) {
  const d = dateFromEpoch(epochDay);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatRest(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function formatWeight(kg, unit) {
  const value = unit === "LB" ? kg * 2.20462 : kg;
  return `${round1(value)} ${unit === "LB" ? "lb" : "kg"}`;
}

function weightNumber(kg, unit) { return round1(unit === "LB" ? kg * 2.20462 : kg); }
function weightToKg(value, unit) { return unit === "LB" ? value / 2.20462 : value; }
const weightStep = (unit) => (unit === "LB" ? 5 : 2.5);

function formatVolume(kg) {
  if (kg >= 1000) return `${round1(kg / 1000)} t`;
  return `${Math.round(kg)} kg`;
}

function workoutVolume(workout) {
  return (workout.exercises || []).reduce((sum, ex) =>
    sum + (ex.sets || []).filter((s) => s.done).reduce((sub, s) => sub + s.weightKg * s.reps, 0), 0);
}

function workoutSets(workout) {
  return (workout.exercises || []).reduce((sum, ex) => sum + (ex.sets || []).filter((s) => s.done).length, 0);
}

function hasDoneSets(workout) { return workoutSets(workout) > 0; }

/* Previous finished session of an exercise before a date (excluding optional workout id) */
function lastSession(exerciseId, beforeDay, workouts, excludeWorkoutId = null) {
  const candidates = workouts
    .filter((w) => w.dateEpochDay < beforeDay || (w.dateEpochDay === beforeDay && w.id !== excludeWorkoutId))
    .sort((a, b) => b.dateEpochDay - a.dateEpochDay);
  for (const workout of candidates) {
    const ex = (workout.exercises || []).find((e) => e.exerciseId === exerciseId && (e.sets || []).some((s) => s.done));
    if (ex) return { dateEpochDay: workout.dateEpochDay, exercise: ex };
  }
  return null;
}

/* Best weight ever done before a date, with the best reps at that weight */
function bestForExercise(exerciseId, beforeDay, workouts, excludeWorkoutId = null) {
  let best = null;
  for (const w of workouts) {
    if (!(w.dateEpochDay < beforeDay || (w.dateEpochDay === beforeDay && w.id !== excludeWorkoutId))) continue;
    for (const ex of (w.exercises || [])) {
      if (ex.exerciseId !== exerciseId) continue;
      for (const set of (ex.sets || [])) {
        if (!set.done) continue;
        if (!best || set.weightKg > best.weightKg || (set.weightKg === best.weightKg && set.reps > best.reps)) {
          best = { weightKg: set.weightKg, reps: set.reps, dateEpochDay: w.dateEpochDay };
        }
      }
    }
  }
  return best;
}

function isPr(set, exerciseId, beforeDay, workouts, excludeWorkoutId = null) {
  if (!set.done) return false;
  const best = bestForExercise(exerciseId, beforeDay, workouts, excludeWorkoutId);
  if (!best) return false; // no PR on the first ever session
  return set.weightKg > best.weightKg || (set.weightKg === best.weightKg && set.reps > best.reps);
}

function suggestion(exercise, previous, unit) {
  if (!exercise) return { weightKg: 0, reps: 0 };
  if (!previous) return { weightKg: exercise.startingWeightKg || 0, reps: exercise.defaultReps || 8 };
  const done = (previous.exercise.sets || []).filter((s) => s.done);
  if (!done.length) return { weightKg: exercise.startingWeightKg || 0, reps: exercise.defaultReps || 8 };
  const top = Math.max(...done.map((s) => s.weightKg));
  const lastReps = done[done.length - 1].reps;
  const allReached = done.every((s) => s.reps >= exercise.defaultReps);
  return {
    weightKg: allReached ? top + weightStep(unit) : top,
    reps: allReached ? exercise.defaultReps : lastReps
  };
}

function lastTimeLine(previous, unit) {
  if (!previous) return "";
  return (previous.exercise.sets || []).filter((s) => s.done)
    .map((s) => `${weightNumber(s.weightKg, unit)}×${s.reps}`).join(" · ");
}

/* Chain breaks only after MORE than 2 consecutive rest days */
function chainLength(days, startIndex, direction) {
  let count = 1;
  let previous = days[startIndex];
  for (let i = startIndex + direction; i >= 0 && i < days.length; i += direction) {
    if (Math.abs(days[i] - previous) <= 3) { count++; previous = days[i]; }
    else break;
  }
  return count;
}

function streak(workouts, todayDay) {
  const days = [...new Set(workouts.map((w) => w.dateEpochDay))].sort((a, b) => a - b);
  const trainedToday = days.includes(todayDay);
  let current = 0;
  const todayIndex = days.indexOf(todayDay);
  const startIndex = todayIndex >= 0 ? todayIndex : (days.filter((d) => d < todayDay).length - 1);
  if (startIndex >= 0) {
    const lastDay = days[startIndex];
    if (todayDay - lastDay <= 3) current = chainLength(days, startIndex, -1);
  }
  let best = 0;
  days.forEach((_, i) => { best = Math.max(best, chainLength(days, i, 1)); });
  return { current, best, trainedToday };
}

function monthGrid(monthDate) {
  const y = monthDate.getFullYear();
  const m = monthDate.getMonth();
  const first = new Date(y, m, 1);
  const start = epochFromDate(first) - ((first.getDay() + 1) % 7);
  return Array.from({ length: 42 }, (_, i) => start + i);
}

/* Shared namespace for the classic-script build (works from file:// too) */
const D = {
  MUSCLES, MUSCLE_GROUPS, label, uid, clamp, round1, DAY_MS,
  todayEpochDay, dateFromEpoch, epochFromDate, weekStart, addDays,
  formatWeekRange, formatFullDate, formatShortDate, isoDate, formatRest,
  formatWeight, weightNumber, weightToKg, weightStep, formatVolume,
  workoutVolume, workoutSets, hasDoneSets, lastSession, bestForExercise,
  isPr, suggestion, lastTimeLine, streak, monthGrid
};
