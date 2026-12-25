import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';

// A page's language is settled when its script starts, so each test loads the script afresh at an address.
async function at(page: string, address: string) {
  vi.resetModules();
  history.replaceState(null, '', address);
  document.body.dataset['page'] = page;
  return await import('../Scripts/say.js');
}

beforeEach(() => { localStorage.clear(); });

describe('a language named in the address', () => {
  it.each([['privacy', '/privacy'], ['terms', '/terms'], ['help', '/help'], ['whatsnew', '/whats-new']])('PLT-40: %s takes it over the browser’s', async (page, path) => {
    expect(navigator.language).toBe('en-US');
    const { language, say } = await at(page, `${path}?lang=vi`);
    expect(language).toBe('vi');
    expect(say.locale).toBe('vi-VN');
  });

  it('PLT-40: takes English too, over a choice this device remembers', async () => {
    localStorage.setItem('gom-language', 'vi');
    expect((await at('help', '/help?from=settings&lang=en')).language).toBe('en');
  });

  it('PLT-40: ignores a language Gom does not have', async () => {
    localStorage.setItem('gom-language', 'vi');
    expect((await at('terms', '/terms?lang=fr')).language).toBe('vi');
  });

  it('PLT-40: only on those four pages', async () => {
    localStorage.setItem('gom-language', 'vi');
    expect((await at('signin', '/sign-in?lang=en')).language).toBe('vi');
  });

  it('ACC-14: gives way to the person’s own choice on the page', async () => {
    await at('terms', '/terms?from=settings&lang=en');
    const { LanguageChoice } = await import('../Scripts/view/ui.js');
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const reload = vi.fn();
    render(<LanguageChoice reload={reload} />, root);
    root.querySelector<HTMLInputElement>('input[value="vi"]')!.dispatchEvent(new Event('change'));
    expect(reload).toHaveBeenCalled();
    expect(location.search).toBe('?from=settings');
    expect((await at('terms', location.pathname + location.search)).language).toBe('vi');
  });
});
