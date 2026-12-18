import { describe, expect, it, vi } from 'vitest';
import { createCallAlert, type AlertNote, type AlertOptions } from '../src/callalert.js';
import type { CallState, Settings } from '../src/protocol.js';
import { STRINGS } from '../src/strings.js';

const ringing: CallState = { s: 'incoming', name: 'Mẹ', video: false, muted: false };
const stop = (over: Partial<CallState> = {}): CallState => ({ s: 'none', name: '', video: false, muted: false, ...over });

/** A stand-in notification: what it was made with, what happened to it, and a way to click, press a button or have it closed by the desktop. */
function fake(over: { settings?: Partial<Settings>; focused?: boolean; supported?: boolean; strings?: 'vi' | 'en' } = {}) {
  const made: Array<{ options: AlertOptions; closed: number; shown: number; fire: (event: string, ...args: unknown[]) => void }> = [];
  const act = vi.fn();
  const raise = vi.fn();
  let focused = over.focused ?? false;
  const alert = createCallAlert({
    icon: 'icon.png', strings: STRINGS[over.strings ?? 'en'],
    settings: () => ({ notifications: true, level: 'words', closeToTray: true, startAtLogin: false, ...over.settings }),
    focused: () => focused, act, raise, supported: () => over.supported ?? true,
    make: (options) => {
      const handlers = new Map<string, (...args: unknown[]) => void>();
      const note = { options, closed: 0, shown: 0, fire: (event: string, ...args: unknown[]) => { handlers.get(event)?.(...args); } };
      made.push(note);
      return {
        on: (event: string, listener: (...args: unknown[]) => void) => { handlers.set(event, listener); },
        show: () => { note.shown++; }, close: () => { note.closed++; },
      } as unknown as AlertNote;
    },
  });
  return { alert, made, act, raise, focus: (on: boolean) => { focused = on; } };
}

describe('the alert for a call that rings', () => {
  it('PLT-22: is a notification that stays until the call is dealt with, loud to the desktop and quiet to the ear, with Answer and Decline', () => {
    const t = fake();
    t.alert.update(ringing);
    expect(t.made).toHaveLength(1);
    expect(t.made[0]!.shown).toBe(1);
    expect(t.made[0]!.options).toEqual({
      title: 'Mẹ', body: 'Incoming call', icon: 'icon.png', urgency: 'critical', timeoutType: 'never', silent: true,
      actions: [{ type: 'button', text: 'Answer' }, { type: 'button', text: 'Decline' }],
    });
  });

  it('PLT-22: says a video call is one, and speaks Vietnamese to a Vietnamese computer', () => {
    const t = fake({ strings: 'vi' });
    t.alert.update({ ...ringing, video: true });
    expect(t.made[0]!.options.body).toBe('Cuộc gọi video đến');
    expect(t.made[0]!.options.actions.map((a) => a.text)).toEqual(['Trả lời', 'Từ chối']);
  });

  it('PLT-12: makes the name safe to show (markup, line breaks, hidden marks)', () => {
    const t = fake();
    t.alert.update({ ...ringing, name: '<a href="x">Mẹ</a>\n‮evil' });
    expect(t.made[0]!.options.title).not.toContain('\n');
    expect(t.made[0]!.options.title).not.toContain('‮');
  });

  it('PLT-22: is shown once for one call, however often the page says it still rings', () => {
    const t = fake();
    t.alert.update(ringing);
    t.alert.update({ ...ringing });
    expect(t.made).toHaveLength(1);
  });

  it('PLT-22: is not shown when the window is in front, when notifications are off, or where they are not supported', () => {
    for (const over of [{ focused: true }, { settings: { notifications: false } }, { supported: false }]) {
      const t = fake(over);
      t.alert.update(ringing);
      expect(t.made, JSON.stringify(over)).toHaveLength(0);
    }
  });

  it('PLT-12: keeps the name to itself at the quietest level', () => {
    const t = fake({ settings: { level: 'nothing' } });
    t.alert.update(ringing);
    expect(t.made[0]!.options.title).toBe('Gom');
    expect(JSON.stringify(t.made[0]!.options)).not.toContain('Mẹ');
    for (const level of ['words', 'name'] as const) {
      const u = fake({ settings: { level } });
      u.alert.update(ringing);
      expect(u.made[0]!.options.title).toBe('Mẹ');
    }
  });

  it('PLT-22: goes when the call is answered or over, wherever that happened, and another call gets its own alert', () => {
    const t = fake();
    t.alert.update(ringing);
    t.alert.update({ ...ringing, s: 'active' });
    expect(t.made[0]!.closed).toBe(1);
    expect(t.alert.shown()).toBe(false);
    t.alert.update(ringing);
    t.alert.update(stop());
    expect(t.made).toHaveLength(2);
    expect(t.made[1]!.closed).toBe(1);
  });

  it('PLT-22: is cleared when the page goes away', () => {
    const t = fake();
    t.alert.update(ringing);
    t.alert.clear();
    expect(t.made[0]!.closed).toBe(1);
    t.alert.clear();
    expect(t.made[0]!.closed).toBe(1);
  });
});

describe('what the person does with the alert', () => {
  it('PLT-22: answers with the first button: the page is asked to answer, and the window comes forward', () => {
    const t = fake();
    t.alert.update(ringing);
    t.made[0]!.fire('action', {}, 0);
    expect(t.act).toHaveBeenCalledWith('answer');
    expect(t.raise).toHaveBeenCalledOnce();
    expect(t.alert.shown()).toBe(false);
  });

  it('PLT-22: declines with the second button, without bringing the window forward', () => {
    const t = fake();
    t.alert.update(ringing);
    t.made[0]!.fire('action', {}, 1);
    expect(t.act).toHaveBeenCalledWith('decline');
    expect(t.raise).not.toHaveBeenCalled();
  });

  it('PLT-22: only brings the window forward for a click on the alert itself, and leaves the call ringing in the page', () => {
    const t = fake();
    t.alert.update(ringing);
    t.made[0]!.fire('click');
    expect(t.raise).toHaveBeenCalledOnce();
    expect(t.act).not.toHaveBeenCalled();
    expect(t.alert.shown()).toBe(false);
  });

  it('PLT-22: ignores a button it does not know, and an alert that was let go of', () => {
    const t = fake();
    t.alert.update(ringing);
    t.made[0]!.fire('action', {}, 7);
    expect(t.act).not.toHaveBeenCalled();
    const u = fake();
    u.alert.update(ringing);
    u.alert.update(stop());
    u.made[0]!.fire('action', {}, 0);   // a late press on an alert that is gone
    u.made[0]!.fire('click');
    expect(u.act).not.toHaveBeenCalled();
    expect(u.raise).not.toHaveBeenCalled();
  });

  it('PLT-22: forgets an alert the desktop closed by itself, so the next call is shown', () => {
    const t = fake();
    t.alert.update(ringing);
    t.made[0]!.fire('close');
    expect(t.alert.shown()).toBe(false);
    t.alert.update(stop());
    t.alert.update(ringing);
    expect(t.made).toHaveLength(2);
  });
});
