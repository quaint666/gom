import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { avatarTone } from '../Scripts/chat/model.js';
import { createApi } from '../Scripts/api.js';
import { say } from '../Scripts/say.js';
import { noConnection$, OfflineNote } from '../Scripts/view/offline.js';
import { PALETTES, PATTERNS } from '../Scripts/theme.js';
import { AppBar, Avatar, CodeField, CoverStrip, ErrorBox, IdField, LanguageChoice, Picker, Question, Segmented, TabBar } from '../Scripts/view/ui.js';
import { LookPicker } from '../Scripts/view/lookpicker.js';
import { fail, text } from './helpers.js';

/**
 * The pieces every page is made of (Scripts/view/ui.tsx), by what each must do for the person: UX-4 (an error in words and an icon),
 * UX-10 (a dangerous act asks in the one shape), UX-11 (focus), ACC-14 (the language choice), ACC-15 (the Gom ID field), SET-4 (the look).
 */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });
afterEach(() => { vi.restoreAllMocks(); });
const draw = (view: preact.ComponentChild) => { render(null, root); render(view, root); };

describe('an error', () => {
  it('UX-4: says what is wrong in words with an icon, announced to a screen reader; nothing when there is nothing wrong', () => {
    draw(<ErrorBox failure={fail('invalid_credentials', 401)} />);
    const box = root.querySelector('[role="alert"]')!;
    expect(box.querySelector('svg')).not.toBeNull();
    expect(text(box).length).toBeGreaterThan(10);
    draw(<ErrorBox failure={null} />);
    expect(root.children).toHaveLength(0);
  });
});

describe('without a connection', () => {
  afterEach(() => { noConnection$.value = null; });

  it('UX-39: while the bar says so, an error box says nothing about the connection, and still says anything else', () => {
    noConnection$.value = () => {};
    draw(<ErrorBox failure={fail('network', 0)} />);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    draw(<ErrorBox failure={fail('invalid_credentials', 401)} />);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    noConnection$.value = null;
    draw(<ErrorBox failure={fail('network', 0)} />);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('UX-39: the bar on a page is the same bar, with a button that tries again; nothing while connected', () => {
    draw(<OfflineNote />);
    expect(root.querySelector('.warn')).toBeNull();
    const retry = vi.fn();
    noConnection$.value = retry;
    draw(<OfflineNote />);
    expect(text(root.querySelector('.warn')!)).toContain(say.chat.offline);
    const button = root.querySelector<HTMLButtonElement>('.warn button')!;
    expect(button.classList).not.toContain('linkish');
    button.click();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('something that could not be done without a connection', () => {
  const dead = createApi((async () => { throw new TypeError('offline'); }) as unknown as typeof fetch);
  afterEach(() => { noConnection$.value = null; document.querySelector('[data-notice]')?.closest('div')?.remove(); vi.useRealTimers(); });
  const notice = () => document.querySelector<HTMLElement>('[data-notice]');

  it('UX-40: a press that failed is said in a notice at the foot, which goes by itself; a page that did not load says nothing more', async () => {
    noConnection$.value = () => {};
    const loaded = await dead.sessions();
    const pressed = await dead.removeAvatar();
    vi.useFakeTimers();
    draw(<ErrorBox failure={loaded.ok ? null : loaded} />);
    await vi.advanceTimersByTimeAsync(10);
    expect(notice()).toBeNull();
    draw(<ErrorBox failure={pressed.ok ? null : pressed} />);
    await vi.advanceTimersByTimeAsync(100);
    expect(text(notice()!)).toBe(say.errors.notDone);
    expect(notice()!.getAttribute('role')).toBe('status');
    await vi.advanceTimersByTimeAsync(4000);
    expect(notice()).toBeNull();
  });
});

describe('the fields', () => {
  it('ACC-15: the Gom ID field is told no capital letters, autocorrect or spellcheck, and carries its hint only when given one', () => {
    draw(<IdField value="" enterkeyhint="next" onInput={() => {}} />);
    const input = root.querySelector('input')!;
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('enterkeyhint')).toBe('next');
    expect(root.querySelector('.hint')).toBeNull();
    draw(<IdField value="" enterkeyhint="done" hint="3 đến 20" onInput={() => {}} />);
    expect(text(root.querySelector('.hint')!)).toBe('3 đến 20');
  });

  it('ACC-11: the code field takes digits, offers the one-time code, and passes what is typed on', () => {
    const typed: string[] = [];
    draw(<CodeField value="" onInput={(v) => typed.push(v)} hint="6 chữ số" />);
    const input = root.querySelector('input')!;
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.maxLength).toBe(7);
    expect(text(root.querySelector('.hint')!)).toBe('6 chữ số');
    input.value = '123'; input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(typed).toEqual(['123']);
  });
});

describe('a choice among two or three', () => {
  it('UX-16: shows the chosen one lit and passes the other on when it is picked', () => {
    const picked: string[] = [];
    draw(<Segmented name="s" label="L" value="a" options={[['a', 'A'], ['b', 'B']] as const} onChange={(v) => picked.push(v)} />);
    expect(root.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('L');
    expect(root.querySelector<HTMLInputElement>('input[value="a"]')!.checked).toBe(true);
    expect(root.querySelector<HTMLInputElement>('input[value="b"]')!.checked).toBe(false);
    root.querySelector<HTMLInputElement>('input[value="b"]')!.click();
    expect(picked).toEqual(['b']);
  });
});

describe('the language choice', () => {
  const langs = [['vi', 'Tiếng Việt'], ['en', 'English']] as const;

  it('ACC-14: with two languages it is a switch, with more it is the picker', () => {
    draw(<LanguageChoice languages={langs} current="vi" onChange={() => {}} />);
    expect(root.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(root.querySelector('[data-picker]')).toBeNull();
    const three = [...langs, ['fr', 'Français']] as never;
    draw(<LanguageChoice languages={three} current="vi" onChange={() => {}} />);
    expect(root.querySelector('[role="radiogroup"]')).not.toBeNull();
    const four = [...langs, ['fr', 'Français'], ['de', 'Deutsch']] as never;
    draw(<LanguageChoice languages={four} current="vi" onChange={() => {}} />);
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
    expect(root.querySelector('[data-picker="door-language"]')).not.toBeNull();
  });

  it('ACC-14: with the picker, the chosen one is passed on as its code', () => {
    const picked: string[] = [];
    const four = [...langs, ['fr', 'Français'], ['de', 'Deutsch']] as never;
    draw(<LanguageChoice languages={four} current="vi" onChange={(v) => picked.push(v)} />);
    root.querySelector<HTMLButtonElement>('[data-value="fr"]')!.click();
    expect(picked).toEqual(['fr']);
  });
});

describe('a choice among many (the picker)', () => {
  const options = [['', 'Không'], ['a', 'Ánh'], ['b', 'Bảo'], ['c', 'Cúc'], ['d', 'Đào'], ['e', 'Em']] as const;
  const sheet = () => root.querySelector<HTMLDialogElement>('[data-picker-sheet]')!;

  it('UX-16: shows what is chosen on the row, opens the sheet from it, and a tap on an option closes it and passes the choice on', () => {
    const picked: string[] = [];
    draw(<Picker id="p" label="Chọn" value="b" options={options} onChange={(v) => picked.push(v)} />);
    expect(text(root.querySelector('[data-picker-open]')!)).toBe('Bảo');
    root.querySelector<HTMLButtonElement>('[data-picker-open]')!.click();
    expect(sheet().hasAttribute('open')).toBe(true);
    expect(root.querySelector('[data-value="b"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-value="a"]')!.getAttribute('aria-pressed')).toBe('false');
    root.querySelector<HTMLButtonElement>('[data-value="c"]')!.click();
    expect(sheet().hasAttribute('open')).toBe(false);
    expect(picked).toEqual(['c']);
  });

  it('UX-16: the option already chosen closes the sheet and changes nothing', () => {
    const picked: string[] = [];
    draw(<Picker id="p" label="Chọn" value="b" options={options} onChange={(v) => picked.push(v)} />);
    root.querySelector<HTMLButtonElement>('[data-picker-open]')!.click();
    root.querySelector<HTMLButtonElement>('[data-value="b"]')!.click();
    expect(sheet().hasAttribute('open')).toBe(false);
    expect(picked).toEqual([]);
  });

  it('UX-16: a value that is no option shows an empty row', () => {
    draw(<Picker id="p" label="Chọn" value="zzz" options={options} onChange={() => {}} />);
    expect(text(root.querySelector('[data-picker-open]')!)).toBe('');
  });

  it('UX-16: with six or more options there is a search, ignoring accents and capitals, emptied each time the sheet opens; with fewer there is none', () => {
    draw(<Picker id="p" label="Chọn" value="" options={options} onChange={() => {}} />);
    root.querySelector<HTMLButtonElement>('[data-picker-open]')!.click();
    const box = root.querySelector<HTMLInputElement>('[data-picker-search]')!;
    const hidden = () => [...root.querySelectorAll<HTMLElement>('.picks li')].filter((li) => li.hidden).map((li) => li.textContent);
    box.value = ' dao '; box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(hidden()).toHaveLength(5);
    box.value = 'EM'; box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(hidden()).not.toContain('Em');
    box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(hidden()).toEqual([]);
    box.value = 'bao'; box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(hidden()).toHaveLength(5);
    root.querySelector<HTMLButtonElement>('.pcard-head .ib')!.click();
    expect(sheet().hasAttribute('open')).toBe(false);
    root.querySelector<HTMLButtonElement>('[data-picker-open]')!.click();
    expect(box.value).toBe('');
    expect(hidden()).toEqual([]);
    draw(<Picker id="p" label="Chọn" value="" options={options.slice(0, 5)} onChange={() => {}} />);
    expect(root.querySelector('[data-picker-search]')).toBeNull();
  });

  it('UX-15: a press on the shade outside the sheet closes it, a press inside does not', () => {
    draw(<Picker id="p" label="Chọn" value="" options={options} onChange={() => {}} />);
    root.querySelector<HTMLButtonElement>('[data-picker-open]')!.click();
    vi.spyOn(sheet(), 'getBoundingClientRect').mockReturnValue({ left: 10, right: 100, top: 10, bottom: 100 } as DOMRect);
    const press = (x: number, y: number) => sheet().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    press(50, 50);
    expect(sheet().hasAttribute('open')).toBe(true);
    press(500, 50);
    expect(sheet().hasAttribute('open')).toBe(false);
  });
});

describe('asking before a dangerous act', () => {
  const ask = (over: Partial<Parameters<typeof Question>[0]> = {}) => {
    const onYes = vi.fn(); const onNo = vi.fn();
    draw(<Question title="Xóa?" thing={<b>Thứ này</b>} effect="Không lấy lại được." act="Xóa hẳn" danger onYes={onYes} onNo={onNo} {...over} />);
    return { onYes, onNo };
  };
  const dialog = () => root.querySelector<HTMLDialogElement>('dialog[data-question]')!;

  it('UX-10: has the one shape: the question, the thing, what happens, a button named for the act, and the way out under it', () => {
    ask();
    expect(text(root.querySelector('#question-title')!)).toBe('Xóa?');
    expect(text(root.querySelector('[data-question-thing]')!)).toBe('Thứ này');
    expect(text(root.querySelector('#question-effect')!)).toBe('Không lấy lại được.');
    expect(text(root.querySelector('[data-question-yes]')!)).toBe('Xóa hẳn');
    expect(root.querySelector('[data-question-yes]')!.classList.contains('danger')).toBe(true);
    expect(text(root.querySelector('[data-question-no]')!)).toBe(say.common.no);
    expect(dialog().getAttribute('aria-labelledby')).toBe('question-title');
    expect(dialog().getAttribute('aria-describedby')).toBe('question-effect');
  });

  it('UX-10: a question that is not dangerous has no red button, and the way out can be named', () => {
    ask({ danger: false, stay: 'Ở lại' });
    expect(root.querySelector('[data-question-yes]')!.classList.contains('danger')).toBe(false);
    expect(text(root.querySelector('[data-question-no]')!)).toBe('Ở lại');
  });

  // no requirement: how the page redraws
  it('it opens as a modal once when drawn, and drawing it again does not open it twice', () => {
    const show = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: show, configurable: true });
    onTestFinished(() => { delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal; });
    ask();
    expect(show).toHaveBeenCalledTimes(1);
    ask({ busy: true });
    expect(show).toHaveBeenCalledTimes(2);
    render(<Question title="Xóa?" thing="x" effect="y" act="z" onYes={() => {}} onNo={() => {}} />, root);
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('UX-15: a question closed by Escape or a tap outside does not do the act', () => {
    const { onYes, onNo } = ask();
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    vi.spyOn(dialog(), 'getBoundingClientRect').mockReturnValue({ left: 10, right: 100, top: 10, bottom: 100 } as DOMRect);
    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 500, clientY: 500 }));
    expect(onNo).toHaveBeenCalledTimes(2);
    expect(onYes).not.toHaveBeenCalled();
  });

  it('UX-10: the yes button does the act, the other and Escape and the shade and the close event take it back, and while it is busy the button is off', () => {
    const { onYes, onNo } = ask();
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    expect(onYes).toHaveBeenCalledTimes(1);
    expect(onNo).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-question-no]')!.click();
    expect(onNo).toHaveBeenCalledTimes(1);
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    dialog().dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(onNo).toHaveBeenCalledTimes(2);
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onNo).toHaveBeenCalledTimes(2);
    dialog().dispatchEvent(new Event('close'));
    expect(onNo).toHaveBeenCalledTimes(3);
    ask({ busy: true });
    expect(root.querySelector<HTMLButtonElement>('[data-question-yes]')!.disabled).toBe(true);
  });
});

describe('the foot, the bar and the faces', () => {
  it('CON-8: the three places are one nav, the open one lit by a pill, Contacts with its count, and Chats can take the tap', () => {
    const onChats = vi.fn((e: MouseEvent) => e.preventDefault());
    draw(<TabBar active="contacts" badge={<span class="badge">3</span>} onChats={onChats} />);
    const tab = (t: string) => root.querySelector(`[data-tab="${t}"]`)!;
    expect(tab('contacts').getAttribute('aria-current')).toBe('page');
    expect(tab('chats').hasAttribute('aria-current')).toBe(false);
    expect(tab('settings').hasAttribute('aria-current')).toBe(false);
    expect(tab('contacts').querySelector('.pill')).not.toBeNull();
    expect(tab('chats').querySelector('.pill')).toBeNull();
    expect(text(tab('contacts').querySelector('.badge')!)).toBe('3');
    expect(tab('chats').querySelector('.badge')).toBeNull();
    expect([...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/', '/friends', '/settings']);
    tab('chats').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onChats).toHaveBeenCalledTimes(1);
    tab('settings').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onChats).toHaveBeenCalledTimes(1);
    draw(<TabBar active="chats" />);
    expect(root.querySelector('.badge')).toBeNull();
  });

  // no requirement: layout and look, from design/design-notes.md
  it('a bar has its title, a way back only when given one, and what else is put in it', () => {
    draw(<AppBar title="Cài đặt" />);
    expect(text(root.querySelector('h1')!)).toBe('Cài đặt');
    expect(root.querySelector('a.ib')).toBeNull();
    const onBack = vi.fn();
    draw(<AppBar title="Cài đặt" back="/x" onBack={onBack} actions={<button class="extra" type="button">+</button>} />);
    expect(root.querySelector('a.ib')!.getAttribute('href')).toBe('/x');
    expect(root.querySelector('a.ib')!.getAttribute('aria-label')).toBe(say.common.back);
    root.querySelector<HTMLElement>('a.ib')!.click();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.extra')).not.toBeNull();
  });

  // no requirement: layout and look, from design/design-notes.md
  it('a face is the letters of the name in the colour of the name, or the picture; small and big are marked', () => {
    draw(<Avatar name="Lan Anh" />);
    const av = root.querySelector('.av')!;
    expect(av.classList.contains(`a${avatarTone('Lan Anh')}`)).toBe(true);
    expect(av.textContent).toBe('LA');
    expect(av.classList.contains('has-pic')).toBe(false);
    expect(av.classList.contains('sm')).toBe(false);
    expect(av.classList.contains('xl')).toBe(false);
    draw(<Avatar name="Lan Anh" small big picture="pic1" />);
    const pic = root.querySelector('.av')!;
    expect(pic.classList.contains('sm') && pic.classList.contains('xl') && pic.classList.contains('has-pic')).toBe(true);
    expect(pic.querySelector('img')!.getAttribute('src')).toContain('pic1');
    expect(pic.textContent).toBe('');
    draw(<Avatar name="Lan Anh" picture="pic1" large />);
    expect(root.querySelector('img')!.getAttribute('src')).toContain('large');
  });

  it('MED-13: a cover is the picture at the size the server says, or a plain band of that shape', () => {
    draw(<CoverStrip cover="cv1" />);
    const img = root.querySelector('img.pf-cover')!;
    expect(img.getAttribute('src')).toBe('/api/covers/cv1');
    expect(img.getAttribute('width')).toBe('1600');
    expect(img.getAttribute('height')).toBe('600');
    draw(<CoverStrip cover={null} />);
    expect(root.querySelector('svg.pf-cover')!.getAttribute('viewBox')).toBe('0 0 1600 600');
    draw(<CoverStrip />);
    expect(root.querySelector('img')).toBeNull();
  });
});

describe('the look picker', () => {
  const picker = (over: Record<string, unknown> = {}) => {
    const calls = { tab: vi.fn(), palette: vi.fn(), pattern: vi.fn() };
    draw(<LookPicker tab="colour" palette={PALETTES[0]} pattern={PATTERNS[0]} each={false} disabled={false} onTab={calls.tab} onPalette={calls.palette} onPattern={calls.pattern} {...(over as object)} />);
    return calls;
  };
  const pal = PALETTES[1]!;
  const pat = PATTERNS[1]!;

  it('SET-4: the colour tab has every pair, the chosen one on, and passes the one tapped; the tab says which is open', () => {
    const c = picker({ palette: pal });
    expect(root.querySelectorAll('input[name="look-palette"]')).toHaveLength(PALETTES.length);
    expect(root.querySelector<HTMLInputElement>(`input[name="look-palette"][value="${pal}"]`)!.checked).toBe(true);
    expect(root.querySelector('[data-look-tab="colour"]')!.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[data-look-tab="pattern"]')!.getAttribute('aria-selected')).toBe('false');
    root.querySelector<HTMLInputElement>(`input[name="look-palette"][value="${PALETTES[2]}"]`)!.click();
    expect(c.palette).toHaveBeenCalledWith(PALETTES[2]);
    root.querySelector<HTMLElement>('[data-look-tab="pattern"]')!.click();
    expect(c.tab).toHaveBeenCalledWith('pattern');
  });

  it('SET-7: "each person\'s own" is offered only when asked for, in both tabs, and passes null', () => {
    let c = picker({ palette: null, each: true, eachLabel: 'Riêng mỗi người' });
    const each = root.querySelector<HTMLInputElement>('input[name="look-palette"][value=""]')!;
    expect(each.checked).toBe(true);
    expect(text(each.closest('label')!)).toBe('Riêng mỗi người');
    root.querySelector<HTMLInputElement>(`input[name="look-palette"][value="${pal}"]`)!.click();
    each.click();
    expect(c.palette).toHaveBeenLastCalledWith(null);
    picker({ each: false });
    expect(root.querySelector('input[name="look-palette"][value=""]')).toBeNull();
    c = picker({ tab: 'pattern', pattern: null, each: true });
    expect(root.querySelectorAll('input[name="look-pattern"]')).toHaveLength(PATTERNS.length + 1);
    expect(root.querySelector<HTMLInputElement>('input[name="look-pattern"][value=""]')!.checked).toBe(true);
    root.querySelector<HTMLInputElement>(`input[name="look-pattern"][value="${PATTERNS[0]}"]`)!.click();
    root.querySelector<HTMLInputElement>('input[name="look-pattern"][value=""]')!.click();
    expect(c.pattern).toHaveBeenLastCalledWith(null);
    picker({ tab: 'pattern', each: false });
    expect(root.querySelectorAll('input[name="look-pattern"]')).toHaveLength(PATTERNS.length);
  });

  it('SET-4: the pattern tab passes the tile tapped, and the choices are off while disabled', () => {
    const c = picker({ tab: 'pattern', pattern: pat });
    expect(root.querySelector<HTMLInputElement>(`input[name="look-pattern"][value="${pat}"]`)!.checked).toBe(true);
    root.querySelector<HTMLInputElement>(`input[name="look-pattern"][value="${PATTERNS[2]}"]`)!.click();
    expect(c.pattern).toHaveBeenCalledWith(PATTERNS[2]);
    picker({ disabled: true });
    expect([...root.querySelectorAll<HTMLInputElement>('input[name="look-palette"]')].every((i) => i.disabled)).toBe(true);
    picker({ tab: 'pattern', disabled: true });
    expect([...root.querySelectorAll<HTMLInputElement>('input[name="look-pattern"]')].every((i) => i.disabled)).toBe(true);
  });

  it('SET-4: the caption names the colour and the background, once when they are one name, and each-own when null', () => {
    picker({ palette: pal, pattern: pat });
    expect(text(root.querySelector('[data-look-caption]')!)).toBe(`${say.settings.palettes[pal]} · ${say.settings.patterns[pat]}`);
    picker({ palette: null, pattern: null, each: true, eachLabel: 'Riêng' });
    expect(text(root.querySelector('[data-look-caption]')!)).toBe('Riêng');
    picker({ palette: null, pattern: pat, each: true, eachLabel: 'Riêng' });
    expect(text(root.querySelector('[data-look-caption]')!)).toBe(`Riêng · ${say.settings.patterns[pat]}`);
    picker({ palette: pal, pattern: null, each: true });
    expect(text(root.querySelector('[data-look-caption]')!)).toContain(say.chat.lookEach);
  });
});
