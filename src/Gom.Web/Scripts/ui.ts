import { html as staticHtml, unsafeStatic } from 'lit-html/static.js';
import { showPicture } from './zoom.js';
import { limits } from './limits.js';
import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Failure } from './api.js';
import * as icons from './icons.js';
import { avatarTone, initials } from './chat/model.js';
import { errorText } from './text.js';
import { say } from './say.js';

/** The iron folding gate across the top of the pages before sign-in (and the public Help and Privacy): decoration only, drawn by the stylesheet. */
export const gate = (): TemplateResult => html`<div class="gate" aria-hidden="true"></div>`;

export const brand = (): TemplateResult => html`<div class="logo">${icons.logo()}<span>Gom</span></div>`;

/** A sentence about what went wrong, with an icon (never colour alone). Announced by screen readers when it appears. */
export const errorBox = (failure: Failure | null): TemplateResult | typeof nothing =>
  failure === null ? nothing : html`<div class="alert" role="alert">${icons.alert()}<div>${errorText(failure)}</div></div>`;

export interface PasswordFieldOptions {
  /** Beside the label, at the far end ("Quên mật khẩu?"). */
  aside?: TemplateResult | typeof nothing;
  label: string;
  /** The field's name and id; two password fields on one page need two. */
  name?: string;
  autocomplete: 'current-password' | 'new-password';
  value: string;
  shown: boolean;
  hint?: string;
  onInput: (value: string) => void;
  onToggle: () => void;
}

/** One password field (never asked twice) with a show/hide button. Pasting is allowed. */
export const passwordField = (o: PasswordFieldOptions): TemplateResult => html`
  <div class="field">
    ${o.aside ? html`<div class="label-row"><label for=${o.name ?? 'password'}>${o.label}</label>${o.aside}</div>` : html`<label for=${o.name ?? 'password'}>${o.label}</label>`}
    <div class="input">
      <input id=${o.name ?? 'password'} name=${o.name ?? 'password'} type=${o.shown ? 'text' : 'password'} autocomplete=${o.autocomplete} required
        enterkeyhint="done" .value=${o.value} @input=${(e: Event) => o.onInput((e.target as HTMLInputElement).value)}>
      <button type="button" class="ib" aria-pressed=${o.shown ? 'true' : 'false'} aria-label=${say.account.showPassword} @click=${o.onToggle}>${icons.eye()}</button>
    </div>
    ${o.hint ? html`<p class="hint">${o.hint}</p>` : nothing}
  </div>`;

/** A two-step code: digits only, and the phone's keyboard and autofill offer the code from the authenticator app or a notification. */
export const codeField = (o: { value: string; onInput: (value: string) => void; hint?: string }): TemplateResult => html`
  <div class="field">
    <label for="code">${say.account.code}</label>
    <div class="input"><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7"
      required enterkeyhint="done" .value=${o.value} @input=${(e: Event) => o.onInput((e.target as HTMLInputElement).value)}></div>
    ${o.hint ? html`<p class="hint">${o.hint}</p>` : nothing}
  </div>`;

export interface IdFieldOptions { value: string; enterkeyhint: 'next' | 'done'; onInput: (value: string) => void; hint?: string }

/** The Gom ID: an identifier, not prose, so no capital letters, autocorrect or spellcheck. */
export const idField = (o: IdFieldOptions): TemplateResult => html`
  <div class="field">
    <label for="gom-id">Gom ID</label>
    <div class="input"><span class="prefix" aria-hidden="true">@</span>
      <input id="gom-id" name="gomId" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"
        required enterkeyhint=${o.enterkeyhint} .value=${o.value} @input=${(e: Event) => o.onInput((e.target as HTMLInputElement).value)}>
    </div>
    ${o.hint ? html`<p class="hint">${o.hint}</p>` : nothing}
  </div>`;

/** The "this link no longer works" screen, for a dead invite or reset link. */
export const deadLink = (title: string, body: string): TemplateResult => html`
  <div class="page center">
    ${gate()}${brand()}
    <div class="big-icon">${icons.clock()}</div>
    <div><h1>${title}</h1><p class="lead">${body}</p></div>
    <a class="btn secondary" href="/sign-in">${say.account.signIn}</a>
  </div>`;

/**
 * A choice among two or three: one pill under the chosen label, which slides to the next (docs/redesign.md section 6). The pill's place
 * is a data attribute the stylesheet reads (`data-n`, `data-i`), since a style attribute is not allowed by the page's policy.
 */
export function segmented<T extends string>(o: { name: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }): TemplateResult {
  const at = Math.max(0, o.options.findIndex(([v]) => v === o.value));
  return html`
    <div class="seg" role="radiogroup" aria-label=${o.label} data-n=${o.options.length} data-i=${at}>
      <span class="seg-pill" aria-hidden="true"></span>
      ${o.options.map(([v, label]) => html`
        <label class="seg-opt"><input type="radio" name=${o.name} value=${v} .checked=${live(o.value === v)} @change=${() => o.onChange(v)}><span>${label}</span></label>`)}
    </div>`;
}

export interface QuestionOptions {
  /** What it is, as a question. */
  title: string;
  /** The thing itself, shown: who or what this is about. */
  thing: TemplateResult;
  /** What happens (and what does not), in a sentence or two. */
  effect: string;
  /** The button, named for the act ("Khóa tài khoản", never "Có"). */
  act: string;
  /** A way out, under the button (default "Không"). */
  stay?: string;
  danger?: boolean;
  busy?: boolean;
  onYes: () => void;
  onNo: () => void;
}

/**
 * Every question Gom asks before something that is hard to undo has one shape: what it is, the thing itself, what happens, a button
 * named for the act, and the way out under it. A sheet from the bottom on a phone, a box in the middle on a computer (the dialogs'
 * own styles). Open it with `showQuestions(root)` after drawing.
 */
export const question = (q: QuestionOptions): TemplateResult => html`
  <dialog class="pcard question" aria-labelledby="question-title" aria-describedby="question-effect" data-question data-modal @close=${q.onNo} @click=${outside(q.onNo)}
    @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); q.onNo(); } }}>
    <h2 id="question-title">${q.title}</h2>
    <div class="question-thing" data-question-thing>${q.thing}</div>
    <p id="question-effect" class="hint">${q.effect}</p>
    <button class="btn ${q.danger ? 'danger' : ''}" type="button" data-question-yes ?disabled=${q.busy === true} @click=${q.onYes}>${q.act}</button>
    <button class="btn secondary" type="button" data-question-no @click=${q.onNo}>${q.stay ?? say.common.no}</button>
  </dialog>`;

/** Shows the questions just drawn (a dialog opens as a modal once, never twice). */
export const showQuestions = (root: ParentNode): void => {
  for (const d of root.querySelectorAll<HTMLDialogElement>('dialog[data-question]')) if (!d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); }
};

export type Tab = 'chats' | 'contacts' | 'settings';

/**
 * The three places at the foot of Home, Contacts and Settings (the left column's foot on a computer): Chats, Contacts, Settings. The one
 * you are in is lit by a pill; the pill carries a view-transition name, so it slides to the next place as the page changes. `badge` is
 * the count on Contacts where the page knows it.
 */
export const tabBar = (active: Tab, o: { badge?: TemplateResult | typeof nothing; onChats?: (e: MouseEvent) => void } = {}): TemplateResult => {
  const item = (tab: Tab, href: string, label: string, icon: TemplateResult, extra: TemplateResult | typeof nothing = nothing, onClick?: (e: MouseEvent) => void) => html`
    <a class="tab-i" href=${href} data-tab=${tab} aria-current=${active === tab ? 'page' : nothing} @click=${onClick ?? nothing}>
      ${active === tab ? html`<span class="pill" aria-hidden="true"></span>` : nothing}<span class="tab-ic has-badge">${icon}${extra}</span><span class="tab-lb">${label}</span></a>`;
  return html`
    <nav class="tabbar" aria-label=${say.chat.navigation}>
      ${item('chats', '/', say.common.chats, icons.logo(), nothing, o.onChats)}
      ${item('contacts', '/friends', say.common.contacts, icons.usersFilled(), o.badge ?? nothing)}
      ${item('settings', '/settings', say.common.settings, icons.gearFilled())}
    </nav>`;
};

export interface BarOptions { title: string; back?: string; actions?: TemplateResult | typeof nothing }

export const appBar = (o: BarOptions): TemplateResult => html`
  <header class="bar">
    ${o.back ? html`<a class="ib" href=${o.back} aria-label=${say.common.back}>${icons.back()}</a>` : nothing}
    <h1>${o.title}</h1>
    ${o.actions ?? nothing}
  </header>`;

const dateFormat = new Intl.DateTimeFormat(say.locale, { dateStyle: 'medium', timeStyle: 'short' });
export const formatTime = (iso: string): string => dateFormat.format(new Date(iso));

/**
 * Whether the page is what the person is looking at. A browser window can be shown and still behind another, so there it must also
 * have the focus; the Android app has one window, and its web view does not always report focus.
 */
export const inFront = (inApp: boolean): boolean => document.visibilityState === 'visible' && (inApp || document.hasFocus());

/** The device asks for less motion: moving pictures are then shown still. */
const stillAsked = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Where a profile picture is fetched from, by its id. A moving one moves: the small round ones ask for it where it moves (else they get
 * the small still one), and `large` is for a picture shown big. Where less motion is asked for, it is the small still one all the same.
 */
export const avatarUrl = (picture: string, large = false): string => `/api/avatars/${encodeURIComponent(picture)}${stillAsked() ? '' : large ? '/large' : '?moving=1'}`;

/** The same, to be looked at on its own: always the large one; where less motion is asked for, a moving one is then sent still. */
export const viewedAvatarUrl = (picture: string): string => `/api/avatars/${encodeURIComponent(picture)}/large${stillAsked() ? '?still=1' : ''}`;
export const coverUrl = (cover: string): string => `/api/covers/${encodeURIComponent(cover)}`;

/** Something drawn that a press opens large (zoom.ts): a profile picture, or with `wide` a cover. */
export const viewable = (mark: string, label: string, src: string, name: string, drawn: unknown, wide = false): TemplateResult =>
  staticHtml`<button class="pf-view ${wide ? 'wide' : ''}" type="button" data-${unsafeStatic(mark)} aria-label=${label} @click=${() => showPicture({ src, name })}>${drawn}</button>`;

/**
 * The strip behind a profile picture: the cover, else a plain band. Both take the shape of every cover from the server's limits (as
 * sizes in the markup: the page's content security policy refuses a style attribute).
 */
export const coverStrip = (cover?: string | null): TemplateResult => {
  const l = limits();
  return cover
    ? html`<img class="pf-cover" src=${coverUrl(cover)} width=${l.coverWidth} height=${l.coverHeight} alt="" decoding="async">`
    : html`<svg class="pf-cover" viewBox="0 0 ${l.coverWidth} ${l.coverHeight}" aria-hidden="true"></svg>`;
};

/** A round badge: the person's picture when they have one, else the one or two letters of their name. */
export const avatar = (name: string, small = false, big = false, picture?: string | null, large = false): TemplateResult =>
  html`<div class="av a${avatarTone(name)} ${small ? 'sm' : ''} ${big ? 'xl' : ''} ${picture ? 'has-pic' : ''}" aria-hidden="true">${picture
    ? html`<img src=${avatarUrl(picture, large)} alt="" loading="lazy" decoding="async">` : initials(name)}</div>`;

/**
 * A tap or click outside an open dialog (on its shade) closes it, as the X does. The shade's clicks reach the dialog itself, and so do
 * those on its own padding, so where the pointer was decides. (`closedby="any"` does this in Chrome 134+, not yet in Safari.)
 */
export const outside = (close: () => void) => (e: MouseEvent) => {
  const d = e.currentTarget as HTMLElement;
  if (e.target !== d) return;
  const r = d.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
};
