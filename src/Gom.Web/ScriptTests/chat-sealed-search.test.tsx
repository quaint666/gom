import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result, SearchSoFar } from '../Scripts/api.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

type Done = Result<{ results: SearchSoFar['results']; reached?: string | null }>;

/** The chat page with a search that hands over what the test gives it, when the test says. */
async function searching() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  let step!: (sofar: SearchSoFar) => boolean;
  let finish!: (done: Done) => void;
  const search = vi.fn((_c: string, _q: string, progress?: (sofar: SearchSoFar) => boolean) => {
    step = progress!;
    return new Promise<Done>((resolve) => { finish = resolve; });
  });
  startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, encrypted: true, api: { search } });
  await flush();
  root.querySelector<HTMLButtonElement>('.th-head button[data-search]')!.click(); await flush();
  const field = root.querySelector<HTMLInputElement>('.searchbar input')!;
  field.value = 'phở';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  root.querySelector<HTMLFormElement>('[data-search-form]')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await flush();
  return { root, step: (s: SearchSoFar) => step(s), finish: (d: Done) => finish(d) };
}
const reached = (root: HTMLElement) => root.querySelector('[data-search-reached]')?.textContent;
const OLD = new Date(Date.UTC(2026, 2, 5, 3)).toISOString();

beforeEach(() => localStorage.clear());

describe('searching an encrypted chat on the page', () => {
  it('E2E-61: shows matches while still looking, and how far back it has looked', async () => {
    const { root, step, finish } = await searching();
    expect(step({ results: [], reached: OLD })).toBe(true);
    await flush();
    expect(reached(root)).toBe('Đang tìm… đã đến 5/3');
    expect(root.querySelector('[data-no-results]')).toBeNull();
    step({ results: [msg(7, 'minh', 'phở bò')], reached: OLD });
    await flush();
    expect(root.querySelector('[data-result="id7"]')).not.toBeNull();
    finish(ok({ results: [msg(7, 'minh', 'phở bò')], reached: null }));
    await flush();
    expect(reached(root)).toBe('Đã tìm hết cuộc trò chuyện');
  });

  it('E2E-61: says how far back when it stopped before the start', async () => {
    const { root, finish } = await searching();
    finish(ok({ results: [msg(7, 'minh', 'phở bò')], reached: OLD }));
    await flush();
    expect(reached(root)).toBe('Đã tìm đến 5/3');
  });

  it('E2E-61: stops once the search is closed', async () => {
    const { root, step } = await searching();
    root.querySelector<HTMLButtonElement>('[data-close-search]')!.click(); await flush();
    expect(step({ results: [], reached: OLD })).toBe(false);
  });
});
