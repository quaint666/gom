import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { triedToAct, type Failure } from '../api.js';
import { avatarTone, initials } from '../chat/model.js';
import { limits } from '../limits.js';
import { LANGUAGES, language, rememberLanguage, say, type Language } from '../say.js';
import { errorText } from '../text.js';
import { avatarUrl, coverUrl, outside } from '../ui.js';
import { showPicture } from '../zoom.js';
import { noCorrection } from './attrs.js';
import * as icons from './icons.js';
import { tell } from './notice.js';
import { noConnection$ } from './offline.js';

/** The pieces every page is made of. */

/** The iron folding gate across the top of the pages before sign-in: decoration only, drawn by the stylesheet. */
export const Gate = () => <div class="gate" aria-hidden="true" />;

export const Brand = () => <div class="logo">{icons.logo()}<span>Gom</span></div>;

/** A sentence about what went wrong, with an icon (never colour alone). Announced by screen readers when it appears. */
export const ErrorBox = ({ failure }: { failure: Failure | null }) => {
  // While the bar says there is no connection, nothing else says it again (UX-39); what was pressed and not done is told of (UX-40).
  const quiet = failure !== null && failure.error === 'network' && noConnection$.value !== null;
  useEffect(() => { if (quiet && triedToAct.has(failure)) tell(say.errors.notDone); }, [failure]);
  return failure === null || quiet ? null : <div class="alert" role="alert">{icons.alert()}<div>{errorText(failure)}</div></div>;
};

const Hint = ({ text }: { text?: string | undefined }) => text ? <p class="hint">{text}</p> : null;

export interface PasswordFieldProps {
  /** Beside the label, at the far end ("Quên mật khẩu?"). */
  aside?: ComponentChildren;
  label: string;
  /** The field's name and id; two password fields on one page need two. */
  name?: string;
  autocomplete: 'current-password' | 'new-password';
  value: string;
  shown: boolean;
  hint?: string | undefined;
  onInput: (value: string) => void;
  onToggle: () => void;
}

/** One password field (never asked twice) with a show/hide button. Pasting is allowed. */
export function PasswordField(o: PasswordFieldProps) {
  const name = o.name ?? 'password';
  return (
    <div class="field">
      {o.aside ? <div class="label-row"><label for={name}>{o.label}</label>{o.aside}</div> : <label for={name}>{o.label}</label>}
      <div class="input">
        <input id={name} name={name} type={(o.shown ? 'text' : 'password') as 'text'} autocomplete={o.autocomplete} required enterkeyhint="done"
          value={o.value} onInput={(e) => o.onInput(e.currentTarget.value)} />
        <button type="button" class="ib" aria-pressed={o.shown ? 'true' : 'false'} aria-label={say.account.showPassword} onClick={o.onToggle}>{icons.eye()}</button>
      </div>
      <Hint text={o.hint} />
    </div>
  );
}

/** A two-step code: digits only, and the phone's keyboard and autofill offer the code from the authenticator app or a notification. */
/**
 * A two-step code: the phone's 6 digits, on a number pad. Its link swaps in a text field for the backup code; `digitsOnly` leaves
 * the link out, where no backup code exists yet.
 */
export function CodeField(o: { value: string; onInput: (value: string) => void; hint?: string; id?: string; digitsOnly?: boolean; onBackup?: (backup: boolean) => void }) {
  const [backup, setBackup] = useState(false);
  const id = o.id ?? 'code';
  return (
    <div class="field">
      <label for={id}>{backup ? say.account.backupCode : say.account.code}</label>
      <div class="input">{backup
        ? <input key="backup" id={id} name="code" type="text" autocomplete="off" autocapitalize="characters" ref={noCorrection} maxlength={40}
          required enterkeyhint="done" value={o.value} onInput={(e) => o.onInput(e.currentTarget.value)} />
        : <input key="digits" id={id} name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength={7}
          required enterkeyhint="done" value={o.value} onInput={(e) => o.onInput(e.currentTarget.value)} />}</div>
      <Hint text={o.hint} />
      {o.digitsOnly === true ? null
        : <button class="linkish" type="button" data-use-backup="" onClick={() => { setBackup(!backup); o.onBackup?.(!backup); o.onInput(''); }}>{backup ? say.account.usePhoneCode : say.account.useBackup}</button>}
    </div>
  );
}

/** The Gom ID: an identifier, not prose, so no capital letters, autocorrect or spellcheck. */
export const IdField = (o: { value: string; enterkeyhint: 'next' | 'done'; onInput: (value: string) => void; hint?: string }) => (
  <div class="field">
    <label for="gom-id">Gom ID</label>
    <div class="input"><span class="prefix" aria-hidden="true">@</span>
      <input id="gom-id" name="gomId" type="text" autocomplete="username" autocapitalize="none" ref={noCorrection}
        required enterkeyhint={o.enterkeyhint} value={o.value} onInput={(e) => o.onInput(e.currentTarget.value)} />
    </div>
    <Hint text={o.hint} />
  </div>
);

/** A choice among two or three: the chosen label is lit, and changing it is a quick switch with a fade (H: no sliding pill). */
export function Segmented<T extends string>(o: { name: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <div class="seg" role="radiogroup" aria-label={o.label}>
      {o.options.map(([v, label]) => (
        <label class="seg-opt"><input type="radio" name={o.name} value={v} checked={o.value === v} onChange={() => o.onChange(v)} /><span>{label}</span></label>
      ))}
    </div>
  );
}

/**
 * The language choice on the pages before sign-in (sign-in, sign-up, an invite, a reset link): the same control Settings has. With two or
 * three languages it is that switch; with more it is the picker (a sheet with a search box), so a new language is one more entry in
 * `LANGUAGES`, not a new design. The choice is remembered on this device and the page loads again in it.
 */
export function LanguageChoice(o: { languages?: readonly (readonly [Language, string])[]; current?: Language; onChange?: (value: Language) => void; reload?: () => void } = {}) {
  const languages = o.languages ?? LANGUAGES;
  const current = o.current ?? language;
  const reload = o.reload ?? (() => { location.reload(); });
  const onChange = o.onChange ?? ((value: Language) => { if (value !== language) { rememberLanguage(value); reload(); } });
  const label = say.settings.language;
  return (
    <div class="lang-choice" data-language-choice="">
      {languages.length <= 3
        ? <Segmented name="door-language" label={label} value={current} options={languages} onChange={onChange} />
        : <Picker id="door-language" label={label} value={current} options={languages} onChange={(v) => onChange(v as Language)} />}
    </div>
  );
}

/** The "this link no longer works" screen, for a dead invite or reset link. */
export const DeadLink = ({ title, body }: { title: string; body: string }) => (
  <div class="page door center">
    <Gate /><Brand />
    <div class="big-icon">{icons.clock()}</div>
    <h1>{title}</h1>
    <p class="lead">{body}</p>
    <a class="btn secondary" href="/sign-in">{say.account.signIn}</a>
    <div class="door-foot"><LanguageChoice /></div>
  </div>
);

/** From this many options a picker shows a search box. */
const SEARCH_FROM = 6;
const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const openDialog = (d: HTMLDialogElement): void => { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); };
const closeDialog = (d: HTMLDialogElement): void => { if (typeof d.close === 'function') d.close(); else d.removeAttribute('open'); };

/**
 * A choice among many (a group, a place): a row that shows what is chosen and opens a sheet with the options, a search box when there are
 * many, and the chosen one filled. The sheet is a dialog that is always in the page, shut; the row opens it.
 */
export function Picker(o: { id: string; label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const shown = o.options.find(([v]) => v === o.value)?.[1] ?? '';
  const open = () => {
    const d = dialog.current!;
    const box = d.querySelector<HTMLInputElement>('[data-picker-search]');
    if (box) { box.value = ''; for (const li of d.querySelectorAll<HTMLElement>('li')) li.hidden = false; }
    openDialog(d);
  };
  const filter = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const want = plain(input.value.trim());
    for (const li of dialog.current!.querySelectorAll<HTMLElement>('li')) li.hidden = want !== '' && !plain(li.textContent ?? '').includes(want);
  };
  return (
    <div class="field" data-picker={o.id}>
      <label for={o.id}>{o.label}</label>
      <button class="pick-row" type="button" id={o.id} data-picker-open="" onClick={open}><span>{shown}</span>{icons.chevron()}</button>
      <dialog ref={dialog} class="pcard picker" aria-label={o.label} data-modal="" data-picker-sheet="" onClick={outside(() => closeDialog(dialog.current!))}>
        <div class="pcard-head"><button class="ib" type="button" aria-label={say.common.close} onClick={() => closeDialog(dialog.current!)}>{icons.close()}</button></div>
        <h2>{o.label}</h2>
        {o.options.length < SEARCH_FROM ? null : <div class="input"><input type="search" data-picker-search="" placeholder={say.common.search} aria-label={say.common.search} autocomplete="off" onInput={filter} /></div>}
        <ul class="picks">{o.options.map(([v, label]) => (
          <li><button type="button" class="pick-opt" data-value={v} aria-pressed={v === o.value ? 'true' : 'false'}
            onClick={() => { closeDialog(dialog.current!); if (v !== o.value) o.onChange(v); }}><span>{label}</span>{v === o.value ? icons.check() : null}</button></li>
        ))}</ul>
      </dialog>
    </div>
  );
}

export interface QuestionProps {
  /** Something to choose before the yes. */
  children?: ComponentChildren;
  /** What it is, as a question. */
  title: string;
  /** The thing itself, shown: who or what this is about. */
  thing: ComponentChildren;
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
 * own styles). It opens as a modal when it is drawn, once.
 */
export function Question(q: QuestionProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { if (dialog.current && !dialog.current.open) openDialog(dialog.current); });
  return (
    <dialog ref={dialog} class="pcard question" aria-labelledby="question-title" aria-describedby="question-effect" data-question="" data-modal="" onClose={q.onNo} onClick={outside(q.onNo)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); q.onNo(); } }}>
      <h2 id="question-title">{q.title}</h2>
      <div class="question-thing" data-question-thing="">{q.thing}</div>
      <p id="question-effect" class="hint">{q.effect}</p>
      {q.children}
      <button class={`btn ${q.danger ? 'danger' : ''}`} type="button" data-question-yes="" disabled={q.busy === true} onClick={q.onYes}>{q.act}</button>
      <button class="btn secondary" type="button" data-question-no="" onClick={q.onNo}>{q.stay ?? say.common.no}</button>
    </dialog>
  );
}

export type Tab = 'chats' | 'contacts' | 'settings';

/**
 * The three places at the foot of Home, Contacts and Settings (the left column's foot on a computer): Chats, Contacts, Settings. The one
 * you are in is lit by a pill; the pill carries a view-transition name, so it slides to the next place as the page changes. `badge` is
 * the count on Contacts where the page knows it.
 */
export function TabBar({ active, badge, onChats }: { active: Tab; badge?: ComponentChildren; onChats?: (e: MouseEvent) => void }) {
  const item = (tab: Tab, href: string, label: string, icon: VNode, extra: ComponentChildren = null, onClick?: (e: MouseEvent) => void) => (
    <a class="tab-i" href={href} data-tab={tab} aria-current={active === tab ? 'page' : undefined} onClick={onClick}>
      {active === tab ? <span class="pill" aria-hidden="true" /> : null}<span class="tab-ic has-badge">{icon}{extra}</span><span class="tab-lb">{label}</span></a>
  );
  return (
    <nav class="tabbar" aria-label={say.chat.navigation}>
      {item('chats', '/', say.common.chats, icons.logo(), null, onChats)}
      {item('contacts', '/friends', say.common.contacts, icons.usersFilled(), badge ?? null)}
      {item('settings', '/settings', say.common.settings, icons.gearFilled())}
    </nav>
  );
}

export interface BarProps { title: string; back?: string; /** Takes the tap instead of the link (a page that can go back in place, with no load). */ onBack?: (e: MouseEvent) => void; actions?: ComponentChildren }

export const AppBar = (o: BarProps) => (
  <header class="bar">
    {o.back ? <a class="ib" href={o.back} aria-label={say.common.back} onClick={o.onBack}>{icons.back()}</a> : null}
    <h1>{o.title}</h1>
    {o.actions ?? null}
  </header>
);

/** Something drawn that a press opens large (zoom.tsx): a profile picture, or with `wide` a cover. */
export const Viewable = (o: { mark: string; label: string; src: string; name: string; wide?: boolean; children: ComponentChildren }) => {
  const mark = { [`data-${o.mark}`]: '' };
  return <button class={`pf-view ${o.wide ? 'wide' : ''}`} type="button" {...mark} aria-label={o.label} onClick={() => showPicture({ src: o.src, name: o.name })}>{o.children}</button>;
};

/**
 * The strip behind a profile picture: the cover, else a plain band. Both take the shape of every cover from the server's limits (as
 * sizes in the markup: the page's content security policy refuses a style attribute).
 */
export function CoverStrip({ cover }: { cover?: string | null | undefined }) {
  const l = limits();
  return cover
    ? <img class="pf-cover" src={coverUrl(cover)} width={l.coverWidth} height={l.coverHeight} alt="" decoding="async" />
    : <svg class="pf-cover" viewBox={`0 0 ${l.coverWidth} ${l.coverHeight}`} aria-hidden="true" />;
}

/** A round badge: the person's picture when they have one, else the one or two letters of their name. */
export const Avatar = (o: { name: string; small?: boolean; big?: boolean; picture?: string | null | undefined; large?: boolean }) => (
  <div class={`av a${avatarTone(o.name)} ${o.small ? 'sm' : ''} ${o.big ? 'xl' : ''} ${o.picture ? 'has-pic' : ''}`} aria-hidden="true">{o.picture
    ? <img src={avatarUrl(o.picture, o.large ?? false)} alt="" loading="lazy" decoding="async" /> : initials(o.name)}</div>
);
