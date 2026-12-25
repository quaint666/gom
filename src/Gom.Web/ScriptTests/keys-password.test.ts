import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi, type Api } from '../Scripts/api.js';
import { say } from '../Scripts/say.js';
import { errorText } from '../Scripts/text.js';

const written = Array(16).fill('7KQ2').join('-');
let shipped = '';
beforeEach(() => {
  shipped = document.body.dataset['limits']!;
  document.body.dataset['limits'] = JSON.stringify({ ...JSON.parse(shipped) as object, encryption: true });
});
afterEach(() => { document.body.dataset['limits'] = shipped; });

const noKeys = { replaces: '', accountKey: '', wrappedKey: '', data: '', encryptionKey: '', encryptionCertificate: '', device: { id: '', publicKey: '', certificate: '', keyPackage: '' }, keys: [], unreadable: [], pins: [] };
const forms: [string, (api: Api, password: string) => Promise<unknown>][] = [
  ['sign-in', (api, p) => api.signIn('mom', p)],
  ['join by invite', (api, p) => api.join('t', { gomId: 'mom', displayName: 'Mẹ', password: p, acceptTerms: true, acceptTransfer: true, termsVersion: '2026-12-24' })],
  ['reset', (api, p) => api.reset('t', p)],
  ['ask to join', (api, p) => api.signUp({ gomId: 'mom', displayName: 'Mẹ', password: p, note: 'hi', acceptTerms: true, acceptTransfer: true, termsVersion: '2026-12-24' })],
  ['change password, the current one', (api, p) => api.changePassword(p, 'a new long password')],
  ['change password, the new one', (api, p) => api.changePassword('the old long password', p)],
  ['end a session', (api, p) => api.endSession('s', p)],
  ['not me', (api, p) => api.notMe('n', p)],
  ['reopen sign-in', (api, p) => api.reopenSignIn(p)],
  ['two-step on', (api, p) => api.twoStepOn('k', '000000', p)],
  ['two-step off', (api, p) => api.twoStepOff('000000', p)],
  ['backup code', (api, p) => api.newBackupCode('000000', p)],
  ['delete account', (api, p) => api.deleteAccount('mom', p)],
  ['start over', (api, p) => api.startOverKeys({ password: p, replaces: null, accountKey: '', wrappedKey: '', data: '', device: { id: '', publicKey: '', certificate: '' } })],
  ['new recovery key', (api, p) => api.newBackup({ password: p, accountKey: '', wrappedKey: '', data: '', version: 1 })],
  ['replace the keys, the password now', (api, p) => api.replaceKeys({ password: p, newPassword: 'x', ...noKeys })],
  ['replace the keys, the new password', (api, p) => api.replaceKeys({ password: 'x', newPassword: p, ...noKeys })],
];

describe('a recovery key where a password belongs', () => {
  const sent = () => vi.fn(async () => new Response(null, { status: 204 }));

  it.each(forms)('E2E-18: is not sent from %s, and is said to be the recovery key', async (_, submit) => {
    const fetchFn = sent();
    const result = await submit(createApi(fetchFn as unknown as typeof fetch), written);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(errorText(result as Parameters<typeof errorText>[0])).toBe(say.keys.notPassword);
  });

  it.each([
    ['64 letters and digits of a passphrase', 'correcthorsebatterystaplecorrecthorsebatterystaplecorrecthorseab'],
    ['the same groups in small letters', written.toLowerCase()],
    ['the characters with no dashes', written.replaceAll('-', '')],
  ])('E2E-18: a password that only looks like one is sent: %s', async (_, password) => {
    const fetchFn = sent();
    await createApi(fetchFn as unknown as typeof fetch).signIn('mom', password);
    expect(fetchFn).toHaveBeenCalled();
  });

  it('E2E-12: with encryption off nothing is held back', async () => {
    document.body.dataset['limits'] = shipped;
    const fetchFn = sent();
    await createApi(fetchFn as unknown as typeof fetch).signIn('mom', written);
    expect(fetchFn).toHaveBeenCalled();
  });
});
