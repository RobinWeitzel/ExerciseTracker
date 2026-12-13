// The welcome screen: shown on the log page until there is data or a choice was made.
import { $view, fill, h } from './ui.js';
import { route, saveSettings, settings, state } from './store.js';
import { draft } from './log.js';
import { loadDemo } from './data.js';

export const needsWelcome = () => !state.workouts.length && !settings.onboarded && !draft.dirty;

export function renderWelcome() {
  const choose = (cls, title, text, points, button) => h('section', { class: `choice ${cls}` },
    h('h2', { text: title }), h('p', { text }),
    points ? h('ul', {}, points.map((p) => h('li', { text: p }))) : null,
    button);
  fill($view(), h('div', { class: 'welcome-screen' },
    h('img', { src: 'icons/icon.svg', alt: '', width: 56, height: 56, class: 'welcome-icon' }),
    h('h1', { text: 'Exercise Tracker' }),
    h('p', { class: 'lead', text: 'Log workouts from the training notebook, follow RPE and strength across mesocycles, and export everything as CSV for pandas.' }),
    h('div', { class: 'choices' },
      choose('demo', 'Explore with demo data', 'Fill the app with a made-up year of training to see every chart and table in use.', [
        '12 mesocycles: hypertrophy, strength and peaking, each ending in a deload',
        '4 workouts a week, 14 exercises with variations',
        'Prescribed and actual RPE on every set, bodyweight, session RPE',
      ], h('button', { class: 'primary', text: 'Load demo data', onclick: loadDemo })),
      choose('clean', 'Start with an empty log', 'Go straight to entering your own workouts. You can still load the demo later under Data.', null,
        h('button', { text: 'Start clean', onclick: () => { settings.onboarded = true; saveSettings(); route(); } }))),
    h('p', { class: 'muted small center' }, 'Have a CSV export from another device? ',
      h('a', { href: '#data', text: 'Import it under Data' }), '. Everything stays in this browser; nothing is uploaded.')));
}

