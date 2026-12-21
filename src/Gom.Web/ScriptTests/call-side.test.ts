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
  it('CAL-24: turns sideways by the button, and offers the way back', async () => {
    const t = await watching();
    expect(button(t, 'turn')!.textContent).toContain('Xoay ngang');
    await press(t, 'turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('landscape');
    t.side(true);
    expect(button(t, 'turn')!.textContent).toContain('Xoay dọc');
    await press(t, 'turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('portrait');
  });

  it('CAL-24: says the word of the real orientation after full screen was left by Back', async () => {
    const t = await watching();
    await press(t, 'turn');
    t.side(true);
    t.side(false);
    expect(button(t, 'turn')!.textContent).toContain('Xoay ngang');
  });

  it('CAL-24: lets the turn go when their screen goes', async () => {
    const t = await watching();
    await press(t, 'turn');
    t.side(true);
    expect(t.turn.unlock).not.toHaveBeenCalled();
    await theirScreen(t, false);
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
    expect(button(t, 'turn')).toBeNull();
    expect(t.host.querySelector('[data-call="hang"]')).not.toBeNull();   // the usual call screen
  });

  it('CAL-24: lets the turn go on minimise', async () => {
    const t = await watching();
    await press(t, 'turn');
    await press(t, 'minimise');
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
  });

  it('CAL-24: lets the turn go when the call ends', async () => {
    const t = await watching();
    await press(t, 'turn');
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'completed' });
    await settle();
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
  });

  it('CAL-24: leaves a phone it did not turn alone', async () => {
    const t = await watching();
    await theirScreen(t, false);
    await press(t, 'hang');
    expect(t.turn.unlock).not.toHaveBeenCalled();
  });

  it('CAL-24: has no turn button where the browser cannot lock, on a computer, or with no shared screen', async () => {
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

const keys = (t: T) => [...t.host.querySelectorAll('[data-call-side] [data-call]')].map((b) => b.getAttribute('data-call'));
const panel = (t: T) => t.host.querySelector('[data-call-side]');

describe('the panel beside their screen, sideways', () => {
  it('CAL-24: has their screen with a panel beside it', async () => {
    const t = await watching({ sideways: true });
    expect(t.host.querySelector('.call-box.side .call-stage video')).not.toBeNull();
    expect(t.host.querySelector('.call-box.side')!.classList.contains('with-picture')).toBe(false);
    expect(keys(t)).toEqual(['minimise', 'camera', 'mute', 'turn', 'hang']);
    expect(panel(t)!.textContent).toContain('Mẹ');
    expect(panel(t)!.querySelector('[data-call-state]')!.textContent).toContain('0:00');
    expect(button(t, 'turn')!.textContent).toContain('Xoay dọc');
    expect(button(t, 'hang')!.textContent).toContain('Kết thúc');
    expect(t.host.textContent).not.toContain('Giữ Gom trên màn hình');
  });

  // no requirement: how the page redraws
  it('keeps the same players through the redraw of each second', async () => {
    const t = await watching({ sideways: true });
    const screen = t.host.querySelector('.call-stage video');
    await t.pass(1000);
    expect(panel(t)!.querySelector('[data-call-state]')!.textContent).toContain('0:01');
    expect(t.host.querySelector('.call-stage video')).toBe(screen);
  });

  it('CAL-24: mutes, turns upright and hangs up from the panel', async () => {
    const t = await watching({ sideways: true });
    await press(t, 'mute');
    expect(t.track.enabled).toBe(false);
    expect(button(t, 'mute')!.getAttribute('aria-pressed')).toBe('true');
    await press(t, 'turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('portrait');
    await press(t, 'hang');
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
    expect(panel(t)).toBeNull();
  });

  it('CAL-24: minimises from the panel, and comes back to it', async () => {
    const t = await watching({ sideways: true });
    await press(t, 'minimise');
    expect(panel(t)).toBeNull();
    await press(t, 'open');
    expect(panel(t)).not.toBeNull();
    expect(document.activeElement).toBe(button(t, 'hang'));
  });

  it('CAL-24: shows their camera, and their avatar while it is off', async () => {
    const t = await watching({ sideways: true });
    expect(panel(t)!.querySelector('.side-face video')).toBeNull();
    expect(panel(t)!.querySelector('.side-face .av')).not.toBeNull();
    t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on: true });
    await settle();
    expect(panel(t)!.querySelector('.side-face video')).not.toBeNull();
    expect(panel(t)!.querySelector('.side-face .av')).toBeNull();
  });

  it('CAL-24: has the front/back switch and your picture only while your camera is on and there are two', async () => {
    const t = await watching({ sideways: true });
    expect(button(t, 'flip')).toBeNull();
    expect(panel(t)!.querySelector('.side-me video')).toBeNull();
    await press(t, 'camera');
    expect(keys(t)).toEqual(['minimise', 'flip', 'camera', 'mute', 'turn', 'hang']);
    expect(panel(t)!.querySelector('.side-me video')).not.toBeNull();
    expect(button(t, 'camera')!.getAttribute('aria-pressed')).toBe('true');
    await press(t, 'flip');
    expect(t.cameras.map((c) => c.facing)).toEqual(['user', 'environment']);

    const one = await watching({ sideways: true, cameraCount: 1 });
    await press(one, 'camera');
    expect(panel(one)!.querySelector('.side-me video')).not.toBeNull();
    expect(button(one, 'flip')).toBeNull();
  });

  it('CAL-24: has no panel on a computer, upright, or with no shared screen', async () => {
    expect(panel(await watching({ phone: false }))).toBeNull();
    expect(panel(await watching())).toBeNull();
    const t = await watching({ sideways: true });
    await theirScreen(t, false);
    expect(panel(t)).toBeNull();
    expect(t.host.querySelector('.call-box.side')).toBeNull();
    expect(button(t, 'hang')).not.toBeNull();
  });

  it('CAL-24: has no turn button in the panel where the browser cannot lock', async () => {
    const t = await watching({ sideways: true, turn: false });
    expect(keys(t)).toEqual(['minimise', 'camera', 'mute', 'hang']);
  });

  it('CAL-24: shows the reconnecting line over the screen', async () => {
    const t = await watching({ sideways: true });
    expect(t.host.querySelector('.side-note')).toBeNull();
    t.peers[0]!.state('disconnected');
    await settle();
    expect(t.host.querySelector('.side-note')!.textContent).toContain('Mạng vừa đổi');
    expect(panel(t)!.querySelector('[data-call-state]')!.textContent).toContain('Đang kết nối lại');
  });

  it('CAL-24: says over the screen that the camera was refused', async () => {
    const t = await watching({ sideways: true, camera: async () => { throw new Error('NotAllowedError'); } });
    await press(t, 'camera');
    expect(t.host.querySelector('.side-note')!.textContent).toContain('Gom cần máy ảnh');
  });
});

describe('their screen while the call is minimised', () => {
  const bar = (t: T) => t.host.querySelector('.call-bar')!.textContent!.replace(/\s+/g, ' ').trim();
  const opener = (t: T) => t.host.querySelector<HTMLButtonElement>('.cb-open')!;

  async function minimised(over: Over = {}) {
    const t = await watching(over);
    await theirScreen(t, false);
    await press(t, 'minimise');
    return t;
  }

  it('CAL-24: says on the bar that they share, and offers to watch', async () => {
    const t = await minimised();
    expect(bar(t)).toBe('Mẹ· 0:00Quay lại cuộc gọi');
    await theirScreen(t, true);
    expect(bar(t)).toContain('Mẹ đang chia sẻ màn hình');
    expect(bar(t)).toContain('Xem');
    expect(bar(t)).not.toContain('0:00');
    expect(bar(t)).not.toContain('Quay lại cuộc gọi');   // "Xem" takes the pill's place, there is only one
    expect(opener(t).getAttribute('aria-label')).toBe('Mẹ đang chia sẻ màn hình. Xem');
    // One button, not two: the whole bar opens the call.
    expect(t.host.querySelectorAll('.call-bar button')).toHaveLength(1);
  });

  it('CAL-24: opens the call, on their screen, when tapped', async () => {
    const t = await minimised();
    await theirScreen(t, true);
    opener(t).click();
    await settle();
    expect(t.host.querySelector('.call-bar')).toBeNull();
    expect(t.host.querySelector('.call-screen .call-stage video')).not.toBeNull();
  });

  it('CAL-24: goes back to the name and time when they stop', async () => {
    const t = await minimised();
    await theirScreen(t, true);
    await theirScreen(t, false);
    expect(bar(t)).toBe('Mẹ· 0:00Quay lại cuộc gọi');
    expect(opener(t).getAttribute('aria-label')).toBe('Quay lại cuộc gọi với Mẹ');
  });

  it('CAL-24: says so on a computer too, and keeps the muted mark', async () => {
    const t = await watching({ phone: false });
    await press(t, 'mute');
    await press(t, 'minimise');
    expect(bar(t)).toContain('Mẹ đang chia sẻ màn hình');
    expect(opener(t).querySelectorAll('svg')).toHaveLength(2);   // the screen, and the crossed mic
  });

  it('CAL-24: says reconnecting while the connection is down, not that they share', async () => {
    const t = await minimised();
    await theirScreen(t, true);
    t.peers[0]!.state('disconnected');
    await settle();
    expect(bar(t)).toBe('Mẹ· Đang kết nối lại…Quay lại cuộc gọi');
  });
});
