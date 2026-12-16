import { html as staticHtml, unsafeStatic } from 'lit-html/static.js';
import { showPicture } from './zoom.js';
import { limits } from './limits.js';
import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Failure } from './api.js';
import * as icons from './icons.js';
import { avatarTone, initials } from './chat/model.js';
import { errorText } from './text.js';
import { LANGUAGES, language, rememberLanguage, say, type Language } from './say.js';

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
  <div class="page door center">
    ${gate()}${brand()}
    <div class="big-icon">${icons.clock()}</div>
    <h1>${title}</h1>
    <p class="lead">${body}</p>
    <a class="btn secondary" href="/sign-in">${say.account.signIn}</a>
    <div class="door-foot">${languageChoice()}</div>
  </div>`;

/** A choice among two or three: the chosen label is lit, and changing it is a quick switch with a fade (H: no sliding pill). */
export function segmented<T extends string>(o: { name: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }): TemplateResult {
  return html`
    <div class="seg" role="radiogroup" aria-label=${o.label}>
      ${o.options.map(([v, label]) => html`
        <label class="seg-opt"><input type="radio" name=${o.name} value=${v} .checked=${live(o.value === v)} @change=${() => o.onChange(v)}><span>${label}</span></label>`)}
    </div>`;
}

/**
 * The language choice on the pages before sign-in (sign-in, sign-up, an invite, a reset link): the same control Settings has. With two or
 * three languages it is that switch; with more it is the picker (a sheet with a search box), so a new language is one more entry in
 * `LANGUAGES`, not a new design. The choice is remembered on this device and the page loads again in it; once someone signs in, their
 * account's own language still wins (`api.ts`, `onLanguage`).
 */
export function languageChoice(o: { languages?: readonly (readonly [Language, string])[]; current?: Language; onChange?: (value: Language) => void; reload?: () => void } = {}): TemplateResult {
  const languages = o.languages ?? LANGUAGES;
  const current = o.current ?? language;
  const reload = o.reload ?? (() => { location.reload(); });
  const onChange = o.onChange ?? ((value: Language) => { if (value !== language) { rememberLanguage(value); reload(); } });
  const label = say.settings.language;
  return html`<div class="lang-choice" data-language-choice>${languages.length <= 3
    ? segmented({ name: 'door-language', label, value: current, options: languages, onChange })
    : picker({ id: 'door-language', label, value: current, options: languages, onChange: (v) => onChange(v as Language) })}</div>`;
}

/** From this many options a picker shows a search box. */
const SEARCH_FROM = 6;
const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/**
 * A choice among many (a group, a place): a row that shows what is chosen and opens a sheet with the options, a search box when there are
 * many, and the chosen one filled. The sheet is a dialog that is always in the page, shut; the row opens it, so nothing here keeps state.
 */
export function picker(o: { id: string; label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void }): TemplateResult {
  const shown = o.options.find(([v]) => v === o.value)?.[1] ?? '';
  const dialog = (el: Element): HTMLDialogElement => el.closest('.field')!.querySelector<HTMLDialogElement>('dialog')!;
  const open = (e: Event) => {
    const d = dialog(e.currentTarget as Element);
    const box = d.querySelector<HTMLInputElement>('[data-picker-search]');
    if (box) { box.value = ''; for (const li of d.querySelectorAll<HTMLElement>('li')) li.hidden = false; }
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  };
  const close = (d: HTMLDialogElement) => { if (typeof d.close === 'function') d.close(); else d.removeAttribute('open'); };
  const filter = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const want = plain(input.value.trim());
    for (const li of input.closest('dialog')!.querySelectorAll<HTMLElement>('li')) li.hidden = want !== '' && !plain(li.textContent ?? '').includes(want);
  };
  return html`
    <div class="field" data-picker=${o.id}>
      <label for=${o.id}>${o.label}</label>
      <button class="pick-row" type="button" id=${o.id} data-picker-open @click=${open}><span>${shown}</span>${icons.chevron()}</button>
      <dialog class="pcard picker" aria-label=${o.label} data-modal data-picker-sheet @click=${(e: MouseEvent) => outside(() => close(e.currentTarget as HTMLDialogElement))(e)}>
        <div class="pcard-head"><button class="ib" type="button" aria-label=${say.common.close} @click=${(e: Event) => close((e.currentTarget as Element).closest('dialog') as HTMLDialogElement)}>${icons.close()}</button></div>
        <h2>${o.label}</h2>
        ${o.options.length < SEARCH_FROM ? nothing : html`<div class="input"><input type="search" data-picker-search placeholder=${say.common.search} aria-label=${say.common.search} autocomplete="off" @input=${filter}></div>`}
        <ul class="picks">${o.options.map(([v, label]) => html`
          <li><button type="button" class="pick-opt" data-value=${v} aria-pressed=${v === o.value ? 'true' : 'false'}
            @click=${(e: Event) => { close((e.currentTarget as Element).closest('dialog') as HTMLDialogElement); if (v !== o.value) o.onChange(v); }}><span>${label}</span>${v === o.value ? icons.check() : nothing}</button></li>`)}</ul>
      </dialog>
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

export interface BarOptions { title: string; back?: string; /** Takes the tap instead of the link (a page that can go back in place, with no load). */ onBack?: (e: MouseEvent) => void; actions?: TemplateResult | typeof nothing }

export const appBar = (o: BarOptions): TemplateResult => html`
  <header class="bar">
    ${o.back ? html`<a class="ib" href=${o.back} aria-label=${say.common.back} @click=${o.onBack ?? nothing}>${icons.back()}</a>` : nothing}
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
