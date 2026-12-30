/** A group's threads: what is held of them, the list, the line under a message one was started from, and starting and closing one. */
import type { VNode } from 'preact';
import type { ChatMessage, Conversation, GroupThread } from '../api.js';
import * as icons from '../view/icons.js';
import { pressOnShade } from '../menu.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import type { Page } from './page.js';

export interface ThreadsContext {
  chats(): Conversation[];
  openId(): string | null;
  open(id: string): void;
  /** A last message as the chat list words it. */
  preview(c: Conversation, last: NonNullable<GroupThread['lastMessage']>): string;
  /** The group's audio rooms: their own list, in the same place as the threads'. */
  rooms?(group: string): VNode | null;
}

type Of = 'threads' | 'rooms';

/** What is open over or beside the conversation: the list of threads or of rooms, or the name of a new thread (`root`: the message it starts from). */
type Panel = { kind: 'list'; of: Of; closed: boolean } | { kind: 'name'; group: string; root?: string; name: string; busy: boolean } | { kind: 'other'; view: () => VNode };

export function createThreads(page: Page, ctx: ThreadsContext) {
  const { api } = page;
  const lists = page.held.map<string, GroupThread[]>();
  const state = page.held<{ panel: Panel | null }>({ panel: null });

  /** The group a thread is in, by the chat list (which names each group's threads) or a list of threads already here. */
  const groupOf = (id: string): string | undefined => ctx.chats().find((c) => c.threads?.includes(id))?.id
    ?? [...lists].find(([, all]) => all.some((t) => t.id === id))?.[0];

  const find = (group: string, id: string) => lists.get(group)?.find((t) => t.id === id);

  /** A thread as the page treats a conversation: its group's, under its own name and numbers. */
  function conversation(id: string): Conversation | undefined {
    const group = groupOf(id);
    const parent = ctx.chats().find((c) => c.id === group);
    if (group === undefined || parent === undefined) return undefined;
    const t = find(group, id);
    return {
      ...parent, id, title: t?.name ?? parent.title, lastSeq: t?.lastSeq ?? 0, lastReadSeq: t?.lastReadSeq ?? 0, unread: t?.unread ?? 0,
      lastMessage: null, mentioned: false, markedUnread: false, hidden: false, pinned: false, threads: [], threadUnread: 0,
      thread: { group, closed: t?.closed ?? false, startedBy: t?.startedBy ?? '' },
    };
  }

  async function load(group: string): Promise<void> {
    const result = await api.threads(group);
    if (!result.ok) { page.fail(result); return; }
    lists.set(group, result.data.threads);
    page.update();
  }

  const unread = (group: string): number => (lists.get(group) ?? []).reduce((sum, t) => sum + t.unread, 0);

  /** Read in an open thread: its count goes, without asking the server for the list again. */
  function read(id: string, seq: number): void {
    const group = groupOf(id);
    const t = group === undefined ? undefined : find(group, id);
    if (group === undefined || t === undefined || (t.unread === 0 && t.lastReadSeq >= seq)) return;
    lists.set(group, lists.get(group)!.map((x) => x.id === id ? { ...x, unread: 0, lastReadSeq: Math.max(x.lastReadSeq, seq) } : x));
    page.update();
  }

  const close = () => { state.value = { panel: null }; page.update(); };
  const show = (panel: Panel) => { state.value = { panel }; page.update(); };
  const openThread = (id: string) => { close(); ctx.open(id); };
  const ask = (group: string, root?: string) => {
    show({ kind: 'name', group, ...(root === undefined ? {} : { root }), name: '', busy: false });
    page.flush();
    page.root.querySelector<HTMLInputElement>('[data-thread-name]')?.focus();   // so typing, and Escape, work at once
  };

  async function start(): Promise<void> {
    const panel = state.value.panel;
    if (panel?.kind !== 'name' || panel.busy || panel.name.trim() === '') return;
    show({ ...panel, busy: true });
    const result = await api.startThread(panel.group, panel.name.trim(), panel.root);
    if (!result.ok) { show({ ...panel, busy: false }); page.fail(result); return; }
    await load(panel.group);
    openThread(result.data.id);
  }

  async function setClosed(c: Conversation, closed: boolean): Promise<void> {
    const result = await api.closeThread(c.id, closed);
    if (!result.ok) { page.fail(result); return; }
    await load(c.thread!.group);
  }

  const startedFrom = (m: ChatMessage) => (lists.get(m.conversationId) ?? []).filter((t) => t.rootMessageId === m.id);
  const lines = (m: ChatMessage): string => startedFrom(m).map((t) => `${t.id} ${t.replies} ${t.unread} ${t.name}`).join();

  /** The line under a message a thread was started from; a second thread from it has a second line. */
  const line = (m: ChatMessage) => startedFrom(m).map((t) => (
    <button key={t.id} class="thread-line" type="button" data-thread-line="" onClick={() => openThread(t.id)}>
      {icons.threads()}<b>{t.name}</b><span>· {say.threads.replies(t.replies)}</span>
      {t.unread > 0 ? <span class="badge" aria-label={say.chat.unreadCount(t.unread)}>{t.unread > 99 ? '99+' : t.unread}</span> : null}
    </button>));

  /** What stands under a thread's name; nothing of what was said where its group's words are hidden. */
  function under(t: GroupThread): string {
    const c = conversation(t.id);
    if (c?.wordsHidden === true) return say.chat.wordsHidden;
    return c === undefined || t.lastMessage === null ? say.chat.noMessagesYet : ctx.preview(c, t.lastMessage);
  }

  const row = (t: GroupThread) => (
    <button key={t.id} class={`mi ${t.id === ctx.openId() ? 'on' : ''}`} type="button" data-open-thread={t.id} onClick={() => openThread(t.id)}>
      {t.closed ? icons.lock() : icons.threads()}<span class="thread-row"><span>{t.name}</span><small>{under(t)}</small></span>
      {t.unread > 0 ? <span class="badge">{t.unread > 99 ? '99+' : t.unread}</span> : null}
    </button>);

  function list(group: string, showClosed: boolean) {
    const all = lists.get(group) ?? [];
    const open = all.filter((t) => !t.closed), shut = all.filter((t) => t.closed);
    return (
      <>
        <button class="mi" type="button" data-main-chat="" onClick={() => openThread(group)}>{icons.users()}<span>{say.threads.mainChat}</span></button>
        <h3 class="threads-head phone-head">{say.threads.title}</h3>
        {open.map(row)}
        {all.length === 0 ? <p class="hint">{say.threads.none}</p> : null}
        <button class="mi" type="button" data-new-thread="" onClick={() => ask(group)}>{icons.plus()}<span>{say.threads.new}</span></button>
        {shut.length === 0 ? null : <button class="mi" type="button" data-closed-threads="" aria-expanded={showClosed ? 'true' : 'false'}
          onClick={() => show({ kind: 'list', of: 'threads', closed: !showClosed })}>{icons.lock()}<span>{say.threads.closed(shut.length)}</span></button>}
        {showClosed ? shut.map(row) : null}
      </>
    );
  }

  /** Which of the two is open, a name being typed counting as its list. */
  function showing(): Of | null {
    const panel = state.value.panel;
    return panel === null ? null : panel.kind === 'list' ? panel.of : panel.kind === 'name' ? 'threads' : 'rooms';
  }

  /** Beside a conversation a list starts with a heading as tall as the chat's header (UX-33); the phone's sheet has its own small one. */
  const head = (title: string) => <header class="th-head panel-head"><b>{title}</b></header>;

  /** `group`: the one whose conversation or thread is open. */
  function view(group: string | undefined) {
    const panel = state.value.panel;
    if (panel === null || group === undefined) return null;
    return (
      <>
        <div key="shade" class="scrim threads-shade" onPointerDown={pressOnShade} onClick={close} />
        {panel.kind === 'list'
          ? panel.of === 'rooms'
            ? <aside key="rooms" class="threads-panel" data-room-list="" aria-label={say.rooms.title} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>{head(say.rooms.title)}{ctx.rooms?.(group) ?? null}</aside>
            : <aside key="list" class="threads-panel" data-thread-list="" aria-label={say.threads.title} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>{head(say.threads.title)}{list(group, panel.closed)}</aside>
          : panel.kind === 'other'
          ? <div key="other" class="threads-panel" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>{panel.view()}</div>
          : <form key="name" class="threads-panel" onSubmit={(e) => { e.preventDefault(); void start(); }} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
              <h2>{say.threads.new}</h2>
              <label>{say.threads.name}
                <input class="input" data-thread-name="" placeholder={say.threads.namePlaceholder} maxlength={limits().nameChars} value={panel.name}
                  onInput={(e) => show({ ...panel, name: e.currentTarget.value })} /></label>
              <p class="hint">{say.threads.nameReadable}</p>
              <button class="btn" type="submit" data-start-thread="" disabled={panel.busy || panel.name.trim() === ''}>{say.threads.start}</button>
            </form>}
      </>
    );
  }

  return {
    groupOf, conversation, load, unread, read, line, lines, view, close, ask, setClosed,
    /** A header button: its own list, put away when that is what shows. */
    toggle: (of: Of) => { if (showing() === of) close(); else show({ kind: 'list', of, closed: false }); },
    showing,
    open: (): boolean => state.value.panel !== null,
    /** Something else to fill in, in the rooms' place (a room's name); `list` brings the rooms back. */
    show: (view: () => VNode) => show({ kind: 'other', view }),
    list: () => show({ kind: 'list', of: 'rooms', closed: false }),
  };
}
