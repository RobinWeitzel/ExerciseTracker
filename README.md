# Exercise Tracker

A small workout log that runs entirely in the browser and is hosted on GitHub Pages.
Workouts are typed in from a training notebook, kept in the browser's own database
(IndexedDB) and exported as a CSV for analysis in pandas. Nothing is uploaded anywhere.

## Using it

On the first visit the app asks whether to **load demo data** (a made-up year of training:
12 mesocycles rotating hypertrophy, strength and peaking blocks with deloads, 4 workouts a
week, 14 exercises, prescribed and actual RPE on every set, a holiday and a sick week) or to
**start clean**. *Remove demo data* (in the banner or under *Data*) removes only the demo
workouts and the demo blocks and exercises your own workouts don't use, so workouts logged
on top of the demo stay. *Data → Reset* deletes everything in the browser and shows the
welcome choice again.

- **Log**: pick the date (the training block, week and deload flag fill in from it), add
  exercises and type the sets. The quick-entry box understands
  notebook notation, so `100 1x3@7, 90 4x5@7,7,8,8` becomes one set of 3 at 100 and four
  sets of 5 at 90 with RPE 7, 7, 8, 8. Every set can be edited in the table afterwards.
  "Last time" shows what you did for that exercise before and can copy it.
  Each set has a prescribed (target) and an actual RPE; `90 4x5@8>7,7,8,8` fills both.
  Session RPE and duration are optional.
  Shortcuts: `Ctrl+Enter` adds an exercise, `Ctrl+S` saves, `Enter` in a set field jumps to the
  same field of the next set (or adds one). The unsaved workout survives a reload.
- **History**: workouts grouped by week with their block, with Edit, Repeat (start a new workout
  with the same sets) and Delete (with Undo).
- **Progress**: estimated 1RM, heaviest set, volume, reps, sets or average RPE for one exercise over
  time. Combine all variations, compare them side by side, or pick one. Also shows rep maxes,
  bodyweight and working sets per week by category.
- **RPE**: RPE statistics for all exercises or one exercise/variation, filtered by time and block:
  - *Planned vs actual*: RPE minus target per workout, by prescribed RPE (does "8" usually become
    8.5?) and by exercise.
  - *Within a workout*: RPE by set number within straight sets (fatigue across sets, next to the
    target), RPE drift over time (4×5 @ 7, 7, 8, 8 drifts +1), and RPE by the exercise's
    position in the workout.
  - *Strength and readiness*: harder or easier than expected per workout (see below), RPE at a
    fixed weight × reps over time, and the heaviest weight for N reps at or below an RPE.
  - *Mesocycles*: a metric per week of the block (average RPE, target, RPE vs target, RPE vs
    expected, hard sets, best e1RM), one line per block, plus a block comparison table.
  - RPE distribution, hard sets (RPE ≥ 7) per week by category, weekly session load
    (session RPE × minutes).

  Numbers that rest on fewer than 3 sets are greyed out or left out.
- **Library**: training blocks (name, start, weeks, deload weeks, notes), categories, exercises and variations. Rename something to an existing name to
  merge the two (e.g. fix a typo'd exercise).
- **Data**: CSV export and import, default unit, extra set columns (RIR, rest, tempo, time,
  distance, notes), demo data.

### Data model

```
Category ─< Exercise ─< Variation          e.g. Shoulders > OHP > Seated dumbbell
Block (name, start Monday, weeks, deload weeks)  e.g. Block 3: 4 weeks, deload in week 4
Workout (date, block, block week, deload, bodyweight, session RPE, duration, notes)
  └─< Entry (exercise, variation?, unit, notes)     one exercise done in that workout
        └─< Set (type, weight, reps, target RPE, RPE, RIR, rest, tempo, time, distance, notes)
```

A blank variation means the standard form of the exercise. Set types are `working`, `warmup`,
`top`, `backoff`, `drop` and `amrap`. Warm-ups are left out of all progress numbers.

### Quick-entry syntax

| You type | You get |
|---|---|
| `100 1x3@7, 90 4x5@7,7,8,8` | 1×3 at 100 (RPE 7), 4×5 at 90 with one RPE per set |
| `4x5@8` | 4×5 at RPE 8, same weight as the set before |
| `60kg 3x10 @ 8; 50 2x12` | a unit sets the exercise's unit; `;` or a new line separates groups |
| `w 40 2x5, t 100 1x3@8, b 90 3x5` | set types: `w` warm-up, `t` top, `b` back-off, `d` drop, `a` AMRAP |
| `90 4x5@8>7,7,8,8` | target RPE 8 (from the program), actual 7, 7, 8, 8 |
| `90 4x5@8>` | only the target; type the actual RPEs in the table |
| `bw 3x8@9` | bodyweight (weight 0; log added weight as the weight) |

Use a dot for decimals (`7.5`): commas separate values.

## The CSV

One row per set. It is both the analysis file and the backup: importing it restores everything
(in *Add* mode a workout with the same `workout_id` is replaced, so re-importing is safe).

| Column | Meaning |
|---|---|
| `workout_id`, `entry_id` | stable ids, used to update on re-import |
| `date`, `weekday` | `YYYY-MM-DD`, `Mon`… |
| `block`, `block_week`, `deload` | training block name, week of the block, `true`/`false` |
| `bodyweight`, `bodyweight_unit`, `session_rpe`, `duration_min`, `workout_notes` | per workout (repeated on each row) |
| `exercise_order`, `category`, `exercise`, `variation`, `entry_notes` | per exercise; blank variation = standard |
| `set_no`, `set_type`, `weight`, `unit`, `reps`, `target_rpe`, `rpe`, `rir`, `rest_sec`, `tempo`, `duration_sec`, `distance_m`, `set_notes` | the set as logged |
| `working_set_no` | derived: set number counting working sets only |
| `weight_kg`, `volume_kg`, `e1rm_kg` | derived, always kg |
| `rpe_vs_target` | derived: `rpe − target_rpe` (positive = harder than prescribed) |
| `expected_rpe`, `rpe_vs_expected` | derived, see below (positive = harder than expected) |

Derived columns are ignored on import.

`e1rm_kg` is Epley's formula with the reps in reserve added to the reps done (RIR if logged,
otherwise 10 − RPE): `weight × (1 + (reps + RIR) / 30)`.

**Expected RPE.** For each working set: take the best session e1RM for the same exercise and
variation in the 6 weeks before that day, leaving out deload weeks (at least two earlier
sessions needed). Inverting Epley gives how many reps were possible at that weight; the reps
done subtracted from that is the expected RIR, and `10 − RIR` the expected RPE. The best
session (not the average) is used because an average lags behind while you get stronger and
is pulled down by deloads. Treat `rpe_vs_expected` as a relative signal: a run of positive
workouts means more fatigue than usual.

```python
import pandas as pd

df = pd.read_csv("exercise-log.csv", parse_dates=["date"])
work = df[df.set_type != "warmup"]

ohp = work[work.exercise == "OHP"]
ohp.groupby("date").e1rm_kg.max().plot()                     # all OHP variations
ohp.fillna({"variation": "Standard"}).pivot_table(           # one line per variation
    index="date", columns="variation", values="e1rm_kg", aggfunc="max").plot(marker="o")

# RPE vs prescription per week of each block
work.pivot_table(index="block_week", columns="block", values="rpe_vs_target", aggfunc="mean")
```

A CSV from somewhere else also imports, as long as it has at least `date` and `exercise`
columns (plus whichever set columns it has). Rows are grouped into workouts by date.
Units may be written `kg` or `lb` (also `lbs`, `pounds`, any case); a date that doesn't exist
or an unknown unit stops the import with the line number.

## On a phone

The layout adapts to phones: a tab bar at the bottom, sets as compact rows (weight, reps,
target, RPE on one line), and a save bar that stays in reach. In Safari use *Share → Add to
Home Screen* (Chrome: menu → *Install app*): it then opens full screen and works offline.

Each device keeps its own data; they do not sync. To move workouts between laptop and phone,
download the CSV on one and import it on the other with *Add to my data* (workouts with the
same `workout_id` are updated, new ones added).

## Keeping the data safe

The data lives in this browser's storage for this site only. Clearing site data, or using a
different browser or device, means starting empty. Safari can clear site data after 7 days
without a visit unless the app is added to the home screen. The app asks the browser to keep the data
and shows a reminder when changes haven't been exported for a week. Keep the CSVs somewhere safe.

## Hosting on GitHub Pages

The site is plain HTML, CSS and JavaScript modules with no build step.

1. Merge into `main`.
2. In the repository: **Settings → Pages → Build and deployment → Deploy from a branch**,
   branch `main`, folder `/ (root)`.
3. The app is then at `https://<user>.github.io/ExerciseTracker/`.

## Development

```sh
npm start        # serves the folder on http://localhost:8000 (needs Python 3)
npm test         # unit tests for the parser, CSV round trip, calculations and offline cache (Node 22+)
```

The tests also run on GitHub on every push and pull request (`.github/workflows/test.yml`).

Code layout:

| File | What it does |
|---|---|
| `js/app.js` | entry point: the router between pages, start-up |
| `js/store.js` | shared state (data, settings), `route()` for re-rendering, small helpers |
| `js/log.js` | the Log page: workout editor, the unsaved draft |
| `js/history.js`, `js/progress.js`, `js/rpe.js`, `js/library.js` | one page each |
| `js/data.js` | the Data page: CSV export/import, settings, demo data, reset; the top banner |
| `js/welcome.js` | the first-visit choice between demo data and a clean start |
| `js/model.js` | data shapes, e1RM, CSV rows, blocks, demo-data bookkeeping (no DOM) |
| `js/parser.js`, `js/csv.js`, `js/analysis.js` | quick entry, CSV reading/writing, statistics (no DOM) |
| `js/charts.js`, `js/ui.js` | SVG charts; DOM helpers and dialogs |
| `js/db.js` | IndexedDB, with an in-memory fallback |
| `js/demo.js` | made-up demo data |
| `sw.js` | offline cache of the app files: list new files in `FILES` and bump `CACHE` (a test checks) |
| `manifest.webmanifest`, `icons/` | install as an app |

Pages only import `store.js` and the helpers, never `app.js`, so there are no circular imports
(a test checks this too).

### Adding another way to enter workouts

Anything that produces "named" workouts can be imported. Exercises are given by name and
missing categories, exercises and variations are created (see `resolveNamedWorkout` in
`js/model.js`):

```json
{ "date": "2026-12-07", "block": "Block 3", "blockWeek": 2, "deload": false,
  "bodyweight": 80.4, "sessionRpe": 8, "durationMin": 70, "notes": "",
  "entries": [{ "category": "Shoulders", "exercise": "OHP", "variation": "", "unit": "kg",
                "sets": [{ "type": "top", "weight": 100, "reps": 3, "targetRpe": 8, "rpe": 7 }] }] }
```

That is the format for the planned notebook-photo import: let a model turn the photo into this
JSON, show it in the editor for checking, then save.
