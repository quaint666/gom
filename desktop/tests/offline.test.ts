import { describe, expect, it } from 'vitest';
import { offlinePage } from '../src/offline.js';

const words = { title: 'Gom · cannot connect', lead: 'Cannot reach the server', hint: 'Gom keeps trying.' };
const html = (server: string): string => decodeURIComponent(offlinePage(words, server).replace('data:text/html;charset=utf-8,', ''));

describe('offlinePage', () => {
  it('is an address of its own the window can load, with the words and the server', () => {
    expect(offlinePage(words, 'https://gom.example.org')).toMatch(/^data:text\/html;charset=utf-8,/);
    const page = html('https://gom.example.org');
    expect(page).toContain('Cannot reach the server');
    expect(page).toContain('https://gom.example.org');
    expect(page).toContain('<title>Gom · cannot connect</title>');
  });
  it('shows an address written as markup as text, and has no script of its own', () => {
    const page = html('https://x.example/"><script>alert(1)</script>');
    expect(page).not.toContain('<script');
    expect(page).toContain('&lt;script&gt;');
    expect(page).toContain("default-src 'none'");
  });
});
