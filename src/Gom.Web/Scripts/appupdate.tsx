import { useState } from 'preact/hooks';
import type { Api, Failure, User } from './api.js';
import type { AppPusher } from './app.js';
import { say } from './say.js';
import { linuxAppPage } from './pkgsite.js';
import { forgetTyped, typedOwners, unsentCount } from './typed.js';
import { useBusy } from './view/hooks.js';
import * as icons from './view/icons.js';
import { mountView } from './view/mount.js';
import { Brand, ErrorBox, Gate, LanguageChoice } from './view/ui.js';
import { UnsentAsk } from './view/unsent.js';

/**
 * The page inside an Android app older than the lowest release the server serves (PLT-39): the app shows Gom in a web view and
 * does not name its release on requests, so only its page can stop it. The release comes in the app's answer to the page's hello.
 */

/** How long Gom waits to hear the app's release before it opens anyway: an app that says nothing is let through (PLT-37). */
export const HELLO_WAIT_MS = 2000;

export interface UpdateScreenDeps {
  api: Api;
  /** The application id of the Android app that goes with this server (AppLinks:AndroidPackage), for its Google Play page; '' when not set. */
  appPackage: string;
  forgetKeys(userId: string): Promise<void>;
  go(path: string): void;
  /**
   * The Linux app's own pages (PLT-45) instead: the source address its package page is found from, and how everyone's keys are
   * forgotten, for the server will not say who is signed in to an app it no longer serves.
   */
  linux?: { source: string; forgetEveryKey(): Promise<void> };
}

/** Three numbers, as the server reads them (AppReleases.cs). */
const RELEASE = /^([0-9]{1,9})\.([0-9]{1,9})\.([0-9]{1,9})$/;

/** Whether `release` is a readable release older than `lowest`. */
function older(release: string, lowest: string): boolean {
  const [a, b] = [RELEASE.exec(release), RELEASE.exec(lowest)];
  if (a === null || b === null) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
  return false;
}

/** Opens Gom (`open`, once), or shows the update screen in its place; outside an app, opens at once. */
export function openUnlessTooOld(app: AppPusher | undefined, lowest: string, open: () => void, deps: UpdateScreenDeps): void {
  if (app === undefined) { open(); return; }
  let decided = false;
  const decide = (): void => { if (!decided) { decided = true; open(); } };
  app.onHello((release) => {
    if (!older(release, lowest)) { decide(); return; }
    decided = true;
    showUpdateScreen(deps);
  });
  setTimeout(decide, HELLO_WAIT_MS);
}

/** Everything else on the page goes; there is nothing to close or dismiss. */
export function showUpdateScreen(deps: UpdateScreenDeps): void {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  mountView(host, <UpdateScreen {...deps} />);
}

function UpdateScreen({ api, appPackage, forgetKeys, go, linux }: UpdateScreenDeps) {
  const [error, setError] = useState<Failure | null>(null);
  /** Who is signing out, while asked about the unsent messages that would be lost (ACC-27). */
  const [asked, setAsked] = useState<{ who: User | null; count: number } | null>(null);
  const { busy, start, stop } = useBusy();

  async function signOut(who: User | null): Promise<void> {
    if (!start()) return;
    const result = await api.signOut();
    stop();
    if (!result.ok && result.error !== 'unauthorized') { setError(result); return; }
    if (who !== null) { forgetTyped(who.gomId); await forgetKeys(who.id); }
    else if (linux !== undefined) { for (const gomId of typedOwners()) forgetTyped(gomId); await linux.forgetEveryKey(); }
    go('/sign-in');
  }

  async function askSignOut(): Promise<void> {
    setError(null);
    const me = await api.me();
    if (!me.ok && me.error !== 'unauthorized' && !(linux !== undefined && me.error === 'app_update_required')) { setError(me); return; }
    const who = me.ok ? me.data : null;
    const owners = who !== null ? [who.gomId] : linux !== undefined ? typedOwners() : [];
    const count = owners.reduce((sum, gomId) => sum + unsentCount(gomId), 0);
    if (count > 0) setAsked({ who, count }); else await signOut(who);
  }

  const get = linux !== undefined ? linuxAppPage(linux.source)
    : appPackage === '' ? '' : `https://play.google.com/store/apps/details?id=${encodeURIComponent(appPackage)}`;

  return (
    <div class="page door" data-app-update="">
      <Gate /><Brand />
      <div class="big-icon">{icons.download()}</div>
      <h1>{say.appUpdate.title}</h1>
      <p class="lead">{linux === undefined ? say.appUpdate.webViewNote : say.appUpdate.linuxNote}</p>
      <ErrorBox failure={error} />
      {get === '' ? null : <a class="btn" data-app-update-get="" href={get}>{say.appUpdate.update}</a>}
      {asked === null
        ? <button class="btn secondary" type="button" data-app-update-signout="" disabled={busy} onClick={() => void askSignOut()}>{say.common.signOut}</button>
        : <UnsentAsk count={asked.count} busy={busy} onYes={() => void signOut(asked.who)} onNo={() => setAsked(null)} />}
      <div class="door-foot"><LanguageChoice /></div>
    </div>
  );
}
