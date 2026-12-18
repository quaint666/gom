import { describe, expect, it } from 'vitest';
import { TOGGLE_MUTE_FLAG, isToggleMute } from '../src/command.js';

describe('isToggleMute', () => {
  it('PLT-22: is the exact word among what the program was started with', () => {
    expect(TOGGLE_MUTE_FLAG).toBe('--toggle-mute');
    expect(isToggleMute(['/opt/Gom/gom-desktop', '--toggle-mute'])).toBe(true);
    expect(isToggleMute(['/opt/Gom/gom-desktop', '--hidden', '--toggle-mute'])).toBe(true);
  });
  it('PLT-22: is not a longer flag, a path or another word that holds it', () => {
    expect(isToggleMute(['/opt/Gom/gom-desktop'])).toBe(false);
    expect(isToggleMute(['/opt/Gom/gom-desktop', '--toggle-mute=1'])).toBe(false);
    expect(isToggleMute(['/opt/--toggle-mute/gom-desktop', '--hidden'])).toBe(false);
    expect(isToggleMute(['gom-desktop', 'toggle-mute'])).toBe(false);
  });
});
