import { describe, expect, it, vi } from 'vitest';
import { CHAT, ID, servers, setup } from './call-setup.js';
import { flush, ok } from './helpers.js';

type T = ReturnType<typeof setup>;
type Over = NonNullable<Parameters<typeof setup>[0]>;
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
const button = (t: T, which: string) => t.host.querySelector<HTMLButtonElement>(`[data-call="${which}"]`);
const press = async (t: T, which: string) => { button(t, which)!.click(); await settle(); };
const theirScreen = async (t: T, on: boolean) => { t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on }); await settle(); };

/** A phone in a call with them, who is sharing their screen. */
async function watching(over: Over = {}) {
  const t = setup({ phone: true, ...over, api: { callServers: vi.fn(async () => ok({ ...servers, video: true, screen: true })), ...over.api } });
  const started = t.calls.start(CHAT, { name: 'Mẹ' });
  await settle();
  t.peers[0]!.gatherNow();
  await started;
  t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
  await settle();
  t.peers[0]!.state('connected');
  await settle();
  await theirScreen(t, true);
  return t;
}

describe('turning the phone for a shared screen', () => {
  it('turns sideways by the button, and offers the way back', async () => {
    const t = await watching();
    expect(button(t, 'turn')!.textContent).toContain('Xoay ngang');
    await press(t, 'turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('landscape');
    t.side(true);
    expect(button(t, 'turn')!.textContent).toContain('Xoay dọc');
    await press(t, 'turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('portrait');
  });

  it('says the word of the real orientation after full screen was left by Back', async () => {
    const t = await watching();
    await press(t, 'turn');
    t.side(true);
    t.side(false);
    expect(button(t, 'turn')!.textContent).toContain('Xoay ngang');
  });

  it('lets the turn go when their screen goes', async () => {
    const t = await watching();
    await press(t, 'turn');
    t.side(true);
    expect(t.turn.unlock).not.toHaveBeenCalled();
    await theirScreen(t, false);
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
    expect(button(t, 'turn')).toBeNull();
    expect(t.host.querySelector('[data-call="hang"]')).not.toBeNull();   // the usual call screen
  });

  it('lets the turn go on minimise', async () => {
    const t = await watching();
    await press(t, 'turn');
    await press(t, 'minimise');
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
  });

  it('lets the turn go when the call ends', async () => {
    const t = await watching();
    await press(t, 'turn');
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'completed' });
    await settle();
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
  });

  it('leaves a phone it did not turn alone', async () => {
    const t = await watching();
    await theirScreen(t, false);
    await press(t, 'hang');
    expect(t.turn.unlock).not.toHaveBeenCalled();
  });

  it('has no turn button where the browser cannot lock, on a computer, or with no shared screen', async () => {
    const cannot = await watching({ turn: false });
    expect(button(cannot, 'turn')).toBeNull();

    const desk = await watching({ phone: false });
    expect(button(desk, 'turn')).toBeNull();

    const none = await watching();
    expect(button(none, 'turn')).not.toBeNull();
    await theirScreen(none, false);
    expect(button(none, 'turn')).toBeNull();
  });
});
