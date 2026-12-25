import { beforeEach, describe, expect, it, vi as mock } from 'vitest';
import { limits } from '../Scripts/limits.js';
import { mountPrivacy } from '../Scripts/pages/privacy.js';
import { privacyIn } from '../Scripts/legal/privacywords.js';
import { en } from '../Scripts/strings/en.js';
import { fail, fill, flush, ok } from './helpers.js';

let root: HTMLElement;
let contact: ReturnType<typeof mock.fn>;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement('main');
  document.body.append(root);
  contact = mock.fn(async () => ok(undefined));
});

const mount = (operator: string) => mountPrivacy(root, operator, { contact: contact as never });

describe('the privacy policy', () => {
  it('OPS-9: links to the source code when there is one, and says nothing of it when not', () => {
    mountPrivacy(root, '', { contact: contact as never }, 'https://github.com/quaint666/gom');
    expect(root.querySelector('[data-source] a')?.getAttribute('href')).toBe('https://github.com/quaint666/gom');
    expect(root.querySelector('[data-source]')?.textContent).toContain('mã nguồn mở');
    root.replaceWith(root = document.createElement('main'));
    document.body.append(root);
    mount('');
    expect(root.querySelector('[data-source]')).toBeNull();
  });

  it('OPS-7: folds its parts: the first is open, the others closed, and every part is in the page', () => {
    mount('');
    const folds = [...root.querySelectorAll<HTMLDetailsElement>('details.fold')];
    expect(folds.length).toBeGreaterThan(3);
    expect(folds.map((d) => d.open)).toEqual(folds.map((_, i) => i === 0));
  });

  it('OPS-7: names who runs this Gom, as the server was configured', () => {
    mount('  Nguyễn An  ');
    expect(root.querySelector('[data-policy-intro]')?.textContent).toContain('do Nguyễn An vận hành');
  });

  it('OPS-7: says "the person who runs this site" when nobody is configured', () => {
    mount(' ');
    expect(root.querySelector('[data-policy-intro]')?.textContent).toContain('do người quản trị trang này vận hành');
  });

  it('OPS-7: shows the operator as text, never as markup', () => {
    mount('<b>An</b>');
    expect(root.querySelector('[data-policy-intro] b')).toBeNull();
    expect(root.querySelector('[data-policy-intro]')?.textContent).toContain('<b>An</b>');
  });

  it('OPS-7: dates itself in the page language', () => {
    mount('');
    expect(root.querySelector('[data-policy-date]')?.textContent).toBe('Cập nhật ngày 26 tháng 12, 2026');
  });

  // no requirement: these words are the owner's to approve, with the policy
  it('says what replacing the keys for a lost device leaves, only where encryption is on', () => {
    const said = 'If you replace your keys because a device was lost, the server keeps the old sealed copies but gives them to nobody; that device keeps what it already had, and with a copy of the server’s data it can still open messages sent before the replacement.';
    expect(JSON.stringify(privacyIn.en.sections({ ...limits(), encryption: true }))).toContain(said);
    expect(JSON.stringify(privacyIn.en.sections({ ...limits(), encryption: false }))).not.toContain(said);
  });

  it('OPS-7: says who carries the traffic and how long backups keep deleted data, in their parts, as the server was configured', () => {
    mountPrivacy(root, '', { contact: contact as never }, '', { proxy: ' <b>Proxy Co</b> ', backupDays: '120' });
    const part = (heading: string) => [...root.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === heading)!;
    expect(part('Ai thấy được').querySelector('[data-policy-proxy]')?.textContent).toBe('Mọi dữ liệu đi tới và đi từ Gom đều qua <b>Proxy Co</b>; bên đó có thể đọc được, và thấy địa chỉ IP của bạn cùng thời điểm bạn kết nối.');
    expect(part('Lưu bao lâu và xóa thế nào').querySelector('[data-policy-backups]')?.textContent).toBe('Dữ liệu đã xóa có thể còn trong bản sao lưu tới 120 ngày.');
    expect(root.querySelector('[data-privacy] b b')).toBeNull();
    expect(privacyIn.en.proxy('Proxy Co')).toBe('All traffic to and from Gom passes through Proxy Co, which can read it, and sees your IP address and when you connect.');
    expect(privacyIn.en.backups('120')).toBe('Deleted data can stay in backups for up to 120 days.');
  });

  it('OPS-7: says nothing of a proxy or of backup days when neither is configured', () => {
    mountPrivacy(root, '', { contact: contact as never }, '', { proxy: ' ', backupDays: '' });
    expect(root.querySelector('[data-policy-proxy], [data-policy-backups]')).toBeNull();
  });

  it('OPS-7: says after how long Gom deletes things by itself, with the periods the server holds', () => {
    const was = document.body.dataset['limits']!;
    document.body.dataset['limits'] = JSON.stringify({
      ...JSON.parse(was), pendingHours: 2, sessionDays: 31, keepEndedDays: 32, deviceDays: 401, signInCountDays: 366, contactKeepDays: 181,
    });
    try {
      mount('');
      const keeping = [...root.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'Lưu bao lâu và xóa thế nào')!;
      for (const period of ['sau 2 giờ', '31 ngày không dùng', '32 ngày sau khi', '401 ngày không dùng', '366 ngày không có lần thử', '181 ngày']) {
        expect(keeping.textContent).toContain(period);
      }
    } finally { document.body.dataset['limits'] = was; }
  });

  it('OPS-7: says what goes to the push services and to Cloudflare, and what deleting an account leaves', () => {
    mount('');
    const text = root.querySelector('[data-privacy]')!.textContent;
    expect(text).toContain('Google đọc được');
    expect(text).toContain('nhãn gộp các thông báo của cùng một cuộc trò chuyện');
    expect(text).toContain('Cloudflare thấy địa chỉ IP');
    expect(text).toContain('Những thứ còn lại sau khi xóa tài khoản');
  });

  const said = (encryption: boolean) => JSON.stringify(privacyIn.en.sections({ ...limits(), encryption, reportBefore: 7, reportKeepDays: 91 }));

  it('OPS-7: says what a report copies and for how long it is kept, with the numbers the server holds', () => {
    expect(said(false)).toContain('copies it and up to 7 messages before it');
    expect(said(false)).toContain('at most 91 days');
    expect(said(false)).toContain('for 91 days');
    expect(said(false)).not.toContain('only the reported one is copied in readable form');
    expect(said(true)).toContain('only the reported one is copied in readable form');
  });

  it('OPS-7: says that accepting the terms is kept, and stays after the account is deleted', () => {
    expect(said(false)).toContain('Which version of the terms of use you accepted and when');
    expect(said(false)).toContain('your acceptance of the terms; reports about you or by you');
  });

  it('OPS-7: says what encryption keeps and what of it stays after deletion, only where encryption is on', () => {
    const lines = ['For end-to-end encryption the server also keeps', 'the server sees whom it is about', 'The backup of your keys', 'marked as retired'];
    for (const line of lines) {
      expect(said(true)).toContain(line);
      expect(said(false)).not.toContain(line);
    }
  });

  it('OPS-7: has every part, each a heading with its points', () => {
    mount('');
    expect([...root.querySelectorAll('section h2')].map((h) => h.textContent)).toEqual([
      'Gom lưu những gì', 'Ai thấy được', 'Dịch vụ bên ngoài', 'Giữ an toàn', 'Lưu bao lâu và xóa thế nào', 'Quyền của bạn', 'Khi chính sách thay đổi', 'Liên hệ',
    ]);
    expect(root.querySelectorAll('section li').length).toBe(privacyIn.vi.sections(limits()).flatMap((s) => s.items).length);
  });

  it('OPS-7: leads back to Settings when it was opened from there', () => {
    history.replaceState(null, '', '/privacy?from=settings');
    try {
      mount('');
      for (const sel of ['a.btn[data-home-top]', 'a.btn[data-home]', '.policy-home']) expect(root.querySelector(sel)!.getAttribute('href')).toBe('/settings');
      expect(root.querySelector('a.btn[data-home]')!.textContent).toContain('Về Cài đặt');
    } finally { history.replaceState(null, '', '/'); }
  });

  it('OPS-7: leads back to Gom with a button at the top and one at the foot, after the contact form', () => {
    mount('');
    const top = root.querySelector<HTMLAnchorElement>('a.btn[data-home-top]')!;
    const foot = root.querySelector<HTMLAnchorElement>('a.btn[data-home]')!;
    for (const a of [top, foot]) {
      expect(a.getAttribute('href')).toBe('/');
      expect(a.textContent?.trim()).toBe('Về trang chính');
      expect(a.querySelector('svg')).not.toBeNull();
    }
    expect(root.querySelector('[data-privacy]')!.firstElementChild!.classList.contains('gate')).toBe(true);   // the gate across the very top
    expect(root.querySelector('[data-privacy]')!.children[1]).toBe(top);
    expect(root.querySelector('[data-contact]')!.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(privacyIn.en.home).toBe('Return to Gom');
    expect(en.account.toHome).toBe('Return to Gom');
  });

  it('OPS-7: says the same number of things in English, part by part', () => {
    expect(privacyIn.en.sections(limits()).map((s) => s.items.length)).toEqual(privacyIn.vi.sections(limits()).map((s) => s.items.length));
  });
});

describe('writing to the operator', () => {
  const send = async () => { root.querySelector<HTMLFormElement>('[data-contact-form]')!.requestSubmit(); await flush(); };

  it('OWN-5: says how long a message is kept, as the server says', () => {
    mount('');
    expect(root.querySelector('[data-contact]')?.textContent).toContain('tự xóa sau 180 ngày');
  });

  it('OWN-5: sends the message, the way to reach the writer and the hidden field, then thanks them', async () => {
    mount('');
    fill(root, '#contact-body', 'Xin xóa ảnh cũ của tôi');
    fill(root, '#contact-reply', 'an@example.com');
    await send();
    expect(contact).toHaveBeenCalledWith('Xin xóa ảnh cũ của tôi', 'an@example.com', '');
    expect(root.querySelector('[data-contact-sent]')?.textContent).toBe('Đã gửi. Cảm ơn bạn.');
    expect(root.querySelector('[data-contact-form]')).toBeNull();
  });

  it('UX-13: keeps the form and says why when the server refuses', async () => {
    contact.mockResolvedValueOnce(fail('contact_full', 429));
    mount('');
    fill(root, '#contact-body', 'Chào');
    await send();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Hôm nay Gom đã nhận nhiều thư');
    expect(root.querySelector<HTMLTextAreaElement>('#contact-body')?.value).toBe('Chào');
  });

  it('OWN-5: hides the bot field from people and from the keyboard', () => {
    mount('');
    const trap = root.querySelector<HTMLInputElement>('#contact-website')!;
    expect(trap.closest('[aria-hidden="true"]')?.classList.contains('sr-only')).toBe(true);
    expect(trap.tabIndex).toBe(-1);
  });
});
