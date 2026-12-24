import type { VNode } from 'preact';
import type { User } from '../api.js';
import { LANGUAGES, language, say } from '../say.js';
import { FROM_SETTINGS } from '../returnto.js';
import { olderThan } from '../versions.js';
import { UnsentAsk } from '../view/unsent.js';
import * as icons from '../view/icons.js';
import { Avatar, CoverStrip } from '../view/ui.js';
import { latestRelease } from '../pages/whatsnew.js';
import { SCHEMES } from './appearance.js';
import { useSettings } from './context.js';
import { OWNER_ONLY, titleOf, type Section } from './sections.js';

/** The version this page runs, and "Tải lại Gom": a reload that fetches every kept file again. */
/**
 * `version`: the release the server says it is ("1.0.0", `data-version`), shown as v1.0.0; null when it says none. `appVersion`: inside
 * the Android app, the app's own (it may be a release or two behind: most of Gom is the pages). `source`: where the code and bug
 * reports are (`data-source`, Site:SourceUrl); empty hides the row. `releases`: where the desktop app is got (only that app is updated by
 * hand); with it, an app older than the server's release is told so.
 */
export interface AppReload { version: string | null; appVersion?: () => string | null; source?: string; releases?: string; reload(): void }

/** Whether the app is an older release than the server's: only where the app is got by hand (`releases`), and only on plain versions. */
const newerApp = (app: AppReload): boolean => !!app.releases && !!app.version && !!app.appVersion?.() && olderThan(app.appVersion()!, app.version);

const ICONS: Record<Section, () => VNode> = {
  profile: icons.users, notifications: icons.bell, appearance: icons.palette, mystickers: icons.smile, privacy: icons.lock, account: icons.shield, encryption: icons.key,
  invites: icons.copy, requests: icons.users, members: icons.users, stickers: icons.smile, contact: icons.info, reports: icons.alert, storage: icons.disk,
};

/** What kind of thing a row is, for the colour of its icon (the same in every mode). */
const KIND: Record<Section, 'notice' | 'look' | 'privacy' | 'people' | 'app'> = {
  profile: 'people', notifications: 'notice', appearance: 'look', mystickers: 'look', privacy: 'privacy', account: 'privacy', encryption: 'privacy',
  invites: 'people', requests: 'people', members: 'people', stickers: 'look', contact: 'app', reports: 'people', storage: 'app',
};

/** What a row in the menu says under its title: how that part is set now. */
function useSummary(): (s: Section) => string {
  const { store, pusher, desktop } = useSettings();
  return (s) => {
    switch (s) {
      case 'encryption': return say.keys.summary;
      case 'notifications': {
        if (desktop !== undefined) { const d = desktop.settings(); return d.notifications ? say.settings.pushSummary[d.level] : say.settings.pushSummaryOff; }
        const support = pusher?.support() ?? 'unsupported';
        const push = store.push.value;
        if (push === null || support === 'unsupported') return say.settings.pushSummaryNone;
        return push.subscribed ? say.settings.pushSummary[push.level] : say.settings.pushSummaryOff;
      }
      case 'appearance': return [SCHEMES.find(([v]) => v === store.scheme.value)?.[1] ?? '', say.settings.palettes[store.palette.value], LANGUAGES.find(([v]) => v === language)?.[1] ?? ''].join(' · ');
      case 'mystickers': return store.myPacks.value === null ? '' : say.settings.stickersSummary(store.myPacks.value);
      case 'privacy': return say.settings.receiptsSummary(store.receipts.value);
      case 'account': return say.settings.accountSummary(store.sessions.value.length);
      case 'invites': { const c = store.counts.value; return c === null ? '' : say.settings.invitesSummary(c.activeInvites); }
      case 'requests': { const c = store.counts.value; return c === null ? '' : say.settings.requestsSummary(c.waiting, c.signUpOpen); }
      case 'members': { const c = store.counts.value; return c === null ? '' : say.settings.membersSummary(c.members); }
      case 'stickers': { const c = store.counts.value; return c === null ? '' : say.settings.stickersSummary(c.packs); }
      case 'contact': { const c = store.counts.value; return c === null ? '' : say.settings.contactSummary(c.contacts); }
      case 'reports': { const c = store.counts.value; return c === null ? '' : say.settings.reportsSummary(c.reports); }
      case 'storage': return say.settings.storageSummary;
      default: return '';
    }
  };
}

export interface MenuProps {
  u: User;
  open: (e: MouseEvent, s: Section) => void;
  openPart: Section;
  app: AppReload | undefined;
  installStatus: string;
  installApp: () => void;
  signOut: () => void;
  /** More than 0 while the person is asked about messages that signing out would lose. */
  losing: number;
  signOutAnyway: () => void;
  stay: () => void;
}

export function Menu({ u, open, openPart, app, installStatus, installApp, signOut, losing, signOutAnyway, stay }: MenuProps) {
  const { installer, encryption } = useSettings();
  const summary = useSummary();

  /** One row of the menu: a link to its part, the open one marked (a wide screen shows it beside the menu). */
  const navRow = (s: Section) => (
    <li><a href={`/settings/${s}`} data-section-link={s} aria-current={openPart === s ? 'page' : undefined} onClick={(e) => open(e, s)}>
      <span class="lead-i" data-kind={KIND[s]}>{ICONS[s]()}</span>
      <span class="t"><b>{titleOf(s)}</b><small>{summary(s)}</small></span>
      <span class="chev">{icons.chevron()}</span>
    </a></li>
  );

  return (
    <>
      <a class="profile" href="/settings/profile" data-profile="" data-section-link="profile" aria-current={openPart === 'profile' ? 'page' : undefined}
        onClick={(e) => open(e, 'profile')}>
        <span class="profile-cover" data-profile-cover=""><CoverStrip cover={u.cover} /></span><Avatar name={u.displayName} big picture={u.avatar} />
        <span class="t"><b>{u.displayName}</b><small>@{u.gomId}</small></span><span class="chev">{icons.chevron()}</span></a>
      <ul class="nav">{(['notifications', 'appearance', 'mystickers', 'privacy', 'account', 'encryption'] as const).filter((s) => s !== 'encryption' || encryption !== undefined).map(navRow)}</ul>
      {u.isOwner ? <><h2 class="section">{say.settings.ownerHeading}</h2><ul class="nav">{OWNER_ONLY.map(navRow)}</ul></> : null}
      {installer?.available() ? (
        <ul class="nav"><li><button type="button" data-install-button="" onClick={installApp}>
          <span class="lead-i" data-kind="app">{icons.phone()}</span><span class="t"><b>{say.settings.installRow}</b><small>{say.settings.installSummary}</small></span>
          <span class="chev">{icons.chevron()}</span></button></li></ul>) : null}
      {installStatus === '' ? null : <p class="hint" role="status" data-install-status="">{installStatus}</p>}
      {app === undefined ? null : (
        <ul class="nav"><li><button type="button" data-reload-app="" onClick={() => app.reload()}>
          <span class="lead-i" data-kind="app">{icons.reload()}</span><span class="t"><b>{say.settings.reloadRow}</b><small data-versions="">{say.settings.reloadSummary(app.version)}{app.appVersion?.() ? ` · ${say.settings.appVersion(app.appVersion()!)}` : ''}</small></span>
        </button></li>
          {newerApp(app) ? <li><a href={app.releases!} target="_blank" rel="noopener" data-app-update=""><span class="lead-i" data-kind="app">{icons.download()}</span>
            <span class="t"><b>{say.settings.appUpdateRow}</b><small>{say.settings.appUpdateSummary(app.version!)}</small></span><span class="chev">{icons.chevron()}</span></a></li> : null}
          <li><a href="/whats-new" data-whats-new-link=""><span class="lead-i" data-kind="app">{icons.sparkle()}</span>
            <span class="t"><b>{say.whatsNew.title}</b><small>{say.whatsNew.latest(latestRelease())}</small></span><span class="chev">{icons.chevron()}</span></a></li></ul>)}
      <ul class="nav"><li><a href={`/help?${FROM_SETTINGS}`} data-help-link=""><span class="lead-i" data-kind="app">{icons.info()}</span><span class="t"><b>{say.help.link}</b></span>
        <span class="chev">{icons.chevron()}</span></a></li>
        <li><a href={`/privacy?${FROM_SETTINGS}`} data-policy-link=""><span class="lead-i" data-kind="privacy">{icons.shield()}</span><span class="t"><b>{say.settings.policyRow}</b></span>
          <span class="chev">{icons.chevron()}</span></a></li>
        <li><a href={`/terms?${FROM_SETTINGS}`} data-terms-page=""><span class="lead-i" data-kind="app">{icons.file()}</span><span class="t"><b>{say.terms.link}</b></span>
          <span class="chev">{icons.chevron()}</span></a></li>
        {app?.source ? <li><a href={app.source} target="_blank" rel="noopener" data-source-link=""><span class="lead-i" data-kind="app">{icons.file()}</span>
          <span class="t"><b>{say.settings.sourceRow}</b><small>{say.settings.sourceSummary}</small></span><span class="chev">{icons.chevron()}</span></a></li> : null}</ul>
      {losing > 0 ? <UnsentAsk count={losing} onYes={signOutAnyway} onNo={stay} />
        : <button class="btn secondary signout" type="button" data-signout="" onClick={signOut}>{icons.signOut()}{say.common.signOut}</button>}
    </>
  );
}
