/* IronLog web app — localStorage persistence and backup */
const KEY = "ironlog.web.v1";
const SCHEMA = 1;

const DEFAULT_SETTINGS = {
  unit: "KG",
  restSound: true,
  restVibration: true,
  remindersEnabled: false,
  reminderTime: "18:00",
  reminderDays: [1, 2, 3, 4, 5, 6, 0],
  reminderOnlyIfNotLogged: true
};

function emptyState() {
  return { version: SCHEMA, exercises: [], workouts: [], bodyWeights: [], settings: { ...DEFAULT_SETTINGS } };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyState();
    return {
      version: SCHEMA,
      exercises: Array.isArray(parsed.exercises) ? parsed.exercises : [],
      workouts: Array.isArray(parsed.workouts) ? parsed.workouts : [],
      bodyWeights: Array.isArray(parsed.bodyWeights) ? parsed.bodyWeights : [],
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) }
    };
  } catch (error) {
    console.warn("IronLog: could not read saved data", error);
    return emptyState();
  }
}

function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...state, version: SCHEMA }));
    return { ok: true };
  } catch (error) {
    console.error("IronLog: storage write failed", error);
    return { ok: false, message: "Storage is full. Try removing some exercise photos." };
  }
}

function exportBackup(state) {
  return JSON.stringify({
    schemaVersion: SCHEMA,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    exercises: state.exercises,
    workouts: state.workouts,
    bodyWeights: state.bodyWeights
  }, null, 2);
}

function parseBackup(text) {
  const data = JSON.parse(text);
  if (!data || data.schemaVersion !== SCHEMA) throw new Error("Unsupported backup version");
  if (!Array.isArray(data.exercises) || !Array.isArray(data.workouts)) throw new Error("Backup file is incomplete");
  return {
    version: SCHEMA,
    exercises: data.exercises,
    workouts: data.workouts,
    bodyWeights: Array.isArray(data.bodyWeights) ? data.bodyWeights : [],
    settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) }
  };
}

function clearAll() {
  localStorage.removeItem(KEY);
}

const store = { DEFAULT_SETTINGS, load, save, exportBackup, parseBackup, clearAll };
