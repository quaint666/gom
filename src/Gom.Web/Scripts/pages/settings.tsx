import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Api, Failure, User } from '../api.js';
import type { Desktop } from '../desktop.js';
import { rememberAppCalls } from '../calls/here.js';
import { forgetKeys, type Encryption } from '../keys-gate.js';
import { EncryptionPart } from '../settings/encryption.js';
import type { Installer } from '../install.js';
import type { Pusher } from '../push.js';
import { say } from '../say.js';
import { forgetTyped, unsentCount } from '../typed.js';
import { AccountPart } from '../settings/account.js';
import { AppearancePart } from '../settings/appearance.js';
import { SettingsCtx, type SettingsContext } from '../settings/context.js';
import { Embed } from '../settings/embed.js';
import { Menu, type AppReload } from '../settings/menu.js';
import { NotificationsPart } from '../settings/notifications.js';
import { PrivacyPart } from '../settings/privacy.js';
import { ProfilePart } from '../settings/profile.js';
import { OWNER_ONLY, isOwnerPart, sectionOf, titleOf, type Section } from '../settings/sections.js';
import { createStore, loadLists } from '../settings/store.js';
import { OfflineNote } from '../view/offline.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { SHOWN } from '../shell.js';
import { AppBar, ErrorBox, TabBar } from '../view/ui.js';
import { mountMyStickers } from './mystickers.js';
import { mountOwner, ownerCounts } from './owner.js';
import { mountStorage } from './storage.js';

export { SECTIONS, sectionOf, type Section } from '../settings/sections.js';
export type { AppReload } from '../settings/menu.js';

/** The address bar, so a part has an address of its own and the back button leaves it. */
export interface SettingsNav { path(): string; push(path: string): void; replace(path: string): void; onPop(callback: () => void): void }

/**
 * `browserCalls`: this is a browser that can take calls (not the app, which rings natively), so Settings offers the switch for it.
 */
export function mountSettings(root: HTMLElement, api: Api, go: (path: string) => void, installer?: Installer, pusher?: Pusher, nav?: SettingsNav, app?: AppReload, browserCalls = false, desktop?: Desktop, encryption?: Encryption, reports?: ShowReports): void {
  mountView(root, <Settings root={root} api={api} go={go} installer={installer} pusher={pusher} nav={nav} app={app} browserCalls={browserCalls} desktop={desktop} encryption={encryption} reports={reports} />);
}

interface SettingsProps { root: HTMLElement; api: Api; go: (path: string) => void; installer?: Installer | undefined; pusher?: Pusher | undefined; nav?: SettingsNav | undefined; app?: AppReload | undefined; browserCalls: boolean; desktop?: Desktop | undefined; encryption?: Encryption | undefined; reports?: ShowReports | undefined }

/** Draws the owner's reports into an element (legal.js, fetched then). */
export type ShowReports = (el: HTMLElement, changed: () => void) => void;

/** The parts, each in the DOM and shown only when it is the one open (the owner's two are mounted when opened). */
const Part = ({ s, open, children }: { s: Section; open: Section; children?: preact.ComponentChildren }) =>
  <section class="part" data-part={s} aria-label={titleOf(s)} hidden={open !== s}>{children}</section>;

function Settings({ root, api, go, installer, pusher, nav, app, browserCalls, desktop, encryption, reports }: SettingsProps) {
  const [store] = useState(() => createStore(nav?.path() ?? '/settings'));
  const action = useBusy();
  const [, redraw] = useState(0);
  const [installStatus, setInstallStatus] = useState('');
  /** Whether the open part was opened from the menu in this page, so the menu is the entry before it in the history. */
  const fromMenu = useRef(false);
  const focusPane = useRef(false);
  const shownError = useRef<Failure | null>(null);

  const section = store.section.value;
  const user = store.user.value;
  const error = store.error.value;
  const openPart: Section = section ?? 'profile';

  /** Signed out meanwhile: to sign in, then back to this same part. */
  const signIn = () => { const s = store.section.value; go(`/sign-in?next=${encodeURIComponent(s === null ? '/settings' : `/settings/${s}`)}`); };
  const ctx: SettingsContext = { api, go, store, busy: action.busy, start: action.start, stop: action.stop, signIn, pusher, desktop, installer, browserCalls, encryption };

  /** A member at an owner's part (an old link, say) gets the menu: the part would only show refusals. */
  const guard = (): void => {
    const s = store.section.value; const u = store.user.value;
    if ((s === 'encryption' && encryption === undefined) || (s !== null && OWNER_ONLY.includes(s) && u !== null && !u.isOwner)) { nav?.replace('/settings'); store.section.value = null; }
  };

  async function loadMyPacks(): Promise<void> {
    const r = await api.stickerPacks();
    store.myPacks.value = r.ok ? r.data.filter((p) => p.mine).length : null;
  }
  async function loadCounts(): Promise<void> { store.counts.value = await ownerCounts(api); }

  /** The bar's back arrow: the same as the phone's back button, with no page load: one step back in the history when the menu is the entry before, else to the menu in place. */
  function backToMenu(e: MouseEvent): void {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || nav === undefined) return;
    e.preventDefault();
    if (fromMenu.current) { fromMenu.current = false; history.back(); return; }
    nav.replace('/settings');
    store.section.value = null;
  }

  /** Opens a part in place (no new page), with its own address; a click with a modifier key opens the link as a browser does. */
  function open(e: MouseEvent, s: Section): void {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (store.section.value === s) return;
    if (store.section.value === null) fromMenu.current = true;
    nav?.push(`/settings/${s}`);   // the address first, then the drawing, as before
    store.section.value = s;
    focusPane.current = true;
  }

  async function installApp(): Promise<void> {
    const result = await installer?.install();
    setInstallStatus(result === 'accepted' ? say.settings.installed : '');
  }

  /** How many unsent messages signing out would lose, while the person is asked. */
  const [losing, setLosing] = useState(0);

  function askSignOut(): void {
    const count = store.user.value === null ? 0 : unsentCount(store.user.value.gomId);
    if (count > 0) setLosing(count); else void signOut();
  }

  async function signOut(): Promise<void> {
    const result = await api.signOut();
    if (!result.ok && result.error !== 'unauthorized') { store.error.value = result; return; }
    const me = store.user.value;
    if (me !== null) { forgetTyped(me.gomId); if (encryption !== undefined) await forgetKeys(encryption, me.id); }
    go('/sign-in');
  }

  useOnce(() => {
    installer?.onChange(() => redraw((n) => n + 1));
    desktop?.onSettings(() => redraw((n) => n + 1));   // the app changed a choice (its tray menu), or answered one
    // The address leaving Settings (the tab to Chats) is no change of part: the part shown while the view fades out stays as it was, not the menu's first.
    nav?.onPop(() => { if (!nav.path().startsWith('/settings')) return; store.section.value = sectionOf(nav.path()); guard(); });
    void load();
  });

  /** Who you are and the lists, as the server has them now: at the start, and each time Settings is shown again. */
  async function load(): Promise<void> {
    const result = await api.me();
    if (!result.ok) {
      if (result.error === 'unauthorized') signIn(); else store.error.value = result;
      return;
    }
    const me: User = result.data;
    store.user.value = me;
    rememberAppCalls(me.appCalls === true);
    guard();
    store.receipts.value = me.readReceipts !== false;
    // Side by side: none of the rest waits for this answer.
    void api.pushState().then((state) => { if (state.ok) store.push.value = state.data; });
    void loadMyPacks();
    await loadLists(api, store);
  }

  useLayoutEffect(() => {
    const again = () => {
      store.error.value = null;
      void load();
      if (store.user.value?.isOwner === true && store.user.value.twoStep === true) void loadCounts();
    };
    root.addEventListener(SHOWN, again);
    return () => root.removeEventListener(SHOWN, again);
  }, []);

  /** The owner's parts wait for two-step sign-in, as the server does; the counts come once it is on. */
  const ownerReady = user?.isOwner === true && user.twoStep === true;
  useEffect(() => { if (ownerReady) void loadCounts(); }, [ownerReady]);

  // After a drawing: the pane's heading takes the focus when a part was just opened, and a new refusal is brought into view, as the form
  // that was refused may be far below it.
  useLayoutEffect(() => {
    if (focusPane.current) { focusPane.current = false; root.querySelector<HTMLElement>('.settings-pane h1')?.focus?.(); }
    if (error === shownError.current) return;
    shownError.current = error;
    if (error !== null) root.querySelector('.settings > * > .page > [role="alert"]')?.scrollIntoView?.({ block: 'center' });
  });

  return (
    <SettingsCtx.Provider value={ctx}>
      <div class="settings" data-open={section ?? ''}>
        <OfflineNote />
        <div class="settings-menu">
          <AppBar title={say.settings.title} />
          <div class="page">
            {section === null ? <ErrorBox failure={error} /> : null}
            {user === null ? null : <Menu u={user} open={open} openPart={openPart} app={app} installStatus={installStatus} installApp={() => void installApp()} signOut={askSignOut} losing={losing} signOutAnyway={() => void signOut()} stay={() => setLosing(0)} />}
          </div>
          <TabBar active="settings" />
        </div>
        <div class="settings-pane">
          <AppBar title={titleOf(openPart)} back="/settings" onBack={backToMenu} />
          <div class="page">
            {section === null ? null : <ErrorBox failure={error} />}
            {user === null ? null : (
              <>
                <Part s="profile" open={openPart}><ProfilePart u={user} /></Part>
                <Part s="notifications" open={openPart}><NotificationsPart /></Part>
                <Part s="appearance" open={openPart}><AppearancePart /></Part>
                <Part s="privacy" open={openPart}><PrivacyPart /></Part>
                <Part s="mystickers" open={openPart}>{openPart === 'mystickers'
                  ? <Embed mount={(el) => mountMyStickers(el, api, { pack: new URLSearchParams(location.search).get('pack'), changed: () => void loadMyPacks() })} /> : null}</Part>
                <Part s="account" open={openPart}><AccountPart u={user} /></Part>
                {encryption === undefined ? null : <Part s="encryption" open={openPart}>{openPart === 'encryption' ? <EncryptionPart u={user} /> : null}</Part>}
                {user.isOwner ? OWNER_ONLY.map((s) => (
                  <Part key={s} s={s} open={openPart}>{openPart !== s ? null : !ownerReady
                    ? <div class="card" data-owner-needs-two-step="">
                      <p class="hint">{say.settings.ownerNeedsTwoStep}</p>
                      <a class="btn" href="/settings/account" onClick={(e) => open(e, 'account')}>{say.settings.ownerNeedsTwoStepGo}</a>
                    </div>
                    : <Embed mount={(el) => { if (isOwnerPart(s)) mountOwner(el, api, go, location.origin, s, () => void loadCounts()); else if (s === 'reports') reports?.(el, () => void loadCounts()); else mountStorage(el, api, go); }} />}</Part>
                )) : null}
              </>)}
          </div>
        </div>
      </div>
    </SettingsCtx.Provider>
  );
}
