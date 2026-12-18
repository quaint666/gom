import { describe, expect, it } from 'vitest';
import { MAX_BODY, MAX_TITLE, notificationText } from '../src/notifytext.js';

describe('notificationText', () => {
  it('PLT-12: writes out its limits', () => {
    expect(MAX_TITLE).toBe(100);
    expect(MAX_BODY).toBe(300);
  });

  // no requirement: how a notification's words are laid out
  it('leaves plain words as they are', () => {
    expect(notificationText('Minh · Gia đình', 'ăn cơm chưa con?')).toEqual({ title: 'Minh · Gia đình', body: 'ăn cơm chưa con?' });
  });

  it('PLT-12: escapes the body\'s markup, so a message cannot make bold text or a link in a notification', () => {
    const { body } = notificationText('Minh', 'xem <i>này</i> <a href="http://evil.example/">link</a> & 5 < 6 > 3 &amp; hết');
    expect(body).toBe('xem &lt;i&gt;này&lt;/i&gt; &lt;a href="http://evil.example/"&gt;link&lt;/a&gt; &amp; 5 &lt; 6 &gt; 3 &amp;amp; hết');
    expect(body).not.toMatch(/<|>/);
  });

  it('PLT-12: keeps the title plain text on one line', () => {
    expect(notificationText('Minh <b>đậm</b>\n& Gia đình', 'x').title).toBe('Minh <b>đậm</b> & Gia đình');
  });

  it('PLT-12: takes out control characters and the marks that reorder text', () => {
    const { title, body } = notificationText('Mi\u0000nh‮', 'a\u0007b‮c⁦d\r\ne');
    expect(title).toBe('Minh');
    expect(body).toBe('abcd\ne');
  });

  // no requirement: how a notification's words are laid out
  it('keeps line breaks in the body, collapsing runs of them and of spaces', () => {
    expect(notificationText('t', 'một\n\n\n\nhai   ba\t\tbốn').body).toBe('một\nhai ba bốn');
  });

  // no requirement: how a notification's words are laid out
  it('cuts the title and the body, counting letters and not bytes', () => {
    expect([...notificationText('ê'.repeat(150), 'x').title]).toHaveLength(MAX_TITLE);
    expect(notificationText('ê'.repeat(150), 'x').title.endsWith('…')).toBe(true);
    expect([...notificationText('t', 'ô'.repeat(500)).body]).toHaveLength(MAX_BODY);
  });

  // no requirement: how a notification's words are laid out
  it('cuts before it escapes, so an escape is never cut in half and the cut is the same size', () => {
    const { body } = notificationText('t', `${'a'.repeat(298)}<<<`);
    expect(body).toBe(`${'a'.repeat(298)}&lt;…`);
  });
});
