// The entry of the watch build (`npm run watch`): Preact's own checks (`preact/debug`: a key used twice, a button inside a button,
// a hook outside a part, an object drawn as text, ...) in the browser's console, then the app. The production build starts at
// main.ts, and build.mjs fails if the checks are found in it.
import 'preact/debug';
import './main.js';
