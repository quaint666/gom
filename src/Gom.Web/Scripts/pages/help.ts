import { html, nothing, render } from 'lit-html';
import * as icons from '../icons.js';
import { brand, gate } from '../ui.js';
import { returnTo } from '../returnto.js';
import { linuxAppPage } from '../pkgsite.js';
import { say } from '../say.js';

/** The device this page is open on: inside the Android app, on an iPhone or iPad, on a Linux computer, or another browser. */
export type HelpDevice = 'android' | 'iphone' | 'linux' | 'web';

/** Which part comes first: the app's own, an Apple device's, a Linux computer's (where the desktop app is got), else the browser's (iPadOS says it is a Mac, but has a touch screen). */
export function helpDevice(inApp: boolean, nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): HelpDevice {
  if (inApp) return 'android';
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
    return html`
      <section data-help-part=${d}><details class="fold" ?open=${d === device}>
        <summary>${icons.chevron()}<h2>${s.heading}${d === device ? html` <small class="hint" data-this-device>· ${say.help.thisDevice}</small>` : ''}</h2></summary>
        <ol>${s.items.map((item) => html`<li>${item}</li>`)}</ol>
        ${d === 'linux' && source !== '' ? html`<a class="btn secondary" href=${linuxAppPage(source)} target="_blank" rel="noopener" data-linux-download>${say.help.linux.download}</a>` : nothing}
      </details></section>`;
  };
  const back = returnTo();
  render(html`
    <article class="page policy" data-help>
      ${gate()}
      <a class="btn secondary small home-btn" href=${back.href} data-home-top>${icons.back()}${back.label(say.help.home)}</a>
      <a class="policy-home" href=${back.href}>${brand()}</a>
      <h1>${say.help.title}</h1>
      <p>${say.help.lead}</p>
      ${order.map(part)}
      <a class="btn secondary home-btn" href=${back.href} data-home>${icons.back()}${back.label(say.help.home)}</a>
    </article>`, root);
}
