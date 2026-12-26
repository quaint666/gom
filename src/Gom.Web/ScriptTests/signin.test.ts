import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSignIn } from '../Scripts/pages/signin.js';
import { fail, fakeApi, fill, flush, ok, submit, text } from './helpers.js';

const user = { gomId: 'me', displayName: 'Me', isOwner: false };
let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

describe('sign-in page', () => {
  it('ACC-24: has the language choice at the foot, for someone who reads the other language, and on the code step too', async () => {
    mountSignIn(root, fakeApi(), vi.fn());
    expect(root.querySelectorAll('[data-language-choice]')).toHaveLength(1);
    expect(root.querySelector('.door-foot [data-language-choice]')).not.toBeNull();
    const signIn = vi.fn().mockResolvedValueOnce(fail('code_required', 401));
    mountSignIn(root, fakeApi({ signIn }), vi.fn());
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'matkhau-dai-123');
    submit(root);
    await flush();
    expect(root.querySelector('[data-code-step]')).not.toBeNull();
    expect(root.querySelector('.door-foot [data-language-choice]')).not.toBeNull();
  });

  it('ACC-15, ACC-22: has a real form with the right autofill hints and a labelled, required, non-autocorrected ID', () => {
    mountSignIn(root, fakeApi(), vi.fn());
    const id = root.querySelector<HTMLInputElement>('input[name="gomId"]')!;
    const pw = root.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(id.autocomplete).toBe('username');
    expect(id.required).toBe(true);
    expect(id.getAttribute('autocapitalize')).toBe('none');
    expect(id.getAttribute('spellcheck')).toBe('false');
    expect(root.querySelector(`label[for="${id.id}"]`)).not.toBeNull();
    expect(pw.autocomplete).toBe('current-password');
    expect(pw.required).toBe(true);
    expect(root.querySelector('button[type="submit"]')!.textContent).toContain('Đăng nhập');
  });

  // no requirement: the look, from design/design-notes.md
  it('sits behind the iron gate: a decorative band first, hidden from screen readers, before the logo', () => {
    mountSignIn(root, fakeApi(), vi.fn());
    const gate = root.querySelector('.page')!.firstElementChild!;
    expect(gate.classList.contains('gate')).toBe(true);
    expect(gate.getAttribute('aria-hidden')).toBe('true');
    expect(gate.nextElementSibling!.classList.contains('logo')).toBe(true);
  });

  it('ACC-9: has "Quên mật khẩu?" beside the password label, which says how to get a reset link and nothing else', () => {
    mountSignIn(root, fakeApi(), vi.fn());
    const forgot = root.querySelector<HTMLButtonElement>('[data-forgot]')!;
    expect(forgot.closest('.label-row')!.querySelector('label')!.textContent).toBe('Mật khẩu');
    expect(root.textContent).not.toContain('liên kết đặt lại mật khẩu');
    forgot.click();
    expect(root.querySelector('[data-forgot]')!.getAttribute('aria-expanded')).toBe('true');
    expect(root.textContent).toContain('nhờ chủ Gom');
    expect(root.querySelectorAll('form').length).toBe(1);
  });

  it('ACC-1: signs in and goes to the home page', async () => {
    const api = fakeApi({ signIn: vi.fn(async () => ok(user)) });
    const go = vi.fn();
    mountSignIn(root, api, go);
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'secret password');
    submit(root);
    await flush();
    expect(api.signIn).toHaveBeenCalledWith('me', 'secret password');
    expect(go).toHaveBeenCalledWith('/');
  });

  it('UX-13: shows the wrong-password sentence in an alert and keeps what was typed', async () => {
    const api = fakeApi({ signIn: vi.fn(async () => fail('invalid_credentials', 401)) });
    const go = vi.fn();
    mountSignIn(root, api, go);
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'nope nope nope');
    submit(root);
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('Gom ID hoặc mật khẩu không đúng');
    expect(root.querySelector<HTMLInputElement>('input[name="gomId"]')!.value).toBe('me');
    expect(root.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe('nope nope nope');
    expect(go).not.toHaveBeenCalled();
  });

  it('UX-2: disables the button while waiting so a double tap sends one request', async () => {
    let release!: () => void;
    const api = fakeApi({ signIn: vi.fn(() => new Promise((resolve) => { release = () => resolve(ok(user)); })) });
    mountSignIn(root, api, vi.fn());
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'secret password');
    submit(root);
    submit(root);
    await flush();
    expect(api.signIn).toHaveBeenCalledTimes(1);
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    release();
    await flush();
  });

  it('ACC-6: tells how long to wait after too many tries', async () => {
    const api = fakeApi({ signIn: vi.fn(async () => fail('too_many_attempts', 429, 9)) });
    mountSignIn(root, api, vi.fn());
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'x');
    submit(root);
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('9');
  });

});

describe('sign-in page: two-step sign-in', () => {
  const start = (signIn: ReturnType<typeof vi.fn>) => {
    const api = fakeApi({ signIn });
    const go = vi.fn();
    mountSignIn(root, api, go);
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'secret password');
    submit(root);
    return { api, go };
  };

  it('ACC-11: asks for the code after the right password, then signs in with the password and the code', async () => {
    const signIn = vi.fn().mockResolvedValueOnce(fail('code_required', 401)).mockResolvedValueOnce(ok(user));
    const { go } = start(signIn);
    await flush();
    expect(text(root.querySelector('h1')!)).toBe('Xác minh hai bước');
    expect(root.querySelector('[role="alert"]')).toBeNull();
    const field = root.querySelector<HTMLInputElement>('input[name="code"]')!;
    expect(field.autocomplete).toBe('one-time-code');
    expect(field.inputMode).toBe('numeric');
    expect(root.ownerDocument.activeElement).toBe(field);
    fill(root, 'input[name="code"]', '123456');
    submit(root);
    await flush();
    expect(signIn).toHaveBeenLastCalledWith('me', 'secret password', '123456');
    expect(go).toHaveBeenCalledWith('/');
  });

  it('ACC-11: says so when the code is wrong, empties it, and lets the person go back to the password', async () => {
    const signIn = vi.fn().mockResolvedValueOnce(fail('code_required', 401)).mockResolvedValueOnce(fail('invalid_code', 401));
    const { go } = start(signIn);
    await flush();
    fill(root, 'input[name="code"]', '000000');
    submit(root);
    await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain('Mã không đúng hoặc đã dùng rồi');
    expect(root.querySelector<HTMLInputElement>('input[name="code"]')!.value).toBe('');
    expect(go).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-code-back]')!.click();
    await flush();
    expect(root.querySelector('input[name="code"]')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe('');
    expect(root.querySelector<HTMLInputElement>('input[name="gomId"]')!.value).toBe('me');
  });

  // no requirement: the line over the field asks for the code the field takes
  it('asks for the backup code once that is what the field takes', async () => {
    start(vi.fn().mockResolvedValueOnce(fail('code_required', 401)));
    await flush();
    const lead = () => text(root.querySelector('[data-code-step] .lead')!);
    expect(lead()).toContain('mã 6 số');
    root.querySelector<HTMLButtonElement>('[data-use-backup]')!.click();
    await flush();
    expect(lead()).toBe('Nhập mã dự phòng của bạn.');
  });
});
