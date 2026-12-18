import { beforeEach } from 'vitest';

// The page as the server sends it: its styles (in the order the build joins them), its limits and its language. The language is
// set here, before any page script is loaded, as the words are chosen when they load.
const styles = import.meta.glob('../../Styles/*.css', { query: '?raw', import: 'default', eager: true });
const sheet = document.createElement('style');
sheet.textContent = Object.keys(styles).sort().map((name) => styles[name]).join('');
document.head.append(sheet);
document.body.dataset['page'] = 'home';
document.body.dataset['limits'] = JSON.stringify({ messageChars: 4000, attachments: 10, pins: 3, quoteChars: 100, listPreviewChars: 200 });
localStorage.clear();
localStorage.setItem('gom-language', 'vi');
beforeEach(() => { sessionStorage.clear(); });
