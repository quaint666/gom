/** What a group's page does with what was said before: keys handed on, former members, search and mentions. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptionKey, sealKey } from '../Scripts/e2e/handover.js';
import { fromBase64, newIdentity, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import type { Shown } from '../Scripts/chat/model.js';
import { CHAT } from './e2e-harness.js';
import { pageDefaults, two, world } from './e2e-group-page-harness.js';
import { ALICE, BOB, CAROL } from './e2e-group-harness.js';

const CANNOT = 'không mở được';
beforeEach(pageDefaults);

type Page = Awaited<ReturnType<ReturnType<typeof world>['page']>>;
const bodies = async (page: Page) => (await page.thread()).map((m) => m.body);

/** Carol is in the group when its keys are made, before she has set up: listed without a key. */
async function beforeSetUp() {
  const w = world();
  const a = await w.page(ALICE);
  const b = await w.page(BOB);
  w.group.unset(CAROL);
  await a.say('chào Chi');
  await a.say('mai gặp');
  await b.open();
  return { ...w, a, b };
}

/** Then she sets up, An's page sees it, and she opens the chat. */
async function setsUpLater() {
  const w = await beforeSetUp();
  const c = await w.page(CAROL);
  await w.a.open();
  await c.open();
  return { ...w, c };
}

/** Carol has set up but waits: something is said before An lets her in, and something after. */
async function letInLater() {
  const w = await two();
  const c = await w.page(CAROL);
  await w.a.say('lúc Chi còn chờ');
  await w.a.open();
  w.a.tap(w.a.bar, '[data-let-in]');
  await c.open();
  await vi.waitFor(() => expect(w.group.chat!.people).toContain(CAROL), { timeout: 4000 });
  await w.a.say('mời Chi');
  return { ...w, c };
}
describe('earlier keys in a group', () => {
  it('E2E-11: someone who sets up later is handed the keys since they were listed, and the giver is told', async () => {
    const { a, c } = await setsUpLater();
    expect(await bodies(c)).toEqual(['chào Chi', 'mai gặp']);
    expect(a.given).toEqual(['Chi']);
  });

  it('E2E-86: nothing from before a person was listed is handed to them, though they had joined', async () => {
    const { group, a, c } = await letInLater();
    await a.open();
    const first = group.steps.find((s) => s.people.includes(CAROL))!.number;
    const numbers = group.accounts.handed.filter((h) => h.to === CAROL).map((h) => h.number);
    expect(numbers.filter((n) => n < first)).toEqual([]);
    expect(await bodies(c)).toEqual([CANNOT, CANNOT, 'mời Chi']);
  });

  it('E2E-83: letting someone in while this device is already catching up lists them all the same', async () => {
    const { group, a, page } = await two();
    await page(CAROL);
    const going = a.session.sync(CHAT);
    await a.session.sync(CHAT, [CAROL]);
    await going;
    expect(group.chat!.people).toContain(CAROL);
  });

  it('E2E-83: someone waiting to be let in is handed no key, whatever the server says they lack', async () => {
    const { group, a, page } = await two();
    await page(CAROL);
    group.lacksAll = true;
    await a.say('chỉ hai mình');
    await a.open();
    expect(group.accounts.handed.filter((h) => h.to === CAROL)).toEqual([]);
  });

  it('E2E-56: nothing is handed to an account key that replaced one', async () => {
    const { group, a, page } = await beforeSetUp();
    await page(CAROL);
    // She starts over, and publishes a key to hand to that is certified under the new one.
    const again = group.accounts.person(CAROL);
    const published = await encryptionKey(again.accountSecret, CAROL);
    Object.assign(group.accounts.people.get(CAROL)!, { encryptionKey: published.publicKey, encryptionCertificate: published.certificate });
    await a.open();
    expect(group.accounts.handed.filter((h) => h.to === CAROL)).toEqual([]);
  });

  it('E2E-86: a wrong key handed by one member is not kept and does not stop another’s', async () => {
    const { group, stored, b, c } = await setsUpLater();
    // The number the first message was sealed under.
    const real = group.accounts.handed.find((h) => h.to === CAROL && h.number === stored[0]!.sealed!.keyNumber)!;
    const carol = group.accounts.people.get(CAROL)!;
    const wrong = await sealKey(fromBase64(carol.encryptionKey!) as Bytes, { chat: CHAT, to: CAROL, number: real.number },
      newIdentity().backupKey, b.identity.deviceSecret);
    group.accounts.handed.unshift({ to: CAROL, from: BOB, device: b.identity.deviceId, number: real.number, sealed: toBase64(wrong.sealed), signature: toBase64(wrong.signature) });
    expect((await bodies(c))[0]).toBe('chào Chi');
  });
});

describe('a person who has left a group', () => {
  /** Bình said something and has gone. */
  async function gone() {
    const w = await two();
    await w.b.say('Bình chào');
    await w.a.thread();
    w.group.leave(BOB);
    return w;
  }

  it('E2E-36: what they said is still read, and nothing is listed or sealed for them after', async () => {
    const { group, a } = await gone();
    const [, said] = await a.thread();
    expect([said!.body, (said as Shown).unchecked]).toEqual(['Bình chào', undefined]);
    await a.say('còn lại mình');
    await a.open();
    expect(group.chat!.people).toEqual([ALICE]);
    expect(group.accounts.handed.filter((h) => h.to === BOB && h.number === group.chat!.number)).toEqual([]);
  });

  it('E2E-63: a device that never saw their key shows what they said as not checked', async () => {
    const { group, page } = await gone();
    group.accounts.pins.delete(ALICE);
    const other = await page(ALICE);
    await other.open();
    const [, said] = await other.thread();
    expect([said!.body, (said as Shown).unchecked]).toEqual(['Bình chào', true]);
  });

  it('E2E-61: searching the group finds it on the device, without asking the server', async () => {
    const { a } = await gone();
    const found = await a.api.search(CHAT, 'binh chao');
    expect(found.ok && found.data.results.map((m) => m.body)).toEqual(['Bình chào']);
    expect(a.plain.search).not.toHaveBeenCalled();
  });
});

describe('mentions in a group with keys', () => {
  it('MSG-23: who is named goes beside the sealed words, on a new message and on a change to it', async () => {
    const { stored, a } = await two();
    await a.api.send(CHAT, 'm1', '@Bình và @all nhé', undefined, undefined, [BOB]);
    expect([stored[1]!.mentions, stored[1]!.mentionsAll]).toEqual([[BOB], true]);
    await a.thread();
    await a.api.edit(CHAT, stored[1]!.id, '@Bình thôi nhé', [BOB]);
    expect(a.plain.edit).toHaveBeenLastCalledWith(CHAT, stored[1]!.id, expect.objectContaining({ revision: 1 }), [BOB], false);
  });

  it('MSG-25: passed-on words name nobody', async () => {
    const { stored, a } = await two();
    await a.api.send(CHAT, 'm1', '@all xem này', undefined, undefined, undefined, true);
    expect([stored[1]!.mentions, stored[1]!.mentionsAll]).toEqual([undefined, undefined]);
  });

  it('MSG-23: a message with files says who it names too', async () => {
    const { stored, a } = await two();
    await a.api.sendFiles(CHAT, 'm1', '@Bình xem', [], undefined, [BOB]);
    expect(stored[1]!.mentions).toEqual([BOB]);
  });

  it('MSG-23: a mention is lit only if the opened words hold it', async () => {
    const { stored, a, b } = await two();
    await a.api.send(CHAT, 'm1', 'chào @Bình, chào @all', undefined, undefined, [BOB]);
    await a.say('chẳng gọi ai');
    // What travels beside the words is the server's to change.
    Object.assign(stored[2]!, { mentions: [BOB], mentionsAll: true });
    const [, named, not] = await b.thread();
    expect([named!.mentions, named!.mentionsAll]).toEqual([[BOB], true]);
    expect([not!.mentions, not!.mentionsAll]).toEqual([[], undefined]);
  });

  it('MSG-23: a message that does not open lights no mention', async () => {
    const { stored, b } = await two();
    Object.assign(stored[0]!, { mentions: [BOB], mentionsAll: true, clientId: 'altered' });
    const [first] = await b.thread();
    expect([first!.body, first!.mentions, first!.mentionsAll]).toEqual([CANNOT, [], undefined]);
  });
});
