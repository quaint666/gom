import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { Brand, Gate } from '../view/ui.js';
import { returnTo } from '../returnto.js';
import { linuxAppPage } from '../pkgsite.js';
import { say } from '../say.js';

/** The device this page is open on: inside the Android app, on an iPhone or iPad, on a Linux computer, or another browser. */
export type HelpDevice = 'android' | 'iphone' | 'linux' | 'web';

/** Which part comes first: the app's own, an Apple device's, a Linux computer's (where the desktop app is got), else the browser's (iPadOS says it is a Mac, but has a touch screen). */
export function helpDevice(inApp: boolean, nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): HelpDevice {
  // The app's web view may have no bridge: its user agent still names it, as the server reads it (ACC-8).
  if (inApp || nav.userAgent.includes('GomAndroid')) return 'android';
  if (/iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)) return 'iphone';
  return /Linux/.test(nav.userAgent) && !/Android/.test(nav.userAgent) ? 'linux' : 'web';
}

/**
 * How to set Gom up so messages and calls arrive: notifications, the microphone, and on Android the battery. Public: no sign-in
 * needed, so the pages before signing in can link to it. The part for this device comes first and says so; the others follow.
 * `source`: where the code and the downloads are (`data-source`); the Linux part links to the install page (`pkgsite.ts`) when it is set.
 */
export function mountHelp(root: HTMLElement, device: HelpDevice, source = ''): void {
  const order: HelpDevice[] = [device, ...(['web', 'linux', 'android', 'iphone'] as const).filter((d) => d !== device)];
  const part = (d: HelpDevice) => {
    const s = say.help[d];
    return (
      <section data-help-part={d}><details class="fold" open={d === device}>
        <summary>{icons.chevron()}<h2>{s.heading}{d === device ? <> <small class="hint" data-this-device="">· {say.help.thisDevice}</small></> : ''}</h2></summary>
        <ol>{s.items.map((item) => <li>{item}</li>)}</ol>
        {d === 'linux' && source !== '' ? <a class="btn secondary" href={linuxAppPage(source)} target="_blank" rel="noopener" data-linux-download="">{say.help.linux.download}</a> : null}
      </details></section>
    );
  };
  const back = returnTo();
  mountView(root, (
    <article class="page policy" data-help="">
      <Gate />
      <a class="btn secondary small home-btn" href={back.href} data-home-top="">{icons.back()}{back.label(say.help.home)}</a>
      <a class="policy-home" href={back.href}><Brand /></a>
      <h1>{say.help.title}</h1>
      <p>{say.help.lead}</p>
      {order.map(part)}
      <a class="btn secondary home-btn" href={back.href} data-home="">{icons.back()}{back.label(say.help.home)}</a>
    </article>
  ));
}
