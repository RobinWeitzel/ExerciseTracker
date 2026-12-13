# Exercise Tracker

A small workout log that runs entirely in the browser and is hosted on GitHub Pages.
Workouts are typed in from a training notebook, kept in the browser's own database
(IndexedDB) and exported as a CSV for analysis in pandas. Nothing is uploaded anywhere.

## Using it

- **Log**: pick the date, add exercises and type the sets. The quick-entry box understands
  notebook notation, so `100 1x3@7, 90 4x5@7,7,8,8` becomes one set of 3 at 100 and four
  sets of 5 at 90 with RPE 7, 7, 8, 8. Every set can be edited in the table afterwards.
  "Last time" shows what you did for that exercise before and can copy it.
  Shortcuts: `Ctrl+Enter` adds an exercise, `Ctrl+S` saves. The unsaved workout survives a reload.
- **History**: every workout with Edit, Repeat (start a new workout with the same sets) and Delete.
- **Progress**: estimated 1RM, heaviest set, volume, reps, sets or average RPE for one exercise over
  time. Combine all variations, compare them side by side, or pick one. Also shows rep maxes,
  bodyweight and working sets per week by category.
- **Library**: categories, exercises and variations. Rename something to an existing name to
  merge the two (e.g. fix a typo'd exercise).
- **Data**: CSV export and import, default unit, extra set columns (RIR, rest, tempo, time,
  distance, notes), demo data.

### Data model

```
Category ─< Exercise ─< Variation          e.g. Shoulders > OHP > Seated dumbbell
Workout (date, bodyweight, notes)
  └─< Entry (exercise, variation?, unit, notes)     one exercise done in that workout
        └─< Set (type, weight, reps, RPE, RIR, rest, tempo, time, distance, notes)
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
| `bw 3x8@9` | bodyweight (weight 0; log added weight as the weight) |

Use a dot for decimals (`7.5`): commas separate values.

## The CSV

One row per set. It is both the analysis file and the backup: importing it restores everything
(in *Add* mode a workout with the same `workout_id` is replaced, so re-importing is safe).

| Column | Meaning |
|---|---|
| `workout_id`, `entry_id` | stable ids, used to update on re-import |
| `date`, `weekday` | `YYYY-MM-DD`, `Mon`… |
| `bodyweight`, `bodyweight_unit`, `workout_notes` | per workout (repeated on each row) |
| `exercise_order`, `category`, `exercise`, `variation`, `entry_notes` | per exercise; blank variation = standard |
| `set_no`, `set_type`, `weight`, `unit`, `reps`, `rpe`, `rir`, `rest_sec`, `tempo`, `duration_sec`, `distance_m`, `set_notes` | the set as logged |
| `weight_kg`, `volume_kg`, `e1rm_kg` | derived, always kg; ignored on import |

`e1rm_kg` is Epley's formula with the reps in reserve added to the reps done (RIR if logged,
otherwise 10 − RPE): `weight × (1 + (reps + RIR) / 30)`.

```python
import pandas as pd

df = pd.read_csv("exercise-log.csv", parse_dates=["date"])
work = df[df.set_type != "warmup"]

ohp = work[work.exercise == "OHP"]
ohp.groupby("date").e1rm_kg.max().plot()                     # all OHP variations
ohp.fillna({"variation": "Standard"}).pivot_table(           # one line per variation
    index="date", columns="variation", values="e1rm_kg", aggfunc="max").plot(marker="o")
```

A CSV from somewhere else also imports, as long as it has at least `date` and `exercise`
columns (plus whichever set columns it has). Rows are grouped into workouts by date.

## Keeping the data safe

The data lives in this browser's storage for this site only. Clearing site data, or using a
different browser or computer, means starting empty. The app asks the browser to keep the data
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
npm test         # unit tests for the parser, CSV round trip and calculations (Node 20+)
```

Code layout: `js/model.js` (data shapes, e1RM, CSV rows), `js/parser.js` (quick entry),
`js/csv.js`, `js/analysis.js`, `js/charts.js` (SVG charts), `js/db.js` (IndexedDB),
`js/app.js` (the UI), `js/demo.js` (made-up demo data).

### Adding another way to enter workouts

Anything that produces "named" workouts can be imported. Exercises are given by name and
missing categories, exercises and variations are created (see `resolveNamedWorkout` in
`js/model.js`):

```json
{ "date": "2026-12-07", "bodyweight": 80.4, "notes": "",
  "entries": [{ "category": "Shoulders", "exercise": "OHP", "variation": "", "unit": "kg",
                "sets": [{ "type": "top", "weight": 100, "reps": 3, "rpe": 7 }] }] }
```

That is the format for the planned notebook-photo import: let a model turn the photo into this
JSON, show it in the editor for checking, then save.
