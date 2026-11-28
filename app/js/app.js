/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name, extra = "") => `<svg class="icon ${extra}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const today = () => D.todayEpochDay();

let state = store.load();
let route = { name: "week" };
let weekOffset = 0;
let draft = null;
let form = null;
let dirty = false;
let pendingConfirm = null;
let timer = null;
let reminderShownDay = null;
let toastTimeout = null;
const ui = {
  exerciseSearch: "",
  exerciseMuscle: "ALL",
  historyMode: "Week",
  historyQuery: "",
  historyMuscle: "ALL",
  historyMonth: new Date(),
  historyDay: null
};

function toast(message) {
  const el = $("#toast");
  el.innerHTML = `<div class="toast-msg">${esc(message)}</div>`;
  el.classList.add("show");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => el.classList.remove("show"), 2600);
}

function persist() {
  const result = store.save(state);
  if (!result.ok) toast(result.message);
  return result.ok;
}

function openOverlay(html) { $("#overlay").innerHTML = html; }
function closeOverlay() {
  if (timer && timer.interval) clearInterval(timer.interval);
  if (timer) timer = null;
  $("#overlay").innerHTML = "";
}

function confirmAction(title, message, action, danger = false) {
  pendingConfirm = action;
  openOverlay(`<div class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <h2>${esc(title)}</h2><p>${esc(message)}</p>
    <div class="dialog-actions">
      <button class="btn btn-ghost" data-action="close-overlay">Cancel</button>
      <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-action="confirm">${danger ? "Delete" : "Continue"}</button>
    </div></div>`);
}

/* ------------------------------------------------------------------ */
/* Workout / form drafts                                               */
/* ------------------------------------------------------------------ */
function startDraft(epochDay, origin = "week") {
  const existing = state.workouts.find((w) => w.dateEpochDay === epochDay);
  draft = existing
    ? JSON.parse(JSON.stringify(existing))
    : { id: D.uid(), dateEpochDay: epochDay, durationMinutes: null, note: "", muscles: [], exercises: [], createdAt: Date.now(), updatedAt: Date.now() };
  draft.muscles = [...new Set([...(draft.muscles || []), ...(draft.exercises || []).map((e) => e.muscleSnapshot)])];
  draft.origin = origin;
  dirty = false;
}

function newWorkoutExercise(exercise) {
  const previous = D.lastSession(exercise.id, draft.dateEpochDay, state.workouts, draft.id);
  const prevSets = previous ? previous.exercise.sets.filter((s) => s.done).sort((a, b) => a.setIndex - b.setIndex) : [];
  const sets = Array.from({ length: Math.max(1, exercise.defaultSets || 3) }, (_, i) => {
    const source = prevSets[i] || prevSets[prevSets.length - 1];
    return {
      id: D.uid(), setIndex: i,
      weightKg: source ? source.weightKg : (exercise.startingWeightKg || 0),
      reps: source ? source.reps : (exercise.defaultReps || 8),
      done: false
    };
  });
  return {
    id: D.uid(), exerciseId: exercise.id,
    nameSnapshot: exercise.name, muscleSnapshot: exercise.muscle,
    restSeconds: exercise.restSeconds || 180, sets
  };
}

function startForm(exerciseId = null, origin = "exercises") {
  const exercise = state.exercises.find((e) => e.id === exerciseId);
  form = exercise
    ? { ...JSON.parse(JSON.stringify(exercise)), origin }
    : {
        id: null, name: "", muscle: "CHEST", equipment: "", restSeconds: 180,
        defaultSets: 3, defaultReps: 8, startingWeightKg: 0, notes: "",
        photos: [], archived: false, createdAt: Date.now(), origin
      };
  dirty = false;
}

function go(name, params = {}) {
  if (dirty && route.name === "log" && !params.force && name !== "log") {
    confirmAction("Discard changes?", "Your unsaved workout edits will be lost.", () => go(name, { ...params, force: true }), true);
    return;
  }
  if (dirty && route.name === "exercise-form" && !params.force && name !== "exercise-form") {
    confirmAction("Discard changes?", "Your exercise edits will be lost.", () => go(name, { ...params, force: true }), true);
    return;
  }
  if (name === "log") startDraft(params.date, params.origin || route.name);
  if (name === "exercise-form") startForm(params.id || null, params.origin || route.name);
  route = { name, ...params };
  dirty = false;
  render();
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------ */
/* Photos                                                              */
/* ------------------------------------------------------------------ */
async function fileToPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
    const max = 900;
    const scale = Math.min(1, max / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return { id: D.uid(), data: canvas.toDataURL("image/jpeg", 0.72), caption: "" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function photoHtml(photo, className = "thumb") {
  return photo && photo.data
    ? `<img class="${className}" src="${esc(photo.data)}" alt="Exercise photo">`
    : `<span class="${className} placeholder">${icon("dumbbell")}</span>`;
}

/* ------------------------------------------------------------------ */
/* Render: shell                                                       */
/* ------------------------------------------------------------------ */
function renderTopbar() {
  const streak = D.streak(state.workouts, today());
  $("#topbar").innerHTML = `
    <div class="brand"><span class="brand-mark">${icon("dumbbell")}</span><span>IRON<span>LOG</span></span></div>
    <div class="top-actions">
      <button class="streak-pill ${streak.trainedToday ? "lit" : ""}" data-action="open-streak" aria-label="View streak">
        ${icon("flame")}<span>${streak.current}</span>
      </button>
    </div>`;
}

function renderNav() {
  const tabs = [
    ["week", "calendar", "Week"], ["exercises", "list", "Exercises"],
    ["history", "chart", "History"], ["settings", "settings", "Settings"]
  ];
  $("#bottom-nav").innerHTML = tabs.map(([name, ico, text]) =>
    `<a href="#${name}" data-action="tab" data-route="${name}" class="${route.name === name ? "active" : ""}">
      ${icon(ico)}<span>${text}</span></a>`).join("");
  document.body.classList.toggle("no-nav", route.name === "log" || route.name === "exercise-form");
}

function render({ preserveScroll = false } = {}) {
  const scroll = window.scrollY;
  const active = document.activeElement;
  const focusBind = active && active.dataset ? active.dataset.bind : null;
  const caret = active && typeof active.selectionStart === "number" ? active.selectionStart : null;

  renderTopbar();
  renderNav();
  const views = { week: viewWeek, exercises: viewExercises, history: viewHistory, settings: viewSettings, log: viewLog, "exercise-form": viewExerciseForm };
  $("#view").innerHTML = (views[route.name] || viewWeek)();

  if (preserveScroll) window.scrollTo(0, scroll);
  if (focusBind) {
    const target = $(`[data-bind="${CSS.escape(focusBind)}"]`);
    if (target) {
      target.focus();
      if (caret !== null && target.setSelectionRange) target.setSelectionRange(caret, caret);
    }
  }
}

/* ------------------------------------------------------------------ */
/* View: Week                                                          */
/* ------------------------------------------------------------------ */
function viewWeek() {
  const start = D.weekStart(today() + weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, i) => start + i);
  const now = today();
  const cards = days.map((day) => {
    const workout = state.workouts.find((w) => w.dateEpochDay === day);
    const future = day > now;
    const trained = workout && D.hasDoneSets(workout);
    const isToday = day === now;
    const muscles = workout ? [...new Set([...(workout.muscles || []), ...(workout.exercises || []).map((e) => e.muscleSnapshot)])] : [];
    const status = future ? "future" : trained ? "trained" : isToday ? "today" : "rest";
    const thumbs = workout ? (workout.exercises || []).slice(0, 4).map((ex) => {
      const original = state.exercises.find((e) => e.id === ex.exerciseId);
      return photoHtml(original && original.photos && original.photos[0]);
    }).join("") : "";
    const left = future ? `<div class="day-body"><span class="muted" style="font-size:12px">Upcoming</span></div>`
      : trained ? `<div class="day-body"><div class="day-title">${isToday ? `<span class="day-tag">TODAY</span>` : ""}<span class="check-circle" style="width:24px;height:24px">${icon("check")}</span>${muscles.slice(0, 2).map((m) => `<span class="chip" style="min-height:24px;padding:3px 8px;font-size:10px">${esc(D.label(m))}</span>`).join("")}</div>
        <div class="day-meta">${(workout.exercises || []).length} exercises${workout.durationMinutes ? ` · ${workout.durationMinutes}m` : ""}</div>${thumbs ? `<div class="thumbs">${thumbs}</div>` : ""}</div>`
      : isToday ? `<div class="day-body"><div class="day-title"><span class="day-tag">TODAY</span></div><div class="day-meta">Not logged yet</div><span class="log-inline">+ Log workout</span></div>`
      : `<div class="day-body"><div class="day-title muted">${icon("moon")} Rest Day</div></div>`;
    return `<button class="day-card ${status}" data-action="open-day" data-date="${day}" ${future ? "disabled" : ""}>
      <span class="day-name">${["SAT", "SUN", "MON", "TUE", "WED", "THU", "FRI"][days.indexOf(day)]}</span>
      ${left}
      ${trained || isToday ? `<span class="day-stats">${D.formatVolume(D.workoutVolume(workout || { exercises: [] }))}<small>${trained ? D.workoutSets(workout) + " sets" : "—"}</small></span>` : `<span class="day-stats">${future ? "" : "OFF"}</span>`}
    </button>`;
  }).join("");

  return `<div class="week-head">
      <div><span class="label">THIS WEEK</span><h1>${esc(D.formatWeekRange(start))}</h1></div>
      <div class="week-arrows">
        <button data-action="week-prev" aria-label="Previous week">‹</button>
        <button data-action="week-next" aria-label="Next week" ${weekOffset >= 0 ? "disabled" : ""}>›</button>
      </div>
    </div>
    ${weekOffset !== 0 ? `<button class="chip back-week" data-action="week-current">${icon("arrow")} Back to this week</button>` : ""}
    ${cards}
    <div class="divider"></div>
    <p class="muted" style="font-size:12px;text-align:center">Week runs Saturday → Friday. Tap a day to log or edit.</p>`;
}

/* ------------------------------------------------------------------ */
/* View: Log workout                                                    */
/* ------------------------------------------------------------------ */
function muscleChips() {
  return Object.entries(D.MUSCLE_GROUPS).map(([group, muscles]) => `
    <div class="muscle-group"><span>${esc(group)}</span><div class="chip-row">
      ${muscles.map((m) => `<button class="chip ${draft.muscles.includes(m) ? "selected" : ""}" data-action="toggle-muscle" data-muscle="${m}">${esc(D.label(m))}</button>`).join("")}
    </div></div>`).join("");
}

function setRowHtml(set, ex, index) {
  const unit = state.settings.unit;
  const previous = D.lastSession(ex.exerciseId, draft.dateEpochDay, state.workouts, draft.id);
  const prevSet = previous ? previous.exercise.sets.filter((s) => s.done)[index] : null;
  const pr = D.isPr(set, ex.exerciseId, draft.dateEpochDay, state.workouts, draft.id);
  const weightValue = D.weightNumber(set.weightKg, unit);
  return `<div class="set-row" data-set-row="${set.id}">
    <span class="set-index">${index + 1}${pr ? `<br><span class="pr-badge">PR</span>` : ""}</span>
    <div><div class="stepper">
        <button data-action="step-weight" data-set="${set.id}" data-delta="-1" aria-label="Decrease weight">−</button>
        <input type="number" inputmode="decimal" step="${D.weightStep(unit)}" min="0" value="${weightValue}" data-bind="weight:${set.id}" aria-label="Weight">
        <button data-action="step-weight" data-set="${set.id}" data-delta="1" aria-label="Increase weight">+</button>
      </div><small class="set-prev">${prevSet ? "Last " + D.weightNumber(prevSet.weightKg, unit) : ""}</small></div>
    <div><div class="stepper">
        <button data-action="step-reps" data-set="${set.id}" data-delta="-1" aria-label="Decrease reps">−</button>
        <input type="number" inputmode="numeric" min="0" value="${set.reps}" data-bind="reps:${set.id}" aria-label="Reps">
        <button data-action="step-reps" data-set="${set.id}" data-delta="1" aria-label="Increase reps">+</button>
      </div><small class="set-prev">${prevSet ? "Last " + prevSet.reps : ""}</small></div>
    <button class="done-btn ${set.done ? "done" : ""}" data-action="toggle-set" data-set="${set.id}" aria-label="Toggle set done">${icon("check")}</button>
  </div>`;
}

function logExerciseHtml(ex) {
  const original = state.exercises.find((e) => e.id === ex.exerciseId);
  const previous = D.lastSession(ex.exerciseId, draft.dateEpochDay, state.workouts, draft.id);
  const suggestion = D.suggestion(original || { defaultReps: ex.sets[0]?.reps || 8, startingWeightKg: 0 }, previous, state.settings.unit);
  const unit = state.settings.unit;
  return `<div class="card log-exercise" data-exercise-id="${ex.id}">
    <div class="log-exercise-head">
      ${photoHtml(original && original.photos && original.photos[0], "photo-thumb")}
      <div><strong>${esc(ex.nameSnapshot)}</strong><small>${esc(D.label(ex.muscleSnapshot))}</small></div>
      <button class="icon-btn danger" data-action="remove-exercise" data-id="${ex.id}" aria-label="Remove exercise">${icon("close")}</button>
    </div>
    <div class="rest-bar"><span class="chip rest">${icon("clock")} Rest ${D.formatRest(ex.restSeconds)}</span>
      <button class="btn btn-ghost" data-action="start-timer" data-id="${ex.id}" data-exercise="${esc(ex.exerciseId)}">Start</button></div>
    <div class="last-line">${previous ? `Last: ${esc(D.lastTimeLine(previous, unit))}` : "First time training this exercise"}</div>
    <div class="suggestion-row"><span>Suggested: <strong>${D.formatWeight(suggestion.weightKg, unit)} × ${suggestion.reps}</strong></span>
      <button class="btn btn-ghost btn-small" data-action="apply-suggestion" data-id="${ex.id}" data-weight="${suggestion.weightKg}" data-reps="${suggestion.reps}">Apply</button></div>
    <div class="set-header"><span>Set</span><span>Weight</span><span>Reps</span><span></span></div>
    ${ex.sets.map((set, i) => setRowHtml(set, ex, i)).join("")}
    <div class="set-actions">
      <button class="link-btn" data-action="copy-previous" data-id="${ex.id}">Copy previous set</button>
      <button class="link-btn" data-action="add-set" data-id="${ex.id}">+ Add set</button>
      <button class="link-btn danger" data-action="delete-last-set" data-id="${ex.id}">Delete set</button>
    </div>
  </div>`;
}

function viewLog() {
  const unit = state.settings.unit;
  const selected = new Set(draft.muscles);
  const candidates = state.exercises.filter((e) => !e.archived && selected.has(e.muscle));
  const isEditing = state.workouts.some((w) => w.id === draft.id);
  return `<div class="appbar">
      <button class="icon-btn" data-action="back" aria-label="Back">${icon("arrow")}</button>
      <div><h1>Log Workout</h1><small>${esc(D.formatFullDate(draft.dateEpochDay))}</small></div>
      ${isEditing ? `<button class="icon-btn danger" data-action="delete-workout" aria-label="Delete workout" title="Delete workout">${icon("close")}</button>` : ""}
    </div>
    <div class="card"><h2>What did you train?</h2>${muscleChips()}</div>
    <div class="section-label">Exercises</div>
    ${candidates.length ? candidates.map((e) => `<button class="exercise-item" data-action="add-exercise" data-id="${e.id}">
        ${photoHtml(e.photos && e.photos[0], "photo-thumb")}
        <span class="exercise-info"><strong>${esc(e.name)}</strong><small>${esc(D.label(e.muscle))} · Rest ${D.formatRest(e.restSeconds)}</small></span>
        ${icon("plus", "lime")}</button>`).join("") : `<p class="muted" style="font-size:13px">Select muscles above to see matching exercises.</p>`}
    <div class="set-actions">
      <button class="link-btn" data-action="library-dialog">+ Add from library</button>
      <button class="link-btn" data-action="new-exercise">+ New exercise</button>
    </div>
    <div class="section-label">Session</div>
    ${draft.exercises.length ? draft.exercises.map(logExerciseHtml).join("") : `<div class="empty">${icon("dumbbell")}<h3>No exercises added</h3><p>Add at least one exercise and complete a set to save.</p></div>`}
    <div class="card">
      <div class="setting-row"><span>Duration (optional)<small>Minutes</small></span>
        <div class="stepper"><button data-action="step-duration" data-delta="-5" aria-label="Decrease duration">−</button>
          <input type="number" min="0" style="width:70px" value="${draft.durationMinutes ?? ""}" placeholder="0" data-bind="duration" aria-label="Duration in minutes">
          <button data-action="step-duration" data-delta="5" aria-label="Increase duration">+</button></div></div>
      <div class="field" style="margin-top:12px"><label for="session-note">Session note</label>
        <textarea id="session-note" placeholder="How did it go?" data-bind="note">${esc(draft.note || "")}</textarea></div>
    </div>
    <div class="sticky-save"><button class="btn btn-primary btn-block" data-action="save-workout">Save Workout</button></div>`;
}

/* ------------------------------------------------------------------ */
/* View: Exercises                                                      */
/* ------------------------------------------------------------------ */
function viewExercises() {
  const query = ui.exerciseSearch.trim().toLowerCase();
  const list = state.exercises.filter((e) => !e.archived)
    .filter((e) => ui.exerciseMuscle === "ALL" || e.muscle === ui.exerciseMuscle)
    .filter((e) => !query || `${e.name} ${e.muscle} ${e.equipment || ""}`.toLowerCase().includes(query));
  const bestFor = (id) => D.bestForExercise(id, today() + 1, state.workouts);
  return `<div class="card-title"><h1>My Exercises</h1><span class="chip">${state.exercises.filter((e) => !e.archived).length}</span></div>
    <div class="search-row"><input type="text" placeholder="Search exercises" value="${esc(ui.exerciseSearch)}" data-bind="exercise-search" aria-label="Search exercises"></div>
    <div class="chip-row" style="margin-bottom:14px">
      <button class="chip ${ui.exerciseMuscle === "ALL" ? "selected" : ""}" data-action="filter-exercise" data-muscle="ALL">All</button>
      ${D.MUSCLES.map((m) => `<button class="chip ${ui.exerciseMuscle === m ? "selected" : ""}" data-action="filter-exercise" data-muscle="${m}">${esc(D.label(m))}</button>`).join("")}
    </div>
    ${list.length ? list.map((e) => {
      const best = bestFor(e.id);
      return `<button class="exercise-item" data-action="edit-exercise" data-id="${e.id}">
        ${photoHtml(e.photos && e.photos[0], "photo-thumb")}
        <span class="exercise-info"><strong>${esc(e.name)}</strong>
          <small>${esc(D.label(e.muscle))}${e.equipment ? ` · ${esc(e.equipment)}` : ""}</small>
          <small>Rest ${D.formatRest(e.restSeconds)} · ${e.defaultSets}×${e.defaultReps}</small></span>
        <span class="exercise-badges">${best ? `<span class="chip pr">PR ${D.weightNumber(best.weightKg, state.settings.unit)} ${state.settings.unit.toLowerCase()}</span>` : ""}</span>
      </button>`;
    }).join("") : `<div class="empty">${icon("dumbbell")}<h2>No exercises yet</h2><p>Add your first exercise to start logging workouts.</p>
        <button class="btn btn-primary" data-action="new-exercise">+ Add Exercise</button></div>`}
    <button class="fab" data-action="new-exercise" aria-label="Add exercise">${icon("plus")}</button>`;
}

/* ------------------------------------------------------------------ */
/* View: Exercise form                                                  */
/* ------------------------------------------------------------------ */
function viewExerciseForm() {
  const unit = state.settings.unit;
  const mainPhoto = form.photos[0];
  return `<div class="appbar">
      <button class="icon-btn" data-action="back" aria-label="Back">${icon("arrow")}</button>
      <div><h1>${form.id ? "Edit Exercise" : "New Exercise"}</h1></div>
      <button class="btn btn-ghost btn-small" data-action="save-exercise">Save</button>
    </div>
    <div class="card"><h2>Photos</h2>
      ${mainPhoto ? `<img class="photo-main" src="${esc(mainPhoto.data)}" alt="Exercise preview">` : ""}
      <div class="photo-actions">
        <button class="btn btn-ghost btn-small" data-action="pick-photo">${icon("plus")} From gallery</button>
        <button class="btn btn-ghost btn-small" data-action="clear-photos">Clear</button>
      </div>
      <div class="photo-strip">${form.photos.map((p, i) => `<div class="photo-wrap">
        <img src="${esc(p.data)}" alt="Photo ${i + 1}"><button class="remove-photo" data-action="remove-photo" data-index="${i}" aria-label="Remove photo">×</button></div>`).join("")}</div>
    </div>
    <div class="card">
      <div class="field"><label for="ex-name">Name *</label><input id="ex-name" type="text" value="${esc(form.name)}" placeholder="e.g. Bench Press" data-bind="name"></div>
      <div class="field-row">
        <div class="field"><label for="ex-muscle">Muscle group</label><select id="ex-muscle" data-bind="muscle">
          ${D.MUSCLES.map((m) => `<option value="${m}" ${form.muscle === m ? "selected" : ""}>${esc(D.label(m))}</option>`).join("")}</select></div>
        <div class="field"><label for="ex-equipment">Equipment</label><input id="ex-equipment" type="text" value="${esc(form.equipment)}" placeholder="Optional" data-bind="equipment"></div>
      </div>
    </div>
    <div class="card"><div class="card-title"><h2>Rest time</h2><span class="chip rest">${icon("clock")} ${D.formatRest(form.restSeconds)}</span></div>
      <div class="stepper"><button data-action="step-rest" data-delta="-15" aria-label="Decrease rest">−</button>
        <input type="text" readonly value="${D.formatRest(form.restSeconds)}" style="text-align:center;font-weight:700">
        <button data-action="step-rest" data-delta="15" aria-label="Increase rest">+</button></div>
      <div class="quick-chips">${[60, 90, 120, 180, 240].map((s) => `<button class="chip ${form.restSeconds === s ? "selected" : ""}" data-action="set-rest" data-seconds="${s}">${D.formatRest(s)}</button>`).join("")}</div>
      <p class="muted" style="font-size:11px;margin:10px 0 0">Range 0:15 – 10:00, step 0:15</p>
    </div>
    <div class="card"><div class="card-title"><h2>Defaults</h2></div>
      <div class="setting-row"><span>Default sets</span><div class="stepper">
        <button data-action="step-form" data-field="defaultSets" data-delta="-1" aria-label="Decrease sets">−</button>
        <input type="number" min="1" value="${form.defaultSets}" data-bind="defaultSets" style="width:64px;text-align:center">
        <button data-action="step-form" data-field="defaultSets" data-delta="1" aria-label="Increase sets">+</button></div></div>
      <div class="setting-row"><span>Default reps</span><div class="stepper">
        <button data-action="step-form" data-field="defaultReps" data-delta="-1" aria-label="Decrease reps">−</button>
        <input type="number" min="1" value="${form.defaultReps}" data-bind="defaultReps" style="width:64px;text-align:center">
        <button data-action="step-form" data-field="defaultReps" data-delta="1" aria-label="Increase reps">+</button></div></div>
      <div class="field" style="margin-top:14px"><label for="ex-weight">Starting weight (${unit.toLowerCase()})</label>
        <input id="ex-weight" type="number" inputmode="decimal" min="0" step="${D.weightStep(unit)}" value="${D.weightNumber(form.startingWeightKg, unit)}" data-bind="starting-weight"></div>
    </div>
    <div class="card"><div class="field" style="margin:0"><label for="ex-notes">Execution cues &amp; notes</label>
      <textarea id="ex-notes" placeholder="Form cues, grip, notes..." data-bind="notes">${esc(form.notes)}</textarea></div></div>
    <button class="btn btn-primary btn-block" data-action="save-exercise">Save Exercise</button>
    ${form.id ? `<button class="btn btn-danger btn-block" style="margin-top:10px" data-action="archive-exercise">Delete Exercise</button>
      <p class="muted" style="font-size:11px;text-align:center;margin-top:8px">Past workouts will keep this exercise in your history.</p>` : ""}`;
}

/* ------------------------------------------------------------------ */
/* View: History                                                        */
/* ------------------------------------------------------------------ */
function historyWorkouts() {
  const q = ui.historyQuery.trim().toLowerCase();
  return state.workouts.filter((w) => {
    if (ui.historyDay !== null && w.dateEpochDay !== ui.historyDay) return false;
    if (ui.historyMuscle !== "ALL" && !(w.muscles || []).includes(ui.historyMuscle) && !(w.exercises || []).some((e) => e.muscleSnapshot === ui.historyMuscle)) return false;
    if (!q) return true;
    const text = `${D.formatFullDate(w.dateEpochDay)} ${(w.muscles || []).join(" ")} ${(w.exercises || []).map((e) => e.nameSnapshot + " " + e.muscleSnapshot).join(" ")} ${w.note || ""}`.toLowerCase();
    return text.includes(q);
  }).sort((a, b) => b.dateEpochDay - a.dateEpochDay);
}

function historyCalendar() {
  const cells = D.monthGrid(ui.historyMonth);
  const workoutDays = new Set(state.workouts.map((w) => w.dateEpochDay));
  const month = ui.historyMonth.getMonth();
  return `<div class="calendar">${["S", "S", "M", "T", "W", "T", "F"].map((d) => `<span class="dow">${d}</span>`).join("")}
    ${cells.map((day) => {
      const date = D.dateFromEpoch(day);
      const blank = date.getMonth() !== month;
      return `<button class="${blank ? "blank" : ""} ${workoutDays.has(day) ? "marked" : ""} ${day === today() ? "today" : ""}" ${blank ? "disabled" : ""} data-action="history-day" data-date="${day}" aria-label="${esc(D.formatFullDate(day))}">${date.getDate()}</button>`;
    }).join("")}</div>`;
}

function viewHistory() {
  const workouts = historyWorkouts();
  const groups = new Map();
  workouts.forEach((w) => {
    const key = D.weekStart(w.dateEpochDay);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w);
  });
  const rows = workouts.map((w) => `<button class="card history-row" data-action="open-day" data-date="${w.dateEpochDay}">
      <span class="date">${esc(D.formatShortDate(w.dateEpochDay))}</span>
      <span class="info"><strong>${(w.exercises || []).length} exercises · ${D.workoutSets(w)} sets</strong>
        <small>${[...new Set((w.exercises || []).map((e) => D.label(e.muscleSnapshot)))].join(", ") || "No muscles"}</small></span>
      <span class="volume">${D.formatVolume(D.workoutVolume(w))}</span></button>`).join("");
  const list = ui.historyMode === "Day" ? rows
    : [...groups.entries()].map(([start, items]) => `<div class="group-week">Week of ${esc(D.formatWeekRange(start))}</div>${items.map((w) => `<button class="card history-row" data-action="open-day" data-date="${w.dateEpochDay}">
        <span class="date">${esc(D.formatShortDate(w.dateEpochDay))}</span>
        <span class="info"><strong>${(w.exercises || []).length} exercises · ${D.workoutSets(w)} sets</strong>
          <small>${[...new Set((w.exercises || []).map((e) => D.label(e.muscleSnapshot)))].join(", ") || "No muscles"}${w.durationMinutes ? ` · ${w.durationMinutes}m` : ""}</small></span>
        <span class="volume">${D.formatVolume(D.workoutVolume(w))}</span></button>`).join("")}`).join("");

  return `<h1 style="margin-bottom:14px">History</h1>
    <div class="segmented">${["Day", "Week", "Month"].map((mode) => `<button class="${ui.historyMode === mode ? "active" : ""}" data-action="history-mode" data-mode="${mode}">${mode}</button>`).join("")}</div>
    <div class="search-row">
      <input type="text" placeholder="Search workouts, muscles, notes" value="${esc(ui.historyQuery)}" data-bind="history-query" aria-label="Search history">
      <input type="date" style="width:150px" data-bind="history-date" aria-label="Jump to date" value="${ui.historyDay !== null ? D.isoDate(ui.historyDay) : ""}">
    </div>
    ${ui.historyDay !== null ? `<button class="chip selected" style="margin-bottom:12px" data-action="clear-history-day">${esc(D.formatFullDate(ui.historyDay))} ✕</button>` : ""}
    <div class="chip-row" style="margin-bottom:14px">
      <button class="chip ${ui.historyMuscle === "ALL" ? "selected" : ""}" data-action="filter-history" data-muscle="ALL">All</button>
      ${D.MUSCLES.map((m) => `<button class="chip ${ui.historyMuscle === m ? "selected" : ""}" data-action="filter-history" data-muscle="${m}">${esc(D.label(m))}</button>`).join("")}
    </div>
    ${ui.historyMode !== "Day" ? `<div class="card"><div class="card-title" style="margin-bottom:10px">
      <button class="icon-btn" data-action="history-month-prev" aria-label="Previous month">‹</button>
      <strong>${esc(new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(ui.historyMonth))}</strong>
      <button class="icon-btn" data-action="history-month-next" aria-label="Next month">›</button>
    </div>${historyCalendar()}</div>` : ""}
    ${list || `<div class="empty">${icon("chart")}<h2>No workouts yet</h2><p>Log a workout to see it here.</p>
      <button class="btn btn-primary" data-action="tab" data-route="week">Go to Week</button></div>`}`;
}

/* ------------------------------------------------------------------ */
/* View: Settings                                                       */
/* ------------------------------------------------------------------ */
function viewSettings() {
  const s = state.settings;
  const toggle = (key) => `<button class="toggle ${s[key] ? "on" : ""}" data-action="toggle-setting" data-key="${key}" role="switch" aria-checked="${!!s[key]}" aria-label="${esc(D.label(key))}"></button>`;
  return `<h1 style="margin-bottom:16px">Settings</h1>
    <div class="card"><div class="card-title"><h2>Units</h2></div>
      <div class="segmented mini">${["KG", "LB"].map((u) => `<button class="${s.unit === u ? "active" : ""}" data-action="set-unit" data-unit="${u}">${u === "KG" ? "kg" : "lb"}</button>`).join("")}</div>
      <p class="muted" style="font-size:11px;margin:10px 0 0">Stored in kilograms, converted for display and input.</p></div>
    <div class="card"><div class="card-title"><h2>Rest timer</h2></div>
      <div class="setting-row"><span>Sound</span>${toggle("restSound")}</div>
      <div class="setting-row"><span>Vibration</span>${toggle("restVibration")}</div></div>
    <div class="card"><div class="card-title"><h2>Reminders</h2></div>
      <div class="setting-row"><span>Reminders</span>${toggle("remindersEnabled")}</div>
      <div class="setting-row"><span>Time</span><input type="time" style="width:120px" value="${esc(s.reminderTime)}" data-bind="reminder-time" aria-label="Reminder time"></div>
      <div style="margin-top:12px"><span class="muted" style="font-size:12px;font-weight:600">Reminder days</span>
        <div class="day-toggles" style="margin-top:8px">${["S", "S", "M", "T", "W", "T", "F"].map((labelText, day) => `<button class="${s.reminderDays.includes(day) ? "on" : ""}" data-action="toggle-day" data-day="${day}" aria-label="Day ${day}">${labelText}</button>`).join("")}</div></div>
      <div class="setting-row" style="margin-top:10px"><span>Remind me if I haven't logged today</span>${toggle("reminderOnlyIfNotLogged")}</div>
      <p class="muted" style="font-size:11px;margin:8px 0 0">Reminders fire while IronLog is open.</p></div>
    <div class="card"><div class="card-title"><h2>Data</h2></div>
      <div class="setting-row"><span>Export backup</span><button class="btn btn-ghost btn-small" data-action="export">${icon("download")} Export</button></div>
      <div class="setting-row"><span>Import backup</span><button class="btn btn-ghost btn-small" data-action="import">${icon("plus")} Import</button></div>
      <p class="muted" style="font-size:11px;margin:12px 0 0">All data is stored only on this device.</p></div>
    <div class="card"><div class="card-title"><h2>About</h2></div>
      <div class="setting-row"><span>IronLog Web<small>Version 1.0.0</small></span></div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">Offline by design. No account, no cloud, no ads.</p></div>`;
}

/* ------------------------------------------------------------------ */
/* Sheets                                                              */
/* ------------------------------------------------------------------ */
function openStreakSheet() {
  const stats = D.streak(state.workouts, today());
  const grid = D.monthGrid(new Date());
  const workoutDays = new Set(state.workouts.map((w) => w.dateEpochDay));
  openOverlay(`<div class="sheet" role="dialog" aria-modal="true" aria-label="Streak">
    <div class="sheet-head"><h2>Streak</h2><button class="icon-btn" data-action="close-overlay" aria-label="Close">${icon("close")}</button></div>
    <div class="streak-stats"><div class="streak-stat"><strong>${stats.current}</strong><small>Current</small></div>
      <div class="streak-stat"><strong>${stats.best}</strong><small>Best</small></div></div>
    <p class="muted" style="font-size:12px">The chain breaks only after more than 2 consecutive rest days.</p>
    <div class="calendar">${["S", "S", "M", "T", "W", "T", "F"].map((d) => `<span class="dow">${d}</span>`).join("")}
      ${grid.map((day) => {
        const date = D.dateFromEpoch(day);
        const blank = date.getMonth() !== new Date().getMonth();
        return `<button class="${blank ? "blank" : ""} ${workoutDays.has(day) ? "marked" : ""} ${day === today() ? "today" : ""}" ${blank ? "disabled" : ""}>${date.getDate()}</button>`;
      }).join("")}</div>
  </div>`);
}

function openLibraryDialog() {
  const list = state.exercises.filter((e) => !e.archived);
  openOverlay(`<div class="sheet" role="dialog" aria-modal="true" aria-label="Add from library">
    <div class="sheet-head"><h2>Add from library</h2><button class="icon-btn" data-action="close-overlay" aria-label="Close">${icon("close")}</button></div>
    <div class="search-row"><input type="text" id="library-search" placeholder="Search exercises"></div>
    <div id="library-results">${libraryResults(list)}</div>
  </div>`);
}

function libraryResults(list) {
  return list.length ? list.map((e) => `<button class="exercise-item" data-action="add-library-exercise" data-id="${e.id}">
      ${photoHtml(e.photos && e.photos[0], "photo-thumb")}
      <span class="exercise-info"><strong>${esc(e.name)}</strong><small>${esc(D.label(e.muscle))}</small></span>${icon("plus", "lime")}</button>`).join("")
    : `<p class="muted">No exercises found.</p>`;
}

function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.type = "sine"; osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.start(); osc.stop(ctx.currentTime + 0.26);
    osc.onended = () => ctx.close();
  } catch (_) { /* audio unavailable */ }
}

function notify(title, body) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try { new Notification(title, { body, tag: "ironlog" }); } catch (_) { /* some browsers require SW */ }
}

async function askNotifications() {
  if (typeof Notification !== "undefined" && Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch (_) { /* denied */ }
  }
}

function startTimer(exerciseId) {
  const original = state.exercises.find((e) => e.id === exerciseId);
  const ex = draft.exercises.find((e) => e.exerciseId === exerciseId);
  const total = D.clamp(original?.restSeconds || ex?.restSeconds || 180, 15, 600);
  const nextIndex = ex.sets.findIndex((s) => !s.done);
  const nextSet = nextIndex >= 0 ? ex.sets[nextIndex] : null;
  const previous = D.lastSession(ex.exerciseId, draft.dateEpochDay, state.workouts, draft.id);
  const lastIndex = previous ? previous.exercise.sets.filter((s) => s.done)[nextIndex] : null;
  timer = {
    name: ex.nameSnapshot, total, remaining: total,
    endAt: Date.now() + total * 1000, paused: false,
    next: nextSet ? `Next: Set ${nextIndex + 1} — ${D.formatWeight(nextSet.weightKg, state.settings.unit)} × ${nextSet.reps}` : "All sets complete",
    last: lastIndex ? `Last time Set ${nextIndex + 1}: ${D.formatWeight(lastIndex.weightKg, state.settings.unit)} × ${lastIndex.reps}` : "",
    interval: null
  };
  openOverlay(`<div class="sheet" role="dialog" aria-modal="true" aria-label="Rest timer">
    <div class="sheet-head"><h2>${esc(timer.name)}</h2><button class="icon-btn" data-action="close-overlay" aria-label="Close">${icon("close")}</button></div>
    <div class="timer-ring"><svg viewBox="0 0 220 220"><circle class="track" cx="110" cy="110" r="96"></circle>
      <circle class="progress" cx="110" cy="110" r="96" stroke-dasharray="603" stroke-dashoffset="0"></circle></svg>
      <div class="timer-time"><strong id="timer-time">${D.formatRest(total)}</strong><small>of ${D.formatRest(total)}</small></div></div>
    <div class="timer-actions">
      <button class="btn btn-ghost btn-small" data-action="timer-adjust" data-delta="-15">−15s</button>
      <button class="btn btn-ghost btn-small" data-action="timer-adjust" data-delta="15">+15s</button>
      <button class="btn btn-ghost btn-small" data-action="timer-pause">Pause</button>
      <button class="btn btn-ghost btn-small" data-action="timer-skip">Skip</button>
    </div>
    <div class="timer-info" id="timer-next">${esc(timer.next)}</div>
    ${timer.last ? `<div class="timer-info">${esc(timer.last)}</div>` : ""}
  </div>`);
  timer.interval = setInterval(tickTimer, 250);
  askNotifications();
  updateTimerDom();
}

function updateTimerDom() {
  if (!timer) return;
  const el = $("#timer-time");
  if (!el) return;
  el.textContent = D.formatRest(timer.remaining);
  el.classList.toggle("pulse", timer.remaining <= 5 && timer.remaining > 0 && !timer.paused);
  const progress = $(".progress");
  if (progress) progress.setAttribute("stroke-dashoffset", String(603 * (1 - timer.remaining / timer.total)));
}

function tickTimer() {
  if (!timer || timer.paused) return;
  timer.remaining = Math.max(0, (timer.endAt - Date.now()) / 1000);
  updateTimerDom();
  if (timer.remaining <= 0) finishTimer(false);
}

function finishTimer(skipped) {
  if (!timer) return;
  clearInterval(timer.interval);
  const wasPaused = timer.paused;
  timer = null;
  closeOverlay();
  if (!skipped && !wasPaused) {
    if (state.settings.restVibration && navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (state.settings.restSound) beep();
    notify("Rest over", "Your next set is ready.");
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */
function saveWorkout() {
  const validExercises = draft.exercises.filter((e) => (e.sets || []).some((s) => s.done));
  if (!validExercises.length) { toast("Add at least one exercise with a completed set"); return; }
  draft.exercises = draft.exercises.filter((e) => (e.sets || []).length);
  draft.muscles = [...new Set([...draft.muscles, ...draft.exercises.map((e) => e.muscleSnapshot)])];
  draft.exercises.forEach((ex, i) => { ex.position = i; ex.sets.forEach((s, j) => { s.setIndex = j; }); });
  draft.updatedAt = Date.now();
  const index = state.workouts.findIndex((w) => w.id === draft.id);
  const clean = JSON.parse(JSON.stringify(draft));
  delete clean.origin;
  if (index >= 0) state.workouts[index] = clean; else state.workouts.push(clean);
  if (!persist()) return;
  dirty = false;
  toast("Workout saved");
  go(draft.origin === "history" ? "history" : "week", { force: true });
}

function saveExercise() {
  if (!form.name.trim()) { toast("Name is required"); return; }
  const duplicate = state.exercises.some((e) => !e.archived && e.id !== form.id && e.name.trim().toLowerCase() === form.name.trim().toLowerCase());
  if (duplicate) { toast("An exercise with that name already exists"); return; }
  form.restSeconds = D.clamp(form.restSeconds, 15, 600);
  form.defaultSets = D.clamp(Math.round(form.defaultSets) || 3, 1, 20);
  form.defaultReps = D.clamp(Math.round(form.defaultReps) || 8, 1, 100);
  const clean = JSON.parse(JSON.stringify(form));
  delete clean.origin;
  const index = state.exercises.findIndex((e) => e.id === clean.id);
  if (!clean.id) clean.id = D.uid();
  if (index >= 0) state.exercises[index] = clean; else state.exercises.push(clean);
  if (!persist()) return;
  dirty = false;
  toast("Exercise saved");
  go(form.origin === "log" ? "log" : "exercises", { date: draft?.dateEpochDay, force: true });
}

function exportBackup() {
  const blob = new Blob([store.exportBackup(state)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ironlog-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Backup exported");
}

function handleImport(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let imported;
    try { imported = store.parseBackup(String(reader.result)); }
    catch (error) { toast(`Import failed: ${error.message}`); return; }
    confirmAction("Replace all data?", "This will replace all current exercises, workouts and settings.", () => {
      state = imported;
      if (!persist()) return;
      render();
      toast("Backup restored");
    }, true);
  };
  reader.onerror = () => toast("Could not read that file");
  reader.readAsText(file);
}

/* ------------------------------------------------------------------ */
/* Event delegation                                                    */
/* ------------------------------------------------------------------ */
const actions = {
  tab: (el) => go(el.dataset.route),
  "week-prev": () => { weekOffset--; render(); },
  "week-next": () => { if (weekOffset < 0) { weekOffset++; render(); } },
  "week-current": () => { weekOffset = 0; render(); },
  "open-day": (el) => go("log", { date: Number(el.dataset.date), origin: route.name }),
  back: () => {
    if (route.name === "exercise-form") go(route.origin || "exercises", { date: route.date, force: false });
    else go(draft?.origin || "week", { force: false });
  },
  "open-streak": openStreakSheet,
  "close-overlay": closeOverlay,
  confirm: () => { const action = pendingConfirm; pendingConfirm = null; closeOverlay(); if (action) action(); },
  "toggle-muscle": (el) => {
    const muscle = el.dataset.muscle;
    draft.muscles = draft.muscles.includes(muscle) ? draft.muscles.filter((m) => m !== muscle) : [...draft.muscles, muscle];
    dirty = true; render({ preserveScroll: true });
  },
  "add-exercise": (el) => {
    const exercise = state.exercises.find((e) => e.id === el.dataset.id);
    if (!exercise) return;
    if (draft.exercises.some((e) => e.exerciseId === exercise.id)) { toast("Already in this workout"); return; }
    draft.exercises.push(newWorkoutExercise(exercise));
    if (!draft.muscles.includes(exercise.muscle)) draft.muscles.push(exercise.muscle);
    dirty = true; render({ preserveScroll: true });
  },
  "library-dialog": openLibraryDialog,
  "add-library-exercise": (el) => {
    const exercise = state.exercises.find((e) => e.id === el.dataset.id);
    if (!exercise) return;
    if (draft.exercises.some((e) => e.exerciseId === exercise.id)) { toast("Already in this workout"); return; }
    draft.exercises.push(newWorkoutExercise(exercise));
    if (!draft.muscles.includes(exercise.muscle)) draft.muscles.push(exercise.muscle);
    dirty = true; closeOverlay(); render({ preserveScroll: true });
  },
  "new-exercise": () => go("exercise-form", { origin: route.name, date: draft?.dateEpochDay }),
  "remove-exercise": (el) => {
    draft.exercises = draft.exercises.filter((e) => e.id !== el.dataset.id);
    dirty = true; render({ preserveScroll: true });
  },
  "step-weight": (el) => {
    const set = draft.exercises.flatMap((e) => e.sets).find((s) => s.id === el.dataset.set);
    if (set) { set.weightKg = Math.max(0, D.round1(set.weightKg + Number(el.dataset.delta) * D.weightStep(state.settings.unit))); dirty = true; render({ preserveScroll: true }); }
  },
  "step-reps": (el) => {
    const set = draft.exercises.flatMap((e) => e.sets).find((s) => s.id === el.dataset.set);
    if (set) { set.reps = Math.max(0, set.reps + Number(el.dataset.delta)); dirty = true; render({ preserveScroll: true }); }
  },
  "toggle-set": (el) => {
    const set = draft.exercises.flatMap((e) => e.sets).find((s) => s.id === el.dataset.set);
    if (set) { set.done = !set.done; dirty = true; render({ preserveScroll: true }); }
  },
  "apply-suggestion": (el) => {
    const ex = draft.exercises.find((e) => e.id === el.dataset.id);
    if (ex) { ex.sets.forEach((s) => { s.weightKg = Number(el.dataset.weight); s.reps = Number(el.dataset.reps); }); dirty = true; render({ preserveScroll: true }); }
  },
  "copy-previous": (el) => {
    const ex = draft.exercises.find((e) => e.id === el.dataset.id);
    if (!ex) return;
    const previous = D.lastSession(ex.exerciseId, draft.dateEpochDay, state.workouts, draft.id);
    const source = previous ? previous.exercise.sets.filter((s) => s.done).at(-1) : null;
    if (!source) { toast("No previous set to copy"); return; }
    ex.sets.push({ id: D.uid(), setIndex: ex.sets.length, weightKg: source.weightKg, reps: source.reps, done: false });
    dirty = true; render({ preserveScroll: true });
  },
  "add-set": (el) => {
    const ex = draft.exercises.find((e) => e.id === el.dataset.id);
    if (!ex) return;
    const last = ex.sets.at(-1);
    ex.sets.push({ id: D.uid(), setIndex: ex.sets.length, weightKg: last?.weightKg ?? 0, reps: last?.reps ?? 8, done: false });
    dirty = true; render({ preserveScroll: true });
  },
  "delete-last-set": (el) => {
    const ex = draft.exercises.find((e) => e.id === el.dataset.id);
    if (ex && ex.sets.length > 1) { ex.sets.pop(); dirty = true; render({ preserveScroll: true }); }
    else toast("Keep at least one set");
  },
  "step-duration": (el) => {
    draft.durationMinutes = Math.max(0, (Number(draft.durationMinutes) || 0) + Number(el.dataset.delta));
    dirty = true; render({ preserveScroll: true });
  },
  "save-workout": saveWorkout,
  "delete-workout": () => confirmAction("Delete workout?", "This workout will be permanently removed.", () => {
    state.workouts = state.workouts.filter((w) => w.id !== draft.id);
    persist(); go("week", { force: true }); toast("Workout deleted");
  }, true),
  "start-timer": (el) => startTimer(el.dataset.exercise),
  "timer-adjust": (el) => { if (timer) { timer.remaining = Math.max(0, timer.remaining + Number(el.dataset.delta)); timer.endAt = Date.now() + timer.remaining * 1000; updateTimerDom(); } },
  "timer-pause": () => {
    if (!timer) return;
    if (timer.paused) { timer.paused = false; timer.endAt = Date.now() + timer.remaining * 1000; }
    else { timer.remaining = Math.max(0, (timer.endAt - Date.now()) / 1000); timer.paused = true; }
    const btn = $("[data-action='timer-pause']");
    if (btn) btn.textContent = timer.paused ? "Resume" : "Pause";
  },
  "timer-skip": () => finishTimer(true),
  "edit-exercise": (el) => go("exercise-form", { id: el.dataset.id, origin: "exercises" }),
  "save-exercise": saveExercise,
  "pick-photo": () => $("#photo-input").click(),
  "clear-photos": () => { form.photos = []; dirty = true; render({ preserveScroll: true }); },
  "remove-photo": (el) => { form.photos.splice(Number(el.dataset.index), 1); dirty = true; render({ preserveScroll: true }); },
  "step-rest": (el) => { form.restSeconds = D.clamp(form.restSeconds + Number(el.dataset.delta), 15, 600); dirty = true; render({ preserveScroll: true }); },
  "set-rest": (el) => { form.restSeconds = Number(el.dataset.seconds); dirty = true; render({ preserveScroll: true }); },
  "step-form": (el) => { form[el.dataset.field] = Math.max(1, form[el.dataset.field] + Number(el.dataset.delta)); dirty = true; render({ preserveScroll: true }); },
  "archive-exercise": () => confirmAction("Delete exercise?", "Past workouts will keep this exercise in your history.", () => {
    const ex = state.exercises.find((e) => e.id === form.id);
    if (ex) { ex.archived = true; persist(); }
    go("exercises", { force: true }); toast("Exercise archived");
  }, true),
  "filter-exercise": (el) => { ui.exerciseMuscle = el.dataset.muscle; render({ preserveScroll: true }); },
  "history-mode": (el) => { ui.historyMode = el.dataset.mode; render({ preserveScroll: true }); },
  "filter-history": (el) => { ui.historyMuscle = el.dataset.muscle; render({ preserveScroll: true }); },
  "history-month-prev": () => { ui.historyMonth = new Date(ui.historyMonth.getFullYear(), ui.historyMonth.getMonth() - 1, 1); render({ preserveScroll: true }); },
  "history-month-next": () => { ui.historyMonth = new Date(ui.historyMonth.getFullYear(), ui.historyMonth.getMonth() + 1, 1); render({ preserveScroll: true }); },
  "history-day": (el) => go("log", { date: Number(el.dataset.date), origin: "history" }),
  "clear-history-day": () => { ui.historyDay = null; render({ preserveScroll: true }); },
  "set-unit": (el) => { state.settings.unit = el.dataset.unit; persist(); render({ preserveScroll: true }); },
  "toggle-setting": async (el) => {
    const key = el.dataset.key;
    state.settings[key] = !state.settings[key];
    persist();
    if (key === "remindersEnabled" && state.settings[key]) await askNotifications();
    render({ preserveScroll: true });
  },
  "toggle-day": (el) => {
    const day = Number(el.dataset.day);
    const days = state.settings.reminderDays;
    state.settings.reminderDays = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    persist(); render({ preserveScroll: true });
  },
  export: exportBackup,
  import: () => $("#import-file").click()
};

document.addEventListener("click", (event) => {
  const el = event.target.closest("[data-action]");
  if (!el) {
    if (event.target.id === "overlay") closeOverlay();
    return;
  }
  event.preventDefault();
  const handler = actions[el.dataset.action];
  if (handler) handler(el);
});

document.addEventListener("input", (event) => {
  const el = event.target;
  const bind = el.dataset ? el.dataset.bind : null;
  if (!bind) {
    if (el.id === "library-search") {
      const q = el.value.toLowerCase();
      $("#library-results").innerHTML = libraryResults(state.exercises.filter((e) => !e.archived && `${e.name} ${e.muscle}`.toLowerCase().includes(q)));
    }
    return;
  }
  if (bind.startsWith("weight:")) {
    const set = draft?.exercises.flatMap((e) => e.sets).find((s) => s.id === bind.slice(7));
    if (set) { set.weightKg = Math.max(0, D.weightToKg(Number(el.value) || 0, state.settings.unit)); dirty = true; }
  } else if (bind.startsWith("reps:")) {
    const set = draft?.exercises.flatMap((e) => e.sets).find((s) => s.id === bind.slice(5));
    if (set) { set.reps = Math.max(0, Math.round(Number(el.value) || 0)); dirty = true; }
  } else if (bind === "duration") {
    if (draft) { draft.durationMinutes = Math.max(0, Math.round(Number(el.value) || 0)); dirty = true; }
  } else if (bind === "note") {
    if (draft) { draft.note = el.value; dirty = true; }
  } else if (bind === "exercise-search") {
    ui.exerciseSearch = el.value; render({ preserveScroll: true });
  } else if (bind === "history-query") {
    ui.historyQuery = el.value; render({ preserveScroll: true });
  } else if (bind === "name") {
    if (form) { form.name = el.value; dirty = true; }
  } else if (bind === "equipment") {
    if (form) { form.equipment = el.value; dirty = true; }
  } else if (bind === "notes") {
    if (form) { form.notes = el.value; dirty = true; }
  } else if (bind === "muscle") {
    if (form) { form.muscle = el.value; dirty = true; }
  } else if (bind === "starting-weight") {
    if (form) { form.startingWeightKg = Math.max(0, D.weightToKg(Number(el.value) || 0, state.settings.unit)); dirty = true; }
  } else if (bind === "defaultSets" || bind === "defaultReps") {
    if (form) { form[bind] = Math.max(1, Math.round(Number(el.value) || 1)); dirty = true; }
  }
});

document.addEventListener("change", (event) => {
  const el = event.target;
  if (el.id === "photo-input" && form) {
    [...(el.files || [])].forEach((file) => fileToPhoto(file).then((photo) => {
      form.photos.push(photo); dirty = true; render({ preserveScroll: true });
    }).catch(() => toast("Could not read that image")));
    el.value = "";
  }
  if (el.id === "import-file") { handleImport(el.files && el.files[0]); el.value = ""; }
  if (el.dataset && el.dataset.bind === "reminder-time") {
    state.settings.reminderTime = el.value || "18:00"; persist();
  }
  if (el.dataset && el.dataset.bind === "history-date" && el.value) {
    const [y, m, d] = el.value.split("-").map(Number);
    ui.historyDay = D.epochFromDate(new Date(y, m - 1, d));
    ui.historyMonth = new Date(y, m - 1, 1);
    ui.historyMode = "Day";
    render({ preserveScroll: true });
  }
});

let touchStartX = null;
document.addEventListener("touchstart", (event) => {
  const row = event.target.closest("[data-set-row]");
  if (row) touchStartX = event.touches[0].clientX;
}, { passive: true });
document.addEventListener("touchend", (event) => {
  if (touchStartX === null) return;
  const row = event.target.closest("[data-set-row]");
  const delta = touchStartX - (event.changedTouches[0]?.clientX ?? touchStartX);
  touchStartX = null;
  if (!row || delta < 70 || !draft) return;
  const id = row.dataset.setRow;
  draft.exercises.forEach((ex) => { ex.sets = ex.sets.filter((s) => s.id !== id); });
  dirty = true; render({ preserveScroll: true });
  toast("Set deleted");
}, { passive: true });

window.addEventListener("hashchange", () => {
  const name = location.hash.slice(1);
  if (["week", "exercises", "history", "settings"].includes(name) && name !== route.name) go(name);
});

/* Reminders while the app is open */
setInterval(() => {
  const s = state.settings;
  if (!s.remindersEnabled || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const now = new Date();
  if (!s.reminderDays.includes(now.getDay())) return;
  const [h, m] = (s.reminderTime || "18:00").split(":").map(Number);
  if (now.getHours() !== h || now.getMinutes() !== m) return;
  const day = today();
  if (reminderShownDay === day) return;
  if (s.reminderOnlyIfNotLogged && state.workouts.some((w) => w.dateEpochDay === day && D.hasDoneSets(w))) return;
  reminderShownDay = day;
  notify("Time to train 💪", "Log today's workout in IronLog.");
}, 30000);

/* Keep the week fresh across midnight / resume */
window.addEventListener("focus", () => { if (route.name === "week") render({ preserveScroll: true }); });
setInterval(() => { if (route.name === "week") render({ preserveScroll: true }); }, 60000);

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.protocol === "http:")) {
  navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("IronLog: service worker not registered", error));
}

render();
