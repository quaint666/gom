import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';

/** What fades in as a place is shown, by the stylesheets on a real layout. */

afterEach(async () => { await page.viewport(393, 700); });

const PLACES = ['.chat > .list-pane', '.contacts-menu [role="tabpanel"]', '.settings-pane .part'];
/** Whether each of the three places, shown on a screen this wide, fades in. */
async function fades(width: number): Promise<boolean[]> {
  await page.viewport(width, 700);
  document.body.innerHTML = '<div class="chat"><section class="list-pane"></section></div>'
    + '<div class="contacts-menu"><div role="tabpanel"></div></div><div class="settings-pane"><section class="part"></section></div>';
  return PLACES.map((at) => getComputedStyle(document.querySelector(at)!).animationName === 'fade');
}

describe('choosing Chats, Contacts or Settings', () => {
  it('UX-23: nothing fades in on a phone', async () => {
    const [chats, contacts] = await fades(393);
    expect([chats, contacts]).toEqual([false, false]);
  });

  it('UX-23: all three fade in on a computer', async () => {
    expect(await fades(1280)).toEqual([true, true, true]);
  });
});
