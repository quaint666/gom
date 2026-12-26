import { describe, expect, it } from 'vitest';
import { guardSession } from '../src/intercept.js';

// The second lock and the app's name, against a stand-in session: what Electron is told to do with each request and answer.
const SERVER = 'https://gom.example';

function guarded() {
  const listeners: Record<string, (details: any, done: (answer: any) => void) => void> = {};
  const lines: string[] = [];
  guardSession({ webRequest: {
    onBeforeSendHeaders: (l: any) => { listeners['send'] = l; }, onHeadersReceived: (l: any) => { listeners['received'] = l; },
  } } as never, { server: () => SERVER, version: '9.8.7', log: (line) => lines.push(line) });
  const ask = (which: string, details: object): any => { let out: any; listeners[which]!(details, (answer) => { out = answer; }); return out; };
  const answer = (path: string, resourceType: string, headers: Record<string, string[]> = {}, statusCode = 200) =>
    ask('received', { url: SERVER + path, resourceType, statusCode, responseHeaders: headers });
  return { ask, answer, lines };
}

describe('the second lock', () => {
  it('PLT-47: accepts no page, script or style from the server that the app did not make, even with interception gone', () => {
    const { answer } = guarded();
    for (const type of ['mainFrame', 'subFrame', 'script', 'stylesheet']) {
      expect(answer('/js/main.js', type), type).toEqual({ cancel: true });
      expect(answer('/js/main.js', type, { 'x-gom-bundled': ['guessed'] }), type).toEqual({ cancel: true });
    }
    expect(answer('/api/html', 'mainFrame')).toEqual({ cancel: true });
  });

  it('PLT-47: makes every /api answer inert, refuses its redirects, and leaves a download a download', () => {
    const { answer } = guarded();
    const inert = answer('/api/me', 'xhr', { 'Content-Security-Policy': ["default-src *"], Refresh: ['0;url=/x'], 'Content-Type': ['text/html'] }).responseHeaders;
    expect(inert).toEqual({ 'Content-Type': ['text/html'], 'Content-Security-Policy': ["default-src 'none'; sandbox; frame-ancestors 'none'"], 'X-Content-Type-Options': ['nosniff'] });
    expect(answer('/api/me', 'xhr', {}, 302)).toEqual({ cancel: true });
    expect(answer('/api/attachments/1', 'mainFrame', { 'content-disposition': ['attachment; filename=a.html'] })).not.toHaveProperty('cancel');
  });

  it('PLT-49: names the app\'s release on what goes to the server, the socket too, and to nobody else', () => {
    const { ask } = guarded();
    for (const url of [`${SERVER}/api/me`, 'wss://gom.example/ws?calls=3']) {
      expect(ask('send', { url, requestHeaders: { a: 'b' } })).toEqual({ requestHeaders: { a: 'b', 'Gom-Linux-Version': '9.8.7' } });
    }
    for (const url of ['https://other.example/api/me', 'http://gom.example/api/me', 'data:text/html,x']) expect(ask('send', { url, requestHeaders: {} })).toEqual({});
  });
});
