import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mountDeleteAccount, mountTerms, showTermsGate } from '../Scripts/legal/terms.js';
import { mountJoin } from '../Scripts/pages/join.js';
import { mountSignUp } from '../Scripts/pages/signup.js';
import { fail, fakeApi, fill, flush, ok, text } from './helpers.js';

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel);
const click = async (sel: string) => { q(sel)!.click(); await flush(); };

beforeEach(() => { document.body.innerHTML = '<main></main>'; });
const root = () => q('main')!;

describe('the two ticks at joining', () => {
  it.each(['join', 'sign-up'])('TRM-1: %s is not sent until both boxes are ticked', async (how) => {
    const send = vi.fn(async () => ok({}));
    const api = fakeApi({ peekInvite: vi.fn(async () => ok({ invitedBy: 'Cô Lan' })), join: send, signUp: send, signUpOpen: vi.fn(async () => ok({ open: true })) });
    if (how === 'join') mountJoin(root(), api, vi.fn(), 'tok'); else mountSignUp(root(), api, vi.fn());
    await flush();
    fill(root(), '#gom-id', 'minh_tam');
    fill(root(), 'input[autocomplete="new-password"]', 'a long enough password');
    if (how === 'sign-up') fill(root(), '#note', 'Con của cô Lan');
    await click('button[type="submit"]');
    expect(send).not.toHaveBeenCalled();
    await click('[name="acceptTerms"]');
    await click('button[type="submit"]');
    expect(send).not.toHaveBeenCalled();
    await click('[name="acceptTransfer"]');
    await click('button[type="submit"]');
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0] as unknown[]).at(-1)).toMatchObject({ acceptTerms: true, acceptTransfer: true });
    expect(q('a[data-terms-link]')!.getAttribute('href')).toBe('/terms');
  });

  it.each(['join', 'sign-up'])('TRM-5: %s names the version of the terms that was shown', async (how) => {
    const send = vi.fn(async () => ok({}));
    const api = fakeApi({ peekInvite: vi.fn(async () => ok({ invitedBy: 'Cô Lan' })), join: send, signUp: send, signUpOpen: vi.fn(async () => ok({ open: true })) });
    if (how === 'join') mountJoin(root(), api, vi.fn(), 'tok'); else mountSignUp(root(), api, vi.fn());
    await flush();
    fill(root(), '#gom-id', 'minh_tam');
    fill(root(), 'input[autocomplete="new-password"]', 'a long enough password');
    if (how === 'sign-up') fill(root(), '#note', 'Con của cô Lan');
    await click('[name="acceptTerms"]');
    await click('[name="acceptTransfer"]');
    await click('button[type="submit"]');
    expect((send.mock.calls[0] as unknown[]).at(-1)).toMatchObject({ termsVersion: '2026-12-24' });
  });
});

describe('asking someone already here', () => {
  it('TRM-2: is put over the page as a modal dialog, so nothing behind it can be used', () => {
    const shown = vi.fn();
    const had = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = shown;
    try {
      showTermsGate(fakeApi(), vi.fn());
      expect(shown).toHaveBeenCalledTimes(1);
    } finally { HTMLDialogElement.prototype.showModal = had; }
  });

  it('TRM-2: accepts only with both ticks, once, then goes away', async () => {
    const api = fakeApi();
    showTermsGate(api, vi.fn());
    showTermsGate(api, vi.fn());
    expect(document.querySelectorAll('[data-terms-gate]')).toHaveLength(1);
    expect(q<HTMLButtonElement>('[data-terms-accept]')!.disabled).toBe(true);
    await click('[name="acceptTerms"]');
    expect(q<HTMLButtonElement>('[data-terms-accept]')!.disabled).toBe(true);
    await click('[name="acceptTransfer"]');
    q('[data-terms-accept]')!.click();
    q('[data-terms-accept]')?.click();
    await flush();
    expect(api.acceptTerms).toHaveBeenCalledTimes(1);
    expect(api.acceptTerms).toHaveBeenCalledWith('2026-12-24');
    expect(q('[data-terms-gate]')).toBeNull();
  });

  it('TRM-2: Escape does not close it, a refusal is said, and signing out is offered', async () => {
    const signedOut = vi.fn();
    const api = fakeApi({ acceptTerms: vi.fn(async () => fail('update_required', 409)) });
    showTermsGate(api, signedOut);
    q('[data-terms-gate]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await click('[name="acceptTerms"]');
    await click('[name="acceptTransfer"]');
    await click('[data-terms-accept]');
    expect(q('[data-terms-gate] [role="alert"]')).not.toBeNull();
    expect(q('[data-terms-gate] a[href="/delete-account"]')).not.toBeNull();
    await click('[data-terms-signout]');
    expect(api.signOut).toHaveBeenCalled();
    expect(signedOut).toHaveBeenCalled();
  });
});

describe('the public pages', () => {
  it('TRM-4: the terms name the operator, the age, who answers for what is sent and what is not allowed', () => {
    mountTerms(root(), 'Bác Ba');
    const shown = text(root());
    for (const words of ['Bác Ba', 'từ đủ 16 tuổi', 'cha mẹ hoặc người giám hộ đồng ý', 'Người gửi chịu trách nhiệm', 'Không được gửi hay làm', 'trẻ em', 'không bỏ quyền hay nghĩa vụ nào']) expect(shown).toContain(words);
  });

  it('TRM-3: the deletion page says how, what goes and what stays', () => {
    mountDeleteAccount(root());
    const shown = text(root());
    for (const words of ['mở Cài đặt, rồi Tài khoản', 'Bị xóa', 'Còn lại', 'Tài khoản đã xóa', 'xin một bản dữ liệu']) expect(shown).toContain(words);
  });
});
