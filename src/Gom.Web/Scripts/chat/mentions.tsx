import { nothing, type TemplateResult } from 'lit-html';
import type { Conversation, GroupMember } from '../api.js';
import { say } from '../say.js';
import { matches } from '../search.js';
import { inLit } from '../view/inlit.js';
import { Avatar } from '../view/ui.js';
import type { Page } from './page.js';

/** What the "@" list needs from the composer around it. */
export interface MentionsContext {
  openId(): string | null;
  chat(conversation: string): Conversation | undefined;
  members(conversation: string): GroupMember[] | undefined;
  loadMembers(conversation: string): void;
  setDraft(conversation: string, text: string): void;
  picture(conversation: string, userId: string): string | null | undefined;
}

/** The "@" list in the message field of a group, and who was chosen from it for the message being written. */
export function createMentions(page: Page, chat: MentionsContext) {
  const { root, update } = page;
  /** The members chosen from the "@" list for the message being written, per conversation: who, and the name written for them. */
  const picked = new Map<string, Map<string, string>>();

  /** The "@" being typed in the message field: where it starts, what follows it, and which choice is lit. */
  let mention: { conversation: string; at: number; query: string; sel: number } | null = null;

  // ---- mentions: the "@" list in the message field

  /** What the list offers: "@all" first (anyone in the group may use it), then the other members, narrowed by what is typed (no accents needed). */
  function mentionChoices(): Array<{ kind: 'all' } | { kind: 'member'; id: string; name: string; conversation: string }> {
    if (mention === null) return [];
    const q = mention.query;
    const members = (chat.members(mention.conversation) ?? []).filter((p) => !p.isMe && matches(p.displayName, q));
    return [...(matches(`all ${say.chat.mentionAll}`, q) ? [{ kind: 'all' as const }] : []),
      ...members.slice(0, 8).map((p) => ({ kind: 'member' as const, id: p.id, name: p.displayName, conversation: mention!.conversation }))];
  }

  /** Opens the list when the caret is just after an "@" that begins a word (at the start, or after a space or punctuation), in a group; closes it otherwise. */
  function watchMention(field: HTMLTextAreaElement): void {
    const id = chat.openId();
    if (id === null || chat.chat(id)?.kind !== 'group') { if (mention !== null) { mention = null; update(); } return; }
    const found = /(?:^|[\s(\[{"'.,;:!?])@([^\s@]{0,30})$/u.exec(field.value.slice(0, field.selectionStart));
    if (found === null) { if (mention !== null) { mention = null; update(); } return; }
    const at = field.selectionStart - found[1]!.length - 1;
    chat.loadMembers(id);
    mention = { conversation: id, at, query: found[1]!, sel: mention?.at === at ? mention.sel : 0 };
    update();
  }

  /** Puts the choice in the words where the "@" was: "@" and the name (the server keeps it as a mention only while it is written so). */
  function pickMention(choice: { kind: 'all' } | { kind: 'member'; id: string; name: string }): void {
    if (mention === null) return;
    const { conversation, at } = mention;
    const field = root.querySelector<HTMLTextAreaElement>('.composer textarea');
    if (field === null) return;
    const written = choice.kind === 'all' ? '@all' : `@${choice.name}`;
    const value = `${field.value.slice(0, at)}${written} ${field.value.slice(field.selectionStart)}`;
    if (choice.kind === 'member') {
      let chosen = picked.get(conversation);
      if (chosen === undefined) picked.set(conversation, chosen = new Map());
      chosen.set(choice.id, choice.name);
    }
    chat.setDraft(conversation, value);
    mention = null;
    update();
    const caret = at + written.length + 1;
    field.focus();
    field.setSelectionRange(caret, caret);
  }

  /** The members to send as mentioned: those chosen whose name is still written in the words. Forgets the choices. */
  function mentionIds(id: string, body: string): string[] {
    const chosen = picked.get(id);
    picked.delete(id);
    if (chosen === undefined) return [];
    const low = body.toLowerCase();
    return [...chosen].filter(([, name]) => low.includes(`@${name.toLowerCase()}`)).map(([who]) => who);
  }

  const mentionView = (): TemplateResult | typeof nothing => {
    const choices = mentionChoices();
    if (mention === null || mention.conversation !== chat.openId() || choices.length === 0) return nothing;
    const lit = Math.min(mention.sel, choices.length - 1);
    return inLit(() => (
      <ul class="mention-pop" role="listbox" aria-label={say.chat.mentionList} data-mention-list="">{choices.map((ch, i) => (
        <li key={ch.kind === 'all' ? 'all' : ch.id} role="option" aria-selected={i === lit ? 'true' : 'false'}>
          <button type="button" class={`mi-pick ${i === lit ? 'sel' : ''}`} data-mention-pick={ch.kind === 'all' ? 'all' : ch.id}
            onPointerDown={(e) => e.preventDefault()} onClick={() => pickMention(ch)}>{ch.kind === 'all'
              ? <><span class="av sm all" aria-hidden="true">@</span><span>{say.chat.mentionAll} <small>· @all</small></span></>
              : <><Avatar name={ch.name} picture={chat.picture(ch.conversation, ch.id)} small /><span>{ch.name}</span></>}</button></li>))}</ul>
    ));
  };

  /** The list's keys (arrows, Enter, Tab, Escape): true when the key was its own. */
  function onKey(e: KeyboardEvent): boolean {
    if (mention !== null && !e.isComposing) {
      const choices = mentionChoices();
      if (choices.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        mention.sel = (Math.min(mention.sel, choices.length - 1) + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length;
        update();
        return true;
      }
      if (choices.length > 0 && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); pickMention(choices[Math.min(mention.sel, choices.length - 1)]!); return true; }
      if (e.key === 'Escape') { mention = null; update(); return true; }
    }
    return false;
  }

  return {
    watch: watchMention,
    view: mentionView,
    onKey,
    ids: mentionIds,
    /** Sets who is already named in the words, as when a sent message is changed. */
    remember(conversation: string, chosen: Map<string, string>): void { picked.set(conversation, chosen); },
  };
}
