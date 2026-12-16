import { html, nothing, render, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { ref } from 'lit-html/directives/ref.js';
import type { Api, Failure, Person, PushLevel, PushState, SessionInfo, TwoStepKey, User } from '../api.js';
import * as icons from '../icons.js';
import { OWNER_PARTS, mountOwner, ownerCounts, type OwnerCounts, type OwnerPart } from './owner.js';
import { mountStorage } from './storage.js';
import { mountMyStickers } from './mystickers.js';
import { LIFT_MAX, LIFT_MIN, applyBlack, applyLift, applyPalette, chosenScheme, chooseScheme, rememberPattern, storedBlack, storedLift, storedPalette, storedPattern, type Choice, type Palette, type Pattern } from '../theme.js';
import type { Installer } from '../install.js';
import { NO_PUSH_SERVICE, type Pusher } from '../push.js';
import { desktopCard } from './desktopcard.js';
import type { Desktop } from '../desktop.js';
import { appBar, tabBar, avatar, codeField, segmented, errorBox, formatTime, outside, passwordField, coverStrip, coverUrl, viewable, viewedAvatarUrl } from '../ui.js';
import { lookPicker, type LookTab } from '../lookpicker.js';
import { dismissDialog } from '../motion.js';
import { errorText, passwordHint } from '../text.js';
import { olderThan } from '../versions.js';
import { LANGUAGES, language, rememberLanguage, say, type Language } from '../say.js';
import { limits } from '../limits.js';
import { FROM_SETTINGS } from '../returnto.js';
import { latestRelease } from './whatsnew.js';
import { chooseCrop } from '../crop.js';
import { chooseTakeCalls, rememberAppCalls, takesCallsHere } from '../calls/here.js';

/** The choices for the colour scheme, in the order shown. */
const SCHEMES: ReadonlyArray<readonly [Choice, string]> = [['system', say.settings.schemeSystem], ['light', say.settings.schemeLight], ['dark', say.settings.schemeDark]];

/**
 * The parts of Settings, each at /settings/{code}: a phone shows the menu, then one part with a way back; a wide screen shows the menu
 * beside the open part (Hồ sơ when none is). The owner's parts are only for the owner. The server lists the same codes (Pages.cs).
 */
export const SECTIONS = ['profile', 'notifications', 'appearance', 'mystickers', 'privacy', 'account', ...OWNER_PARTS, 'storage'] as const;
export type Section = typeof SECTIONS[number];
const OWNER_ONLY: readonly Section[] = [...OWNER_PARTS, 'storage'];
const isOwnerPart = (s: Section): s is OwnerPart => (OWNER_PARTS as readonly string[]).includes(s);

/** The address bar, so a part has an address of its own and the back button leaves it. */
export interface SettingsNav { path(): string; push(path: string): void; replace(path: string): void; onPop(callback: () => void): void }

/** The part an address names, or null for the menu (an unknown name is the menu too). */
export function sectionOf(path: string): Section | null {
  const code = /^\/settings\/([a-z]+)\/?$/.exec(path)?.[1];
  return (SECTIONS as readonly string[]).includes(code ?? '') ? code as Section : null;
}

/** Whether the app is an older release than the server's: only where the app is got by hand (`releases`), and only on plain versions. */
const newerApp = (app: AppReload): boolean => !!app.releases && !!app.version && !!app.appVersion?.() && olderThan(app.appVersion()!, app.version);

/** The version this page runs, and "Tải lại Gom": a reload that fetches every kept file again. */
/**
 * `version`: the release the server says it is ("1.0.0", `data-version`), shown as v1.0.0; null when it says none. `appVersion`: inside
 * the Android app, the app's own (it may be a release or two behind: most of Gom is the pages). `source`: where the code and bug
 * reports are (`data-source`, Site:SourceUrl); empty hides the row. `releases`: where the desktop app is got (only that app is updated by
 * hand); with it, an app older than the server's release is told so.
 */
export interface AppReload { version: string | null; appVersion?: () => string | null; source?: string; releases?: string; reload(): void }

/**
 * `browserCalls`: this is a browser that can take calls (not the app, which rings natively), so Settings offers the switch for it.
 */
export function mountSettings(root: HTMLElement, api: Api, go: (path: string) => void, installer?: Installer, pusher?: Pusher, nav?: SettingsNav, app?: AppReload, browserCalls = false, desktop?: Desktop): void {
  let section: Section | null = sectionOf(nav?.path() ?? '/settings');
  let user: User | null = null;
  let blocked: Person[] = [];
  /** The name row is open for changing the name. */
  let nameOpen = false;
  let aboutOpen = false;
  let about = '';
  let linkStatus = '';
  /** The owner's pages mounted in their part, so opening it again does not load it twice. */
  const embedded = new WeakSet<Element>();
  let sessions: SessionInfo[] = [];
  let error: Failure | null = null;
  let nickname = '';
  let nicknameStatus = '';
  let current = '';
  let next = '';
  let shown = false;
  let passwordStatus = '';
  /** Two-step sign-in: a new key being added to an authenticator app (null: not started), what was typed, and how it went. */
  let twoStepKey: TwoStepKey | null = null;
  let twoStepCode = '';
  let twoStepPassword = '';
  let twoStepStatus = '';
  let twoStepError: Failure | null = null;
  let receipts = true;
  let receiptsStatus = '';
  let busy = false;
  let scheme: Choice = chosenScheme();
  let palette: Palette = storedPalette();
  let pattern: Pattern = storedPattern();
  /** The sheet for colour and background, while it is open: the tab shown. */
  let looking: { tab: LookTab } | null = null;
  let black = storedBlack();
  /** How deep dark pages are on this device (percent of the pair's own dark; the slider). */
  let lift = storedLift();
  let installStatus = '';
  /** A picture chosen for the profile, not saved yet: the file, and what the preview shows (read as a data: address, which the page's rules allow). */
  let pictureStatus = '';
  /** Notifications on this server (null: off, or not known yet), and on this device. */
  let push: PushState | null = null;
  let pushStatus = '';
  let pushBusy = false;
  /** What is typed to confirm deleting the account: the person's own Gom ID. */
  let confirmDelete = '';
  /** The owner's counts under their menu rows (null: not known yet). */
  let counts: OwnerCounts | null = null;
  /** How many sticker packs this person made (null: not known yet), under their row. */
  let myPacks: number | null = null;

  const row = (s: SessionInfo) => html`
    <li class="li" data-session=${s.id}>
      <div class="t">
        <b>${s.deviceLabel}${s.current ? html`<span class="tag">${say.settings.thisDevice}</span>` : nothing}</b>
        <small>${say.settings.lastSeen(formatTime(s.lastSeenAt))}</small>
      </div>
      ${s.current ? nothing : html`<button class="btn secondary small" type="button" @click=${() => endSession(s.id)}>${say.settings.signOutDevice}</button>`}
    </li>`;

  /** The part shown in the pane: the open one, or Hồ sơ beside the menu on a wide screen. */
  const openPart = (): Section => section ?? 'profile';
  const title = (s: Section): string => ({
    profile: say.settings.profile, notifications: say.settings.notifications, appearance: say.settings.appearanceAndLanguage, mystickers: say.settings.myStickers,
    privacy: say.settings.privacy, account: say.settings.account, invites: say.owner.invites, requests: say.owner.signUp,
    members: say.owner.members, stickers: say.owner.stickers, contact: say.owner.contactHeading, storage: say.settings.storage,
  })[s];

  /** Whether the open part was opened from the menu in this page, so the menu is the entry before it in the history. */
  let fromMenu = false;
  /** The bar's back arrow: the same as the phone's back button, with no page load: one step back in the history when the menu is the entry before, else to the menu in place. */
  function backToMenu(e: MouseEvent): void {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || nav === undefined) return;
    e.preventDefault();
    if (fromMenu) { fromMenu = false; history.back(); return; }
    section = null;
    nav.replace('/settings');
    update();
  }

  /** Opens a part in place (no new page), with its own address; a click with a modifier key opens the link as a browser does. */
  function open(e: MouseEvent, s: Section): void {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (section === s) return;
    if (section === null) fromMenu = true;
    section = s;
    nav?.push(`/settings/${s}`);
    update();
    root.querySelector<HTMLElement>('.settings-pane h1')?.focus?.();
  }

  /** An owner's part, mounted once into its place (its bar is hidden: the pane has one); a change there renews the menu's counts. */
  function embed(el: Element | undefined, which: OwnerPart | 'storage'): void {
    if (!(el instanceof HTMLElement) || embedded.has(el)) return;
    embedded.add(el);
    if (which === 'storage') mountStorage(el, api, go); else mountOwner(el, api, go, location.origin, which, () => void loadCounts());
  }

  async function loadMyPacks(): Promise<void> {
    const r = await api.stickerPacks();
    myPacks = r.ok ? r.data.filter((p) => p.mine).length : null;
    update();
  }

  /** The person's own stickers, mounted once into their place; a change there renews the menu's count. */
  function embedMine(el: Element | undefined): void {
    if (!(el instanceof HTMLElement) || embedded.has(el)) return;
    embedded.add(el);
    mountMyStickers(el, api, { pack: new URLSearchParams(location.search).get('pack'), changed: () => void loadMyPacks() });
  }

  async function loadCounts(): Promise<void> {
    counts = await ownerCounts(api);
    update();
  }

  /** Signed out meanwhile: to sign in, then back to this same part. */
  const signIn = () => go(`/sign-in?next=${encodeURIComponent(section === null ? '/settings' : `/settings/${section}`)}`);

  const friendLink = (u: User) => `${location.origin}/add/${u.gomId}`;
  async function copyLink(u: User): Promise<void> {
    try { await navigator.clipboard.writeText(friendLink(u)); linkStatus = say.friends.copied; } catch { linkStatus = say.friends.copyFailed; }
    update();
  }

  async function unblock(gomId: string): Promise<void> {
    const result = await api.unblock(gomId);
    if (!result.ok) { if (result.error === 'unauthorized') { signIn(); return; } error = result; update(); return; }
    blocked = blocked.filter((p) => p.gomId !== gomId);
    update();
  }

  /**
   * Hồ sơ's top, laid out as others see it: the cover with a button to choose one, the picture over it with a camera button, and the
   * name. A photo's part is chosen in a dialog before it is saved. Without uploads on the server, only the letters on a plain band.
   */
  const pictureCard = (u: User) => html`
    <div class="me" data-avatar>
      <div class="pf-coverbox">${u.cover ? viewable('view-cover', say.chat.viewCover, coverUrl(u.cover), u.displayName, coverStrip(u.cover), true) : coverStrip(null)}
        <label class="btn secondary small pf-coverbtn" for="cover-file" data-cover-pick>${icons.camera()} ${u.cover ? say.settings.changeCover : say.settings.addCover}</label>
        <input class="file-input" id="cover-file" type="file" accept="image/jpeg,image/png,image/webp" data-cover-file ?disabled=${busy}
          @change=${picked((file) => void chooseCover(file))}>
      </div>
      <div class="pf-who">
        <div class="me-pic">${u.avatar ? viewable('view-picture', say.chat.viewAvatar, viewedAvatarUrl(u.avatar), u.displayName, avatar(u.displayName, false, true, u.avatar, true)) : avatar(u.displayName, false, true, null)}
          <label class="me-cam" for="avatar-file" title=${u.avatar ? say.settings.changePicture : say.settings.choosePicture}>${icons.camera()}
            <span class="sr-only">${u.avatar ? say.settings.changePicture : say.settings.choosePicture}</span></label>
          <input class="file-input" id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-avatar-file ?disabled=${busy}
            @change=${picked((file) => void choosePicture(file))}>
        </div>
        <div class="pf-name"><b>${u.displayName}</b><small>@${u.gomId}</small></div>
      </div>
      ${u.avatar || u.cover ? html`<div class="pf-remove">
        ${u.avatar ? html`<button class="btn secondary small" type="button" data-avatar-remove ?disabled=${busy} @click=${() => void removePicture()}>${say.settings.removePicture}</button>` : nothing}
        ${u.cover ? html`<button class="btn secondary small" type="button" data-cover-remove ?disabled=${busy} @click=${() => void removeCover()}>${say.settings.removeCover}</button>` : nothing}
      </div>` : nothing}
      <p class="hint" role="status" data-avatar-status>${pictureStatus}</p>
    </div>`;

  /** The file just picked, handed on; the field is emptied so the same one can be picked again. */
  const picked = (take: (file: File) => void) => (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) take(file);
  };

  /** The name others see and "Giới thiệu" (each opened to change it), the Gom ID, and the link that lets someone send a friend request. */
  const profileRows = (u: User) => html`
    <ul class="kv">
      <li><details class="kv-edit" ?open=${nameOpen} @toggle=${(e: Event) => { nameOpen = (e.target as HTMLDetailsElement).open; }}>
        <summary><span class="t"><small>${say.settings.displayName}</small><b>${u.displayName}</b></span>
          <span class="kv-i" aria-hidden="true">${icons.pencil()}</span><span class="sr-only">${say.settings.editName}</span></summary>
        <form data-nickname @submit=${saveNickname}>
          <label class="sr-only" for="display-name">${say.settings.displayName}</label>
          <div class="input"><input id="display-name" name="displayName" type="text" autocomplete="nickname" maxlength=${limits().nameChars} enterkeyhint="done"
            .value=${nickname} @input=${(e: Event) => { nickname = (e.target as HTMLInputElement).value; }}></div>
          <p class="hint">${say.settings.displayNameHint(u.gomId)}</p>
          <button class="btn" type="submit" ?disabled=${busy}>${say.settings.saveName}</button>
        </form>
      </details></li>
      <li data-about-row><details class="kv-edit" ?open=${aboutOpen} @toggle=${(e: Event) => { aboutOpen = (e.target as HTMLDetailsElement).open; }}>
        <summary><span class="t"><small>${say.common.about}</small><b class="pf-about ${u.about ? '' : 'none'}">${u.about || say.settings.noAbout}</b></span>
          <span class="kv-i" aria-hidden="true">${icons.pencil()}</span><span class="sr-only">${say.settings.editAbout}</span></summary>
        <form data-about @submit=${saveAbout}>
          <label class="sr-only" for="about">${say.common.about}</label>
          <div class="input"><textarea id="about" name="about" rows="3" maxlength=${limits().aboutChars}
            .value=${about} @input=${(e: Event) => { about = (e.target as HTMLTextAreaElement).value; }}></textarea></div>
          <p class="hint">${say.settings.aboutHint(limits().aboutChars, limits().aboutLines)}</p>
          <button class="btn" type="submit" ?disabled=${busy}>${say.settings.saveAbout}</button>
        </form>
      </details></li>
      <li><span class="t"><small>${say.settings.gomId}</small><b>@${u.gomId}</b></span></li>
      <li><span class="t"><small>${say.settings.friendLink}</small><b data-friend-link>${friendLink(u)}</b></span>
        <button class="ib" type="button" data-copy-link aria-label=${say.friends.copyLink} @click=${() => void copyLink(u)}>${icons.copy()}</button></li>
    </ul>
    <p class="hint" role="status" data-nickname-status>${nicknameStatus || linkStatus}</p>
    <p class="hint">${say.settings.profileNote}</p>`;

  /** Notifications for this device: a switch, how much they say, or why this device cannot have them. */
  const pushCard = (p: PushState) => {
    const support = pusher?.support() ?? 'unsupported';
    return html`
      <div class="card" data-push>
        ${support === 'needs-home-screen' ? html`<p class="hint" data-push-home>${say.settings.pushHomeScreen}</p>`
          : support === 'unsupported' ? html`<p class="hint" data-push-unsupported>${say.settings.pushUnsupported}</p>`
          : !p.subscribed && pusher!.permission() === 'denied' ? html`<p class="hint" data-push-blocked>${say.settings.pushBlocked}</p>`
          : html`
            <div class="pick"><input type="checkbox" id="push-on" data-push-switch .checked=${live(p.subscribed)} ?disabled=${pushBusy}
              @change=${(e: Event) => void setPushOn((e.target as HTMLInputElement).checked)}>
              <label for="push-on">${say.settings.pushOn}</label></div>
            ${p.subscribed ? html`
              <div class="push-level" data-push-level>
                <span class="field-title">${say.settings.pushShows}</span>
                ${segmented<PushLevel>({ name: 'push-level', label: say.settings.pushShows, value: p.level, options: [['words', say.settings.pushLevelWords], ['name', say.settings.pushLevelName], ['nothing', say.settings.pushLevelNothing]], onChange: (value) => void setPushLevel(value) })}
                <p class="hint">${say.settings.pushPreviewLead}</p>
                <div class="push-preview" data-push-preview aria-live="polite"><span class="push-mark" aria-hidden="true">G</span>
                  <span class="t"><b>${say.settings.pushPreview[p.level][0]}</b><small>${say.settings.pushPreview[p.level][1]}</small></span></div>
              </div>` : nothing}
            ${p.subscribed && p.level === 'words' ? html`<p class="hint" data-push-words-note>${say.settings.pushWordsNote}</p>` : nothing}`}
        <p class="hint" role="status" data-push-status>${pushStatus}</p>
      </div>`;
  };

  /** Whether this browser rings for calls (`calls/here.ts`): only in a browser that can take them. */
  const callsCard = () => !browserCalls ? nothing : html`
    <h2 class="section">${say.settings.callsHeading}</h2>
    <div class="pick" data-calls-here><input type="checkbox" id="calls-here" .checked=${live(takesCallsHere(matchMedia('(pointer: coarse)').matches))}
      @change=${(e: Event) => { chooseTakeCalls((e.target as HTMLInputElement).checked); update(); }}><label for="calls-here">${say.settings.callsHere}</label></div>
    <p class="hint">${say.settings.callsHereNote}</p>`;

  /** Deleting the account, for good: opened first, then what it does, then the person's own Gom ID typed out before the button works. */
  const deleteCard = (u: User) => {
    const typed = confirmDelete.trim().replace(/^@/, '').toLowerCase();
    return html`
      <h2 class="section">${say.settings.dangerZone}</h2>
      <details class="card danger-zone" data-delete-zone>
        <summary class="btn danger">${say.settings.deleteOpen}</summary>
        <form data-delete-account @submit=${deleteAccount}>
          <p class="hint">${say.settings.deleteNote}</p>
          <label for="delete-confirm">${say.settings.deleteConfirm(u.gomId)}</label>
          <div class="input"><input id="delete-confirm" name="confirm" type="text" autocomplete="off" autocapitalize="none" spellcheck="false"
            .value=${live(confirmDelete)} @input=${(e: Event) => { confirmDelete = (e.target as HTMLInputElement).value; update(); }}></div>
          <button class="btn danger arm" type="submit" data-delete-button ?disabled=${busy || typed !== u.gomId}>${say.settings.deleteForever}</button>
        </form>
      </details>`;
  };

  /** What a row in the menu says under its title: how that part is set now. */
  const summary = (s: Section): string => {
    switch (s) {
      case 'notifications': {
        if (desktop !== undefined) { const d = desktop.settings(); return d.notifications ? say.settings.pushSummary[d.level] : say.settings.pushSummaryOff; }
        const support = pusher?.support() ?? 'unsupported';
        if (push === null || support === 'unsupported') return say.settings.pushSummaryNone;
        return push.subscribed ? say.settings.pushSummary[push.level] : say.settings.pushSummaryOff;
      }
      case 'appearance': return [SCHEMES.find(([v]) => v === scheme)?.[1] ?? '', say.settings.palettes[palette], LANGUAGES.find(([v]) => v === language)?.[1] ?? ''].join(' · ');
      case 'mystickers': return myPacks === null ? '' : say.settings.stickersSummary(myPacks);
      case 'privacy': return say.settings.receiptsSummary(receipts);
      case 'account': return say.settings.accountSummary(sessions.length);
      case 'invites': return counts === null ? '' : say.settings.invitesSummary(counts.activeInvites);
      case 'requests': return counts === null ? '' : say.settings.requestsSummary(counts.waiting, counts.signUpOpen);
      case 'members': return counts === null ? '' : say.settings.membersSummary(counts.members);
      case 'stickers': return counts === null ? '' : say.settings.stickersSummary(counts.packs);
      case 'contact': return counts === null ? '' : say.settings.contactSummary(counts.contacts);
      case 'storage': return say.settings.storageSummary;
      default: return '';
    }
  };

  const ICONS: Record<Section, () => TemplateResult> = {
    profile: icons.users, notifications: icons.bell, appearance: icons.palette, mystickers: icons.smile, privacy: icons.lock, account: icons.shield,
    invites: icons.copy, requests: icons.users, members: icons.users, stickers: icons.smile, contact: icons.info, storage: icons.disk,
  };

  /** What kind of thing a row is, for the colour of its icon (the same in every mode). */
  const KIND: Record<Section, 'notice' | 'look' | 'privacy' | 'people' | 'app'> = {
    profile: 'people', notifications: 'notice', appearance: 'look', mystickers: 'look', privacy: 'privacy', account: 'privacy',
    invites: 'people', requests: 'people', members: 'people', stickers: 'look', contact: 'app', storage: 'app',
  };

  /** One row of the menu: a link to its part, the open one marked (a wide screen shows it beside the menu). */
  const navRow = (s: Section) => html`
    <li><a href=${`/settings/${s}`} data-section-link=${s} aria-current=${openPart() === s ? 'page' : nothing} @click=${(e: MouseEvent) => open(e, s)}>
      <span class="lead-i" data-kind=${KIND[s]}>${ICONS[s]()}</span>
      <span class="t"><b>${title(s)}</b><small>${summary(s)}</small></span>
      <span class="chev">${icons.chevron()}</span>
    </a></li>`;

  const menu = (u: User) => html`
    <a class="profile" href="/settings/profile" data-profile data-section-link="profile" aria-current=${openPart() === 'profile' ? 'page' : nothing}
      @click=${(e: MouseEvent) => open(e, 'profile')}>
      <span class="profile-cover" data-profile-cover>${coverStrip(u.cover)}</span>${avatar(u.displayName, false, true, u.avatar)}
      <span class="t"><b>${u.displayName}</b><small>@${u.gomId}</small></span><span class="chev">${icons.chevron()}</span></a>
    <ul class="nav">${(['notifications', 'appearance', 'mystickers', 'privacy', 'account'] as const).map(navRow)}</ul>
    ${u.isOwner ? html`<h2 class="section">${say.settings.ownerHeading}</h2><ul class="nav">${OWNER_ONLY.map(navRow)}</ul>` : nothing}
    ${installer?.available() ? html`
      <ul class="nav"><li><button type="button" data-install-button @click=${installApp}>
        <span class="lead-i" data-kind="app">${icons.phone()}</span><span class="t"><b>${say.settings.installRow}</b><small>${say.settings.installSummary}</small></span>
        <span class="chev">${icons.chevron()}</span></button></li></ul>` : nothing}
    ${installStatus === '' ? nothing : html`<p class="hint" role="status" data-install-status>${installStatus}</p>`}
    ${app === undefined ? nothing : html`
      <ul class="nav"><li><button type="button" data-reload-app @click=${() => app.reload()}>
        <span class="lead-i" data-kind="app">${icons.reload()}</span><span class="t"><b>${say.settings.reloadRow}</b><small data-versions>${say.settings.reloadSummary(app.version)}${app.appVersion?.() ? ` · ${say.settings.appVersion(app.appVersion()!)}` : ''}</small></span>
        </button></li>
        ${newerApp(app) ? html`<li><a href=${app.releases!} target="_blank" rel="noopener" data-app-update><span class="lead-i" data-kind="app">${icons.download()}</span>
          <span class="t"><b>${say.settings.appUpdateRow}</b><small>${say.settings.appUpdateSummary(app.version!)}</small></span><span class="chev">${icons.chevron()}</span></a></li>` : nothing}
        <li><a href="/whats-new" data-whats-new-link><span class="lead-i" data-kind="app">${icons.sparkle()}</span>
          <span class="t"><b>${say.whatsNew.title}</b><small>${say.whatsNew.latest(latestRelease())}</small></span><span class="chev">${icons.chevron()}</span></a></li></ul>`}
    <ul class="nav"><li><a href="/help?${FROM_SETTINGS}" data-help-link><span class="lead-i" data-kind="app">${icons.info()}</span><span class="t"><b>${say.help.link}</b></span>
      <span class="chev">${icons.chevron()}</span></a></li>
      <li><a href="/privacy?${FROM_SETTINGS}" data-policy-link><span class="lead-i" data-kind="privacy">${icons.shield()}</span><span class="t"><b>${say.settings.policyRow}</b></span>
      <span class="chev">${icons.chevron()}</span></a></li>
      ${app?.source ? html`<li><a href=${app.source} target="_blank" rel="noopener" data-source-link><span class="lead-i" data-kind="app">${icons.file()}</span>
        <span class="t"><b>${say.settings.sourceRow}</b><small>${say.settings.sourceSummary}</small></span><span class="chev">${icons.chevron()}</span></a></li>` : nothing}</ul>
    <button class="btn secondary signout" type="button" data-signout @click=${signOut}>${icons.signOut()}${say.common.signOut}</button>`;

  /** The parts, each in the DOM and shown only when it is the one open (the owner's two are mounted when opened). */
  const part = (s: Section, body: unknown) => html`<section class="part" data-part=${s} aria-label=${title(s)} ?hidden=${openPart() !== s}>${body}</section>`;

  /** Colour and background: one row with your choice, opening a sheet with a preview and three tabs (Scripts/lookpicker.ts). */
  const lookRow = () => html`
    <button class="lookrow" type="button" data-look-open aria-haspopup="dialog" @click=${() => { looking = { tab: 'colour' }; update(); }}>
      <span class="dot" data-palette=${palette} aria-hidden="true"></span>
      <span class="thumb" data-palette=${palette} aria-hidden="true"><span class="backdrop" data-pattern=${pattern}></span></span>
      <span class="t"><b>${say.settings.palettes[palette]}</b><small>${say.settings.patterns[pattern]}</small></span>
      <span class="chev">${icons.chevron()}</span></button>`;
  const lookSheet = () => {
    const l = looking;
    if (l === null) return nothing;
    const close = () => dismissDialog(root.querySelector('[data-look-panel]'), () => { looking = null; update(); });
    return html`
      <dialog class="pcard look" aria-labelledby="look-title" data-look-panel data-modal @close=${close} @click=${outside(close)}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head look-head"><h2 id="look-title">${say.chat.look}</h2><button class="ib" type="button" aria-label=${say.common.close} @click=${close}>${icons.close()}</button></div>
        ${lookPicker({ tab: l.tab, onTab: (tab) => { l.tab = tab; update(); }, palette, pattern, each: false, disabled: busy,
          onPalette: (chosen) => { if (chosen !== null) void choosePalette(chosen); }, onPattern: (chosen) => { if (chosen !== null) void choosePattern(chosen); } })}
        <button class="btn" type="button" data-look-done @click=${close}>${say.chat.lookDone}</button>
      </dialog>`;
  };

  const parts = (u: User) => html`
    ${part('profile', html`${pictureCard(u)}${profileRows(u)}`)}
    ${part('notifications', html`${desktop !== undefined ? desktopCard(desktop) : push === null ? html`<p class="hint" data-push-unsupported>${say.settings.pushUnsupported}</p>` : pushCard(push)}${callsCard()}`)}
    ${part('appearance', html`
      <h2 class="section">${say.settings.schemeHeading}</h2>
      <div data-scheme>${segmented({ name: 'scheme', label: say.settings.scheme, value: scheme, options: SCHEMES,
        onChange: (value) => { scheme = value; chooseScheme(value); update(); } })}</div>
      <div class="field" data-dark-lift>
        <label for="lift">${say.settings.darkDepth}</label>
        <input id="lift" name="lift" type="range" min=${LIFT_MIN} max=${LIFT_MAX} step="1" .value=${live(String(lift))} ?disabled=${black} aria-describedby="lift-note"
          @input=${(e: Event) => { lift = Number((e.target as HTMLInputElement).value); applyLift(lift); }}>
        <div class="lift-ends" aria-hidden="true"><span>${say.settings.darkDeeper}</span><span>${say.settings.darkLighter}</span></div>
        <p class="hint" id="lift-note">${say.settings.darkDepthNote}</p></div>
      <div class="pick"><input type="checkbox" id="black" data-black-switch aria-describedby="black-note" .checked=${live(black)}
        @change=${(e: Event) => { black = (e.target as HTMLInputElement).checked; applyBlack(black); update(); }}>
        <label for="black">${say.settings.black}</label></div>
      <p class="hint" id="black-note">${say.settings.blackNote}</p>
      <h2 class="section">${say.chat.look}</h2>
      ${lookRow()}
      ${lookSheet()}
      <h2 class="section">${say.settings.language}</h2>
      <div data-language>${segmented({ name: 'language', label: say.settings.language, value: language, options: LANGUAGES,
        onChange: (value) => { if (!busy) void chooseLanguage(value); } })}</div>`)}
    ${part('privacy', html`
      <h2 class="section">${say.settings.seen}</h2>
      <div class="card">
        <div class="pick"><input type="checkbox" id="receipts" name="receipts" .checked=${live(receipts)} @change=${(e: Event) => void saveReceipts((e.target as HTMLInputElement).checked)}>
          <label for="receipts">${say.settings.receipts}</label></div>
        <p class="hint">${say.settings.receiptsNote}</p>
        <p class="hint" role="status" data-receipts-status>${receiptsStatus}</p>
      </div>
      <h2 class="section">${say.settings.blocked}</h2>
      ${blocked.length === 0 ? html`<p class="hint" data-blocked-none>${say.settings.blockedNone}</p>` : html`
        <ul class="list">${blocked.map((p) => html`
          <li class="li" data-blocked=${p.gomId}>${avatar(p.displayName, false, false, p.avatar)}
            <div class="t"><b>${p.displayName}</b><small>@${p.gomId}</small></div>
            <button class="btn secondary small" type="button" @click=${() => void unblock(p.gomId)}>${say.friends.unblock}</button></li>`)}</ul>`}
      <p class="hint">${say.settings.blockedNote}</p>`)}
    ${part('mystickers', openPart() === 'mystickers' ? html`<div class="embed" ${ref(embedMine)}></div>` : nothing)}
    ${part('account', html`
      <h2 class="section">${say.settings.password}</h2>
      <form class="card" data-password @submit=${savePassword}>
        <input class="sr-only" name="username" type="text" autocomplete="username" readonly tabindex="-1" aria-hidden="true" .value=${u.gomId}>
        ${passwordField({ label: say.settings.currentPassword, name: 'current', autocomplete: 'current-password', value: current, shown,
          onInput: (v) => { current = v; }, onToggle: toggleShown })}
        ${passwordField({ label: say.settings.newPassword, name: 'password', autocomplete: 'new-password', value: next, shown,
          hint: `${passwordHint()} ${say.settings.othersSignedOut}`, onInput: (v) => { next = v; }, onToggle: toggleShown })}
        <button class="btn" type="submit" ?disabled=${busy}>${say.settings.changePassword}</button>
        <p class="hint" role="status" data-password-status>${passwordStatus}</p>
      </form>
      <h2 class="section">${say.settings.devices}</h2>
      <ul class="list">${sessions.map(row)}</ul>
      ${twoStepCard(u)}
      ${u.isOwner ? nothing : deleteCard(u)}`)}
    ${u.isOwner ? html`
      ${OWNER_ONLY.map((s) => part(s, openPart() === s ? html`<div class="embed" ${ref((el) => embed(el, isOwnerPart(s) ? s : 'storage'))}></div>` : nothing))}` : nothing}`;

  /**
   * A refusal is said where the person is looking: at the top of the open part, or in the menu while none is open (a phone shows only
   * one of the two).
   */
  const view = () => html`
    <div class="settings" data-open=${section ?? ''}>
      <div class="settings-menu">
        ${appBar({ title: say.settings.title })}
        <div class="page">
          ${section === null ? errorBox(error) : nothing}
          ${user === null ? nothing : menu(user)}
        </div>
        ${tabBar('settings')}
      </div>
      <div class="settings-pane">
        ${appBar({ title: title(openPart()), back: '/settings', onBack: backToMenu })}
        <div class="page">
          ${section === null ? nothing : errorBox(error)}
          ${user === null ? nothing : parts(user)}
        </div>
      </div>
    </div>`;
  /** The refusal last drawn: a new one is brought into view, as the form that was refused may be far below it. */
  let shownError: Failure | null = null;
  const update = () => {
    render(view(), root);
    // A dialog drawn is opened, except a chooser's sheet: that opens when its button is pressed, and not at the next change of the page.
    for (const d of root.querySelectorAll<HTMLDialogElement>('dialog[data-modal]:not([data-picker-sheet])')) if (!d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); }
    if (error === shownError) return;
    shownError = error;
    if (error !== null) root.querySelector('.settings > * > .page > [role="alert"]')?.scrollIntoView?.({ block: 'center' });
  };
  desktop?.onSettings(() => update());   // the app changed a choice (its tray menu), or answered one

  async function load(): Promise<void> {
    const [result, blocks] = await Promise.all([api.sessions(), api.blocks()]);
    if (result.ok) sessions = result.data; else error = result;
    if (blocks.ok) blocked = blocks.data;
    update();
  }

  /** A member at an owner's part (an old link, say) gets the menu: the part would only show refusals. */
  function guard(): void {
    if (section !== null && OWNER_ONLY.includes(section) && user !== null && !user.isOwner) { section = null; nav?.replace('/settings'); }
  }

  /** The person's colour: drawn at once, then saved with their account; put back, with the reason, if the server says no. */
  async function choosePalette(chosen: Palette): Promise<void> {
    const before = palette;
    palette = chosen; error = null; applyPalette(chosen); update();
    const result = await api.setPalette(chosen);
    if (result.ok) return;
    palette = before; applyPalette(before); error = result; update();
  }

  /** The background behind the person's messages: remembered at once, then saved with their account; put back if the server says no. */
  async function choosePattern(chosen: Pattern): Promise<void> {
    const before = pattern;
    pattern = chosen; error = null; rememberPattern(chosen); update();
    const result = await api.setPattern(chosen);
    if (result.ok) return;
    pattern = before; rememberPattern(before); error = result; update();
  }

  /** The person's language for every device: saved with their account, then this page again in it. */
  async function chooseLanguage(chosen: Language): Promise<void> {
    busy = true; error = null; update();
    const result = await api.setLanguage(chosen);
    busy = false;
    if (!result.ok) { error = result; update(); return; }
    rememberLanguage(chosen);
    go(section === null ? '/settings' : `/settings/${section}`);
  }

  async function saveReceipts(enabled: boolean): Promise<void> {
    receipts = enabled; receiptsStatus = ''; error = null;
    const result = await api.setReceipts(enabled);
    if (result.ok) receiptsStatus = say.settings.saved; else { receipts = !enabled; error = result; }
    update();
  }

  const toggleShown = () => { shown = !shown; update(); };

  async function installApp(): Promise<void> {
    const result = await installer?.install();
    installStatus = result === 'accepted' ? say.settings.installed : '';
    update();
  }

  async function choosePicture(file: File): Promise<void> {
    pictureStatus = ''; update();
    const chosen = await chooseCrop(file);
    if (chosen === null || busy || user === null) return;
    busy = true; pictureStatus = say.settings.saving; update();
    const result = await api.setAvatar(file, chosen.crop);
    busy = false;
    if (result.ok) { user = { ...user, avatar: result.data.avatar }; pictureStatus = say.settings.pictureSaved; }
    else if (result.error === 'unauthorized') { signIn(); return; }
    else pictureStatus = errorText(result);
    update();
  }

  async function chooseCover(file: File): Promise<void> {
    pictureStatus = ''; update();
    const chosen = await chooseCrop(file, 'cover');
    if (chosen === null || busy || user === null) return;
    busy = true; pictureStatus = say.settings.saving; update();
    const result = await api.setCover(file, chosen.crop);
    busy = false;
    if (result.ok) { user = { ...user, cover: result.data.cover }; pictureStatus = say.settings.pictureSaved; }
    else if (result.error === 'unauthorized') { signIn(); return; }
    else pictureStatus = errorText(result);
    update();
  }

  async function removeCover(): Promise<void> {
    if (busy || user === null) return;
    busy = true; update();
    const result = await api.removeCover();
    busy = false;
    if (result.ok) { user = { ...user, cover: null }; pictureStatus = say.settings.pictureRemoved; }
    else if (result.error === 'unauthorized') { signIn(); return; }
    else pictureStatus = errorText(result);
    update();
  }

  async function removePicture(): Promise<void> {
    if (busy || user === null) return;
    busy = true; update();
    const result = await api.removeAvatar();
    busy = false;
    if (result.ok) { user = { ...user, avatar: null }; pictureStatus = say.settings.pictureRemoved; }
    else if (result.error === 'unauthorized') { signIn(); return; }
    else pictureStatus = errorText(result);
    update();
  }

  /** On: ask the browser (this runs in the tap, as iPhones require), then tell the server. Off: both forget this device. */
  async function setPushOn(on: boolean): Promise<void> {
    if (push === null || pusher === undefined || pushBusy) return;
    pushBusy = true; pushStatus = ''; update();
    if (on) {
      const sub = await pusher.subscribe(push.key);
      if (sub === 'denied') pushStatus = say.settings.pushDenied;
      else if (sub === 'failed') pushStatus = say.settings.pushFailed;
      else if (sub === 'no-service') pushStatus = NO_PUSH_SERVICE;
      else {
        const result = await api.setPush(sub, push.level);
        if (result.ok) { push = { ...push, subscribed: true }; pushStatus = say.settings.pushTurnedOn; }
        else if (result.error === 'unauthorized') { signIn(); return; }
        else pushStatus = errorText(result);
      }
    } else {
      const sub = await pusher.current();
      await pusher.unsubscribe();
      const result = await api.removePush(sub);
      if (result.ok) { push = { ...push, subscribed: false }; pushStatus = say.settings.pushTurnedOff; }
      else if (result.error === 'unauthorized') { signIn(); return; }
      else pushStatus = errorText(result);
    }
    pushBusy = false;
    update();
  }

  async function setPushLevel(level: PushLevel): Promise<void> {
    if (push === null || pusher === undefined || pushBusy) return;
    pushBusy = true; pushStatus = ''; update();
    const sub = await pusher.current();
    const result = sub === null ? null : await api.setPush(sub, level);
    pushBusy = false;
    if (result?.ok) { push = { ...push, level }; pushStatus = say.settings.saved; }
    else if (result === null) { push = { ...push, subscribed: false }; pushStatus = say.settings.pushGone; }
    else if (result.error === 'unauthorized') { signIn(); return; }
    else pushStatus = errorText(result);
    update();
  }

  async function saveNickname(event: Event): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true; error = null; nicknameStatus = ''; update();
    const result = await api.setNickname(nickname);
    busy = false;
    if (result.ok) { user = { ...user, ...result.data }; nickname = result.data.displayName; nicknameStatus = say.settings.saved; } else error = result;
    update();
  }

  async function saveAbout(event: Event): Promise<void> {
    event.preventDefault();
    if (busy || user === null) return;
    busy = true; error = null; nicknameStatus = ''; update();
    const result = await api.setAbout(about);
    busy = false;
    if (result.ok) { user = { ...user, about: result.data.about }; about = result.data.about ?? ''; nicknameStatus = say.settings.saved; } else error = result;
    update();
  }

  /** Two-step sign-in (Settings › Account): what it is and a button to start; the key to add; or, when on, the way to turn it off. */
  const twoStepCard = (u: User) => {
    /** On a phone the authenticator app is on the same device: it opens first, and the QR code (for another phone) is folded away. */
    const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const fields = html`
      ${codeField({ value: twoStepCode, onInput: (v) => { twoStepCode = v; } })}
      <input class="sr-only" name="username" type="text" autocomplete="username" readonly tabindex="-1" aria-hidden="true" .value=${u.gomId}>
      ${passwordField({ label: say.account.password, name: 'two-step-password', autocomplete: 'current-password', value: twoStepPassword, shown,
        onInput: (v) => { twoStepPassword = v; }, onToggle: toggleShown })}`;
    return html`
      <h2 class="section">${say.settings.twoStep}</h2>
      ${u.twoStep === true ? html`
        <form class="card" data-two-step="on" @submit=${(e: Event) => void twoStepOff(e, u)}>
          ${errorBox(twoStepError)}
          <p class="hint">${say.settings.twoStepOnNote}</p>
          ${fields}
          <button class="btn secondary danger-text" type="submit" ?disabled=${busy}>${say.settings.twoStepTurnOff}</button>
          <p class="hint" role="status" data-two-step-status>${twoStepStatus}</p>
        </form>`
      : twoStepKey === null ? html`
        <div class="card" data-two-step="off">
          <p class="hint">${say.settings.twoStepOffNote}</p>
          <button class="btn secondary" type="button" data-two-step-start ?disabled=${busy} @click=${() => void twoStepStart()}>${say.settings.twoStepStart}</button>
          ${errorBox(twoStepError)}
          <p class="hint" role="status" data-two-step-status>${twoStepStatus}</p>
        </div>`
      : html`
        <form class="card" data-two-step="setup" @submit=${(e: Event) => void twoStepOn(e, u)}>
          ${errorBox(twoStepError)}
          <p class="hint">${phone ? say.settings.twoStepOnPhone : say.settings.twoStepScan}</p>
          ${phone ? html`<a class="btn" href=${twoStepKey.uri} data-two-step-app>${say.settings.twoStepOpenApp}</a>` : nothing}
          <details class="qr-box" data-two-step-qr-box ?open=${!phone}>
            <summary>${phone ? say.settings.twoStepOtherPhone : say.settings.twoStepQrShow}</summary>
            <img class="qr" src=${twoStepKey.qr} alt=${say.settings.twoStepQr} width="200" height="200" data-two-step-qr>
          </details>
          <p class="key"><small>${say.settings.twoStepKey}</small> <code data-two-step-key>${twoStepKey.key.replace(/(.{4})/g, '$1 ').trim()}</code></p>
          <p class="hint">${say.settings.twoStepConfirm}</p>
          ${fields}
          <button class="btn" type="submit" ?disabled=${busy}>${say.settings.twoStepTurnOn}</button>
          <button class="btn secondary" type="button" data-two-step-cancel @click=${() => { twoStepKey = null; twoStepError = null; twoStepCode = ''; twoStepPassword = ''; update(); }}>${say.common.cancel}</button>
        </form>`}`;
  };

  async function twoStepStart(): Promise<void> {
    busy = true; twoStepError = null; twoStepStatus = ''; update();
    const result = await api.twoStepNew();
    busy = false;
    if (result.ok) twoStepKey = result.data; else twoStepError = result;
    update();
  }

  async function twoStepOn(event: Event, u: User): Promise<void> {
    event.preventDefault();
    if (busy || twoStepKey === null) return;
    busy = true; twoStepError = null; update();
    const result = await api.twoStepOn(twoStepKey.key, twoStepCode, twoStepPassword);
    busy = false; twoStepCode = '';
    if (!result.ok) { twoStepError = result; update(); return; }
    u.twoStep = true; twoStepKey = null; twoStepPassword = ''; twoStepStatus = say.settings.twoStepNowOn;
    update();
  }

  async function twoStepOff(event: Event, u: User): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true; twoStepError = null; twoStepStatus = ''; update();
    const result = await api.twoStepOff(twoStepCode, twoStepPassword);
    busy = false; twoStepCode = '';
    if (!result.ok) { twoStepError = result; update(); return; }
    u.twoStep = false; twoStepPassword = ''; twoStepStatus = say.settings.twoStepNowOff;
    update();
  }

  async function savePassword(event: Event): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true; error = null; passwordStatus = ''; update();
    const result = await api.changePassword(current, next);
    busy = false;
    if (!result.ok) { error = result; update(); return; }
    current = ''; next = ''; passwordStatus = say.settings.passwordChanged;
    await load();
  }

  async function endSession(id: string): Promise<void> {
    const result = await api.endSession(id);
    if (!result.ok) { error = result; update(); return; }
    await load();
  }

  async function deleteAccount(event: Event): Promise<void> {
    event.preventDefault();
    if (busy || user === null) return;
    busy = true; error = null; update();
    const result = await api.deleteAccount(confirmDelete.trim());
    busy = false;
    if (result.ok) { go('/sign-in'); return; }
    error = result;
    update();
  }

  async function signOut(): Promise<void> {
    const result = await api.signOut();
    if (result.ok || result.error === 'unauthorized') go('/sign-in'); else { error = result; update(); }
  }

  installer?.onChange(update);
  // The address leaving Settings (the tab to Chats) is no change of part: the part shown while the view fades out stays as it was, not the menu's first.
  nav?.onPop(() => { if (!nav.path().startsWith('/settings')) return; section = sectionOf(nav.path()); guard(); update(); });
  update();
  void api.me().then(async (result) => {
    if (!result.ok) {
      if (result.error === 'unauthorized') signIn(); else { error = result; update(); }
      return;
    }
    user = result.data;
    rememberAppCalls(user.appCalls === true);
    guard();
    nickname = result.data.displayName;
    about = result.data.about ?? '';
    receipts = result.data.readReceipts !== false;
    const state = await api.pushState();
    if (state.ok) push = state.data;
    if (user.isOwner) void loadCounts();
    void loadMyPacks();
    await load();
  });
}
