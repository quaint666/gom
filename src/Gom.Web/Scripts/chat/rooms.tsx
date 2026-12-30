/** A group's audio rooms in the chat page: their rows in the list, naming one, and the way in from the line that says someone started talking. */
import type { VNode } from 'preact';
import type { AudioRoom, ChatMessage, Conversation, User } from '../api.js';
import { limits } from '../limits.js';
import type { Rooms } from '../rooms/room.js';
import { say } from '../say.js';
import * as icons from '../view/icons.js';
import { Avatar } from '../view/ui.js';
import type { Page } from './page.js';

export interface RoomRowsContext {
  chat(id: string): Conversation | undefined;
  me(): User | null;
  /** The panel beside the conversation (the threads'): filled, put back to the list, or put away. */
  panel: { show(view: () => VNode): void; list(): void; close(): void; open(): boolean };
}

export function createRoomRows(page: Page, rooms: Rooms | undefined, ctx: RoomRowsContext) {
  const { api } = page;
  const state = page.held<{ name: string; busy: boolean }>({ name: '', busy: false });
  rooms?.subscribe(() => page.update());

  const join = (group: string, room: AudioRoom) => {
    ctx.panel.close();
    const me = ctx.me();
    void rooms!.join(group, ctx.chat(group)?.title ?? '', room, me === null ? undefined : { name: me.displayName, avatar: me.avatar });
  };

  async function done(group: string, result: Promise<{ ok: true } | Parameters<Page['fail']>[0]>): Promise<void> {
    state.value = { ...state.value, busy: true };
    page.update();
    const answer = await result;
    state.value = { ...state.value, busy: false };
    if (!answer.ok) { page.fail(answer); page.update(); return; }
    await rooms!.load(group);
    ctx.panel.list();
  }

  /** The name of a new room, or of one being changed (which can be deleted from here too). */
  function form(group: string, room: AudioRoom | null): VNode {
    const name = state.value.name;
    return (
      <form class="room-form" onSubmit={(e) => {
        e.preventDefault();
        if (state.value.busy || state.value.name.trim() === '') return;
        const typed = state.value.name.trim();
        void done(group, room === null ? api.makeRoom(group, typed) : api.renameRoom(room.id, typed));
      }}>
        <h2>{room === null ? say.rooms.new : say.rooms.rename}</h2>
        <label>{say.rooms.name}
          <input class="input" data-room-name="" placeholder={say.rooms.namePlaceholder} maxlength={limits().nameChars} value={name}
            onInput={(e) => { state.value = { ...state.value, name: e.currentTarget.value }; page.update(); }} /></label>
        <button class="btn" type="submit" data-save-room="" disabled={state.value.busy || name.trim() === ''}>{room === null ? say.rooms.make : say.rooms.rename}</button>
        {room === null ? null : <button class="btn quiet" type="button" data-delete-room="" disabled={state.value.busy}
          onClick={() => void done(group, api.deleteRoom(room.id))}>{say.rooms.delete}</button>}
      </form>
    );
  }

  function ask(group: string, room: AudioRoom | null): void {
    state.value = { name: room?.name ?? '', busy: false };
    ctx.panel.show(() => form(group, room));
    page.flush();
    page.root.querySelector<HTMLInputElement>('[data-room-name]')?.focus();
  }

  const mayChange = (group: string, room: AudioRoom): boolean => {
    const role = ctx.chat(group)?.role;
    return room.people.length === 0 && (room.createdBy === ctx.me()?.id || role === 'leader' || role === 'deputy');
  };

  /** The rooms' part of the list. */
  function section(group: string): VNode | null {
    if (rooms === undefined) return null;
    const all = rooms.of(group);
    return (
      <>
        <h3 class="threads-head phone-head">{say.rooms.title}</h3>
        {(all ?? []).map((r) => (
          <div key={r.id} class="room-row">
            <button class={`mi ${r.id === rooms.here() ? 'on' : ''}`} type="button" data-join-room={r.id} onClick={() => join(group, r)}>
              {icons.headphones()}<span class="thread-row"><span>{r.name}</span>
                <small>{r.people.length === 0 ? say.rooms.empty : r.people.map((p) => p.displayName).join(', ')}</small></span>
              <span class="room-end">{r.people.map((p) => <Avatar key={p.id} name={p.displayName} small picture={p.avatar} />)}</span>
            </button>
            {mayChange(group, r) ? <button class="ib" type="button" data-change-room={r.id} aria-label={say.rooms.change(r.name)} title={say.rooms.change(r.name)}
              onClick={() => ask(group, r)}>{icons.more()}</button> : null}
          </div>))}
        {all?.length === 0 ? <p class="hint">{say.rooms.none}</p> : null}
        <button class="mi" type="button" data-new-room="" onClick={() => ask(group, null)}>{icons.plus()}<span>{say.rooms.new}</span></button>
      </>
    );
  }

  /** The room a "started talking" line is about, by its name, while someone is in it. */
  const talking = (m: ChatMessage): AudioRoom[] => rooms?.of(m.conversationId)?.filter((r) => r.name === m.notice?.title && r.people.length > 0) ?? [];

  /** The groups whose rooms a line on screen has had asked for. */
  const wanted = new Set<string>();

  /** "Join" on the line of a talk that is still going. */
  function joinLine(m: ChatMessage): VNode | null {
    if (rooms === undefined || m.notice?.type !== 'talk' || m.notice.seconds != null) return null;
    if (rooms.of(m.conversationId) === undefined && !wanted.has(m.conversationId)) {
      wanted.add(m.conversationId);
      void rooms.load(m.conversationId);
    }
    const found = talking(m);
    if (found.length !== 1) return null;   // two rooms of one name: the list says which
    return <button class="talk-join" type="button" data-join-talk="" onClick={() => join(m.conversationId, found[0]!)}>{say.rooms.join}</button>;
  }

  return { section, joinLine };
}
