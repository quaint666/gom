import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';

/** What fades in as a place is shown, by the stylesheets on a real layout. */

afterEach(async () => { await page.viewport(393, 700); });

const PLACES = ['.chat > .list-pane', '.chat .welcome', '.contacts-menu [role="tabpanel"]', '.contacts-pane .page', '.settings-pane .part'];
/** Which of the places, shown on a screen this wide, fade in. */
async function fading(width: number): Promise<string[]> {
  await page.viewport(width, 700);
  document.body.innerHTML = '<div class="chat"><section class="list-pane"></section><div class="welcome"></div></div>'
    + '<div class="contacts"><div class="contacts-menu"><div role="tabpanel"></div></div><div class="contacts-pane"><div class="page"></div></div></div>'
    + '<div class="settings-pane"><section class="part"></section></div>';
  return PLACES.filter((at) => getComputedStyle(document.querySelector(at)!).animationName !== 'none');
}

describe('choosing Chats, Contacts or Settings', () => {
  it('UX-23: nothing fades in on a phone', async () => {
    expect(await fading(393)).toEqual([]);
  });

  it('UX-23: nothing fades in on a computer either', async () => {
    expect(await fading(1280)).toEqual([]);
  });
});
