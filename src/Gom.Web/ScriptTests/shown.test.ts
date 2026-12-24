import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFriends } from '../Scripts/pages/friends.js';
import { mountSettings } from '../Scripts/pages/settings.js';
import { createShell, type Shell } from '../Scripts/shell.js';
import { fakeApi, fail, flush, ok, text } from './helpers.js';

/** Contacts and Settings stay mounted while another place is shown, so each asks the server again when it is shown again. */

let root: HTMLElement;
let shell: Shell;
const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };

beforeEach(() => { document.body.replaceChildren(); history.replaceState(null, '', '/'); root = document.createElement('main'); document.body.append(root); });
afterEach(() => shell.stop());

const open = (mount: { contacts?: (el: HTMLElement) => void; settings?: (el: HTMLElement) => void }) => {
  shell = createShell({
    root, start: 'chats', title: () => '', still: () => true, idle: () => undefined,
    mount: { chats: () => undefined, contacts: mount.contacts ?? (() => undefined), settings: mount.settings ?? (() => undefined) },
  });
};

describe('a place shown again', () => {
  it('FRD-10: Contacts shows a request that came since it was last looked at', async () => {
    let incoming: object[] = [];
    const api = fakeApi({ me: vi.fn(async () => ok(me)), friends: vi.fn(async () => ok({ friends: [], incoming, outgoing: [] })), blocks: vi.fn(async () => ok([])), conversations: vi.fn(async () => ok([])) });
    open({ contacts: (el) => mountFriends(el, api, vi.fn(), 'https://gom.test') });
    shell.open('/friends'); await flush();
    shell.open('/'); await flush();
    incoming = [{ id: 'u-lan', gomId: 'lan', displayName: 'Lan', createdAt: '2026-12-01T09:00:00Z' }];
    shell.open('/friends'); await flush();
    expect(text(root.querySelector('[data-view="contacts"]')!)).toContain('1 lời mời kết bạn');
  });

  it('ACC-8: Settings lists a device that signed in since it was last looked at', async () => {
    const session = (id: string, deviceLabel: string) => ({ id, deviceLabel, current: id === 's1', createdAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z' });
    let sessions = [session('s1', 'Chrome on Android')];
    const api = fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok(sessions)), blocks: vi.fn(async () => ok([])), pushState: vi.fn(async () => fail('unknown', 404)) });
    open({ settings: (el) => mountSettings(el, api, vi.fn()) });
    shell.open('/settings'); await flush();
    shell.open('/'); await flush();
    sessions = [...sessions, session('s2', 'Firefox on Linux')];
    shell.open('/settings'); await flush();
    expect(text(root.querySelector('[data-view="settings"]')!)).toContain('Firefox on Linux');
  });
});
