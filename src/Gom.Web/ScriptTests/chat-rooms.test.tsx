import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioRoom, ChatMessage } from '../Scripts/api.js';
import type { Rooms } from '../Scripts/rooms/room.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok, submit, fill } from './helpers.js';

const huy = { id: 'u-huy', displayName: 'Huy', avatar: null, muted: false };
const room = (id: string, name: string, extra: Partial<AudioRoom> = {}): AudioRoom => ({ id, name, createdBy: 'u-minh', sharing: null, people: [], ...extra });
const talkLine = (seconds: number | null = null): ChatMessage =>
  ({ ...msg(2, 'minh', ''), notice: { type: 'talk', title: 'Bếp', seconds } });

/** A group with two rooms, one with someone in it, and the line that says so. */
function start(o: { role?: 'leader' | 'member'; line?: ChatMessage } = {}) {
  const list = [room('r-1', 'Bếp', { people: [huy] }), room('r-2', 'Học bài')];
  const held = new Map<string, AudioRoom[]>();
  const listeners: Array<() => void> = [];
  const rooms: Rooms = {
    of: (g) => held.get(g),
    load: vi.fn(async (g: string) => { held.set(g, structuredClone(list)); for (const f of listeners) f(); }),
    changed: (g) => { void rooms.load(g); },
    join: vi.fn(async () => undefined), here: () => null, frame: vi.fn(), resync: vi.fn(), busy: () => false, turned: () => undefined, leaving: vi.fn(),
    subscribe: (f) => { listeners.push(f); },
  };
  const api = {
    makeRoom: vi.fn(async (_g: string, name: string) => { list.push(room('r-3', name, { createdBy: 'u-mom' })); return ok({ id: 'r-3' }); }),
    renameRoom: vi.fn(async () => ok(undefined)),
    deleteRoom: vi.fn(async (id: string) => { list.splice(list.findIndex((r) => r.id === id), 1); return ok(undefined); }),
    threads: vi.fn(async () => ok({ threads: [] })),
    groupMembers: vi.fn(async () => ok([])),
  };
  const root = document.body.appendChild(document.createElement('div'));
  const harness = startChat(root, {
    path: `/c/${C1}`, rooms, api,
    chats: [chat(C1, 'Nhà', { kind: 'group', peer: null, role: o.role ?? 'member', memberCount: 3, lastSeq: 2, lastReadSeq: 2 })],
    history: { [C1]: [msg(1, 'minh', 'alô'), ...(o.line === undefined ? [] : [o.line])] },
  });
  const one = (selector: string) => root.querySelector<HTMLElement>(selector);
  const tap = async (selector: string) => { const el = one(selector); if (el === null) throw new Error(`no ${selector}`); el.click(); await flush(); };
  return { ...harness, api, rooms, root, one, tap, held };
}

describe('a group’s audio rooms in the chat', () => {
  beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); });

  it('THR-21: the header button lists the rooms with who is in each', async () => {
    const p = start();
    await flush();
    await p.tap('[data-rooms]');
    expect(p.one('[data-join-room="r-1"] small')?.textContent).toBe('Huy');
    expect(p.one('[data-join-room="r-2"] small')?.textContent).toBe('Trống');
  });

  it('THR-25: the rooms button lists no threads, and the threads button no rooms', async () => {
    const p = start();
    await flush();
    await p.tap('[data-rooms]');
    expect(p.one('[data-join-room="r-1"]')).not.toBeNull();
    expect(p.one('[data-new-thread]')).toBeNull();
    expect(p.one('[data-main-chat]')).toBeNull();
    await p.tap('[data-threads]');
    expect(p.one('[data-new-thread]')).not.toBeNull();
    expect(p.one('[data-main-chat]')).not.toBeNull();
    expect(p.one('[data-join-room]')).toBeNull();
    expect(p.one('[data-new-room]')).toBeNull();
  });

  it('UX-25: the information button puts the rooms away and shows the information', async () => {
    const p = start();
    await flush();
    await p.tap('[data-rooms]');
    await p.tap('[data-info]');
    expect(p.one('[data-room-list]')).toBeNull();
    expect(p.one('[data-info]')!.getAttribute('aria-pressed')).toBe('true');
    await p.tap('[data-rooms]');
    expect(p.one('[data-info]')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('THR-21: choosing a room joins it, under the group’s name, and puts the list away', async () => {
    const p = start();
    await flush();
    await p.tap('[data-rooms]');
    await p.tap('[data-join-room="r-1"]');
    expect(p.rooms.join).toHaveBeenCalledWith(C1, 'Nhà', expect.objectContaining({ id: 'r-1', name: 'Bếp' }), expect.objectContaining({ name: 'Mẹ' }));
    expect(p.one('[data-join-room]')).toBeNull();
  });

  it('THR-21: any member makes a room', async () => {
    const p = start();
    await flush();
    await p.tap('[data-rooms]');
    await p.tap('[data-new-room]');
    fill(p.root, '[data-room-name]', 'Sân');
    await flush();
    submit(p.one('[data-room-name]')!.closest('form')!.parentElement!);
    await flush();
    expect(p.api.makeRoom).toHaveBeenCalledWith(C1, 'Sân');
    expect(p.one('[data-join-room="r-3"]')?.textContent).toContain('Sân');
  });

  it('THR-21: a member changes no room of someone else’s', async () => {
    const p = start();
    await flush();
    await p.tap('[data-rooms]');
    expect(p.one('[data-change-room]')).toBeNull();
  });

  it('THR-21: the leader deletes an empty room, and is offered nothing for one with someone in it', async () => {
    const p = start({ role: 'leader' });
    await flush();
    await p.tap('[data-rooms]');
    expect(p.one('[data-change-room="r-1"]')).toBeNull();
    await p.tap('[data-change-room="r-2"]');
    await p.tap('[data-delete-room]');
    expect(p.api.deleteRoom).toHaveBeenCalledWith('r-2');
    expect(p.one('[data-join-room="r-2"]')).toBeNull();
  });

  it('THR-23: the line of a talk that is going offers joining it', async () => {
    const p = start({ line: talkLine() });
    await flush();
    await p.tap('[data-join-talk]');
    expect(p.rooms.join).toHaveBeenCalledWith(C1, 'Nhà', expect.objectContaining({ id: 'r-1' }), expect.anything());
  });

  it('THR-23: the line of a talk that is over offers nothing', async () => {
    const p = start({ line: talkLine(2520) });
    await flush();
    expect(p.one('[data-notice]')?.textContent).toContain('42');
    expect(p.one('[data-join-talk]')).toBeNull();
  });
});
