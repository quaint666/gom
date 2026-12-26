import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, OwnerReport } from '../Scripts/api.js';
import { openReport } from '../Scripts/legal/report.js';
import { mountReports } from '../Scripts/legal/reports.js';
import { fail, fakeApi, flush, ok, text } from './helpers.js';

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel);
const click = async (sel: string) => { q(sel)!.click(); await flush(); };

beforeEach(() => { document.body.innerHTML = ''; });

describe('the report sheet', () => {
  const open = (extra: Partial<Parameters<typeof openReport>[1]> = {}, report = vi.fn<Api['report']>(async () => ok(undefined))) => {
    openReport(fakeApi({ report }), { name: 'Minh', conversationId: 'c1', messageId: 'm1', canBlock: true, ...extra });
    return report;
  };

  it('RPT-1: says what goes with it and sends the message and the note', async () => {
    const report = open();
    expect(text(q('[data-report]')!)).toContain('Tin này và 5 tin trước nó được gửi kèm, không gồm ảnh và file.');
    expect(text(q('[data-report]')!)).toContain('Người bị báo cáo không được báo.');
    const note = q<HTMLTextAreaElement>('#report-note')!;
    note.value = 'xúc phạm';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    await click('[data-report-send]');
    expect(report).toHaveBeenCalledWith({ conversationId: 'c1', messageId: 'm1', note: 'xúc phạm' });
    expect(text(q('[data-report]')!)).toContain('Đã gửi cho chủ Gom.');
  });

  it('E2E-79: says before sending that the owner can read an encrypted message’s words, and not its files', () => {
    open({ sealed: { keyNumber: 1 } });
    expect(text(q('[data-report]')!)).toContain('Chủ Gom sẽ đọc được chữ của tin nhắn này. Tệp đính kèm vẫn được mã hóa.');
    expect(text(q('[data-report]')!)).not.toContain('5 tin trước');
  });

  it('RPT-4: blocks only with the tick, and offers it only where it can be done', async () => {
    const report = open();
    await click('[data-report-block]');
    await click('[data-report-send]');
    expect(report).toHaveBeenCalledWith({ conversationId: 'c1', messageId: 'm1', block: true });
    document.body.innerHTML = '';
    open({ canBlock: false });
    expect(q('[data-report-block]')).toBeNull();
  });

  it('RPT-3: a second tap sends once; a refusal is said', async () => {
    const report = open({}, vi.fn<Api['report']>(async () => fail('report_limit', 429)));
    q('[data-report-send]')!.click();
    q('[data-report-send]')!.click();
    await flush();
    expect(report).toHaveBeenCalledTimes(1);
    expect(text(q('[data-report] [role="alert"]')!)).toContain('Bạn đã gửi nhiều báo cáo hôm nay');
  });

  it('RPT-2: cancel sends nothing', async () => {
    const report = open();
    await click('[data-report-cancel]');
    expect(report).not.toHaveBeenCalled();
    expect(q('[data-report]')).toBeNull();
  });
});

describe('the owner\u2019s reports', () => {
  const one: OwnerReport = {
    id: 'r1', createdAt: '2026-12-10T10:00:00Z', kind: 'message', note: 'xem giúp', group: 'Họp lớp',
    reporter: { gomId: 'mai', displayName: 'Mai' }, about: { gomId: 'minh', displayName: 'Minh', isOwner: false, locked: false }, canRemove: true,
    lines: [{ sender: 'An', at: '2026-12-10T09:00:00Z', body: 'trước đó', sticker: false, pictures: 0, videos: 0, files: 0, reported: false },
      { sender: 'Minh', at: '2026-12-10T09:01:00Z', body: 'lời xấu', sticker: false, pictures: 2, videos: 0, files: 0, reported: true }],
  };
  const open = async (extra: Record<string, ReturnType<typeof vi.fn>> = {}) => {
    const api = fakeApi({ reports: vi.fn(async () => ok({ reports: [one] })), ...extra });
    mountReports(document.body, api);
    await flush();
    return api;
  };

  it('RPT-6: shows who reported whom, the note and the copied messages, the reported one marked', async () => {
    await open();
    const shown = text(document.body);
    for (const words of ['Mai (@mai)', 'Minh (@minh)', 'xem giúp', 'trước đó', 'lời xấu [2 ảnh]', 'Tin bị báo cáo']) expect(shown).toContain(words);
    expect(text(q('[data-reported]')!)).toContain('lời xấu');
  });

  it.each([['[data-report-done]', 'closeReport', 'r1'], ['[data-report-remove]', 'removeReported', 'r1'], ['[data-report-lock]', 'disableMember', 'minh']] as const)(
    'RPT-8: %s asks first', async (button, call, argument) => {
      const api = await open({ [call]: vi.fn(async () => ok(undefined)) });
      await click(button);
      await click('[data-report-no]');
      expect(api[call]).not.toHaveBeenCalled();
      await click(button);
      await click('[data-report-yes]');
      expect(api[call]).toHaveBeenCalledWith(argument);
    });

  it('RPT-6: says when there is none', async () => {
    await open({ reports: vi.fn(async () => ok({ reports: [] })) });
    expect(text(document.body)).toContain('Chưa có báo cáo nào.');
  });
});
