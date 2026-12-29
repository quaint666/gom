import { useSignal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import type { Api, CustomPack, Failure } from '../api.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { stickerUrl } from '../stickers.js';
import { useOnce } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { ErrorBox, Question } from '../view/ui.js';

/**
 * "Nhãn dán của tôi": the packs you made, the ones you saved and the standard ones you hid; making a pack from your own pictures, adding to
 * one, taking a picture out, deleting it (asked first). A picture goes up as it is (no cropping): the server makes the small WebP, keeping its
 * shape and see-through parts, and keeps a moving GIF or WebP as sent. `?pack=` opens one pack at once (from the panel's "Sửa").
 */

interface Draft { id: string | null; name: string; stickers: { id: string; code: string }[] }
type Options = { pack: string | null; changed: () => void };

/** What the two views and their acts share. Each is a signal: an act that has waited for the server reads it as it is now. */
function usePacks(api: Api, o: Options) {
  const packs = useSignal<CustomPack[]>([]);
  const draft = useSignal<Draft | null>(null);
  /** A failure from the server, or a sentence of the page's own ("name it first"). */
  const error = useSignal<Failure | string | null>(null);
  const busy = useSignal(false);
  const asking = useSignal(false);
  const loaded = useSignal(false);
  /** The acts under way, by name: a second tap on one in the same instant is dropped. */
  const underWay = useRef(new Set<string>());

  const once = async (name: string, act: () => Promise<void>): Promise<void> => {
    if (underWay.current.has(name)) return;
    underWay.current.add(name);
    try { await act(); } finally { underWay.current.delete(name); }
  };

  const load = async (): Promise<void> => {
    const result = await api.stickerPacks();
    if (result.ok) packs.value = result.data; else error.value = result;
    loaded.value = true;
  };

  const begin = (p: CustomPack | null): void => {
    error.value = null;
    draft.value = p === null ? { id: null, name: '', stickers: [] } : { id: p.id, name: p.name, stickers: [...p.stickers] };
  };

  /** The pack exists on the server before a picture goes to it: made when the first one is added, or when the name is kept. */
  const ensure = async (): Promise<string | null> => {
    const d = draft.value;
    if (d === null) return null;
    if (d.id !== null) return d.id;
    if (d.name.trim() === '') { error.value = say.stickers.nameFirst; return null; }
    const made = await api.createStickerPack(d.name);
    if (!made.ok) { error.value = made; return null; }
    if (draft.value !== null) draft.value = { ...draft.value, id: made.data.id };
    return made.data.id;
  };

  const addFiles = (files: File[]) => once('add', async () => {
    if (draft.value === null || files.length === 0) return;
    error.value = null;
    const id = await ensure();
    if (id === null) return;
    busy.value = true;
    for (const file of files) {
      if (draft.value?.id !== id) break;   // left the pack meanwhile
      // Said at once, and nothing of it sent.
      if (file.size > limits().stickerBytes) { error.value ??= { ok: false, status: 413, error: 'sticker_too_large' }; continue; }
      const result = await api.addSticker(id, file);
      if (!result.ok) { error.value ??= result; if (result.error === 'pack_full') break; continue; }
      const now: Draft | null = draft.value;
      if (now?.id === id) draft.value = { ...now, stickers: [...now.stickers, result.data] };
    }
    busy.value = false;
  });

  const removeOne = (sticker: string) => once(`remove ${sticker}`, async () => {
    const result = await api.deleteSticker(sticker);
    if (!result.ok) { error.value = result; return; }
    const d = draft.value;
    if (d !== null) draft.value = { ...d, stickers: d.stickers.filter((s) => s.id !== sticker) };
  });

  /** Done (or back): the name is kept if it changed, and the list shows again. */
  const finish = () => once('finish', async () => {
    const d = draft.value;
    if (d === null) return;
    error.value = null;
    if (d.id === null && d.name.trim() === '' && d.stickers.length === 0) { draft.value = null; return; }
    const id = await ensure();
    if (id === null) return;
    const before = packs.value.find((p) => p.id === id)?.name;
    const name = draft.value?.name ?? d.name;
    if (before !== undefined && before !== name.trim()) {
      const renamed = await api.renameStickerPack(id, name);
      if (!renamed.ok) { error.value = renamed; return; }
    }
    draft.value = null;
    await load();
    o.changed();
  });

  const deletePack = () => once('delete', async () => {
    const id = draft.value?.id;
    if (id === null || id === undefined) return;
    busy.value = true;
    const result = await api.deleteStickerPack(id);
    busy.value = false; asking.value = false;
    if (!result.ok) { error.value = result; return; }
    draft.value = null;
    await load();
    o.changed();
  });

  const change = (name: string, act: () => Promise<{ ok: true } | Failure>) => once(name, async () => {
    const result = await act();
    if (!result.ok) error.value = result;
    await load();
    o.changed();
  });

  useOnce(() => {
    void load().then(() => {
      const wanted = o.pack === null ? undefined : packs.value.find((p) => p.id === o.pack && p.mine);
      if (wanted !== undefined) begin(wanted);
    });
  });

  return { api, packs, draft, error, busy, asking, loaded, begin, addFiles, removeOne, finish, deletePack, change };
}

type Packs = ReturnType<typeof usePacks>;

const PackRow = ({ p, by, children }: { p: CustomPack; by?: boolean; children: ComponentChildren }) => (
  <li class="li pack-row" data-pack-row={p.id}>
    {p.stickers[0] === undefined ? <span class="pack-face" /> : <img class="pack-face" src={stickerUrl(p.stickers[0].code)} alt="" width="40" height="40" />}
    <div class="t"><b>{p.name}</b><small>{by ? say.stickers.byMaker(p.maker ?? '…', p.stickers.length) : say.stickers.count(p.stickers.length)}</small></div>
    {children}
  </li>
);

function PackList({ s }: { s: Packs }) {
  const all = s.packs.value;
  const mine = all.filter((p) => p.mine);
  const saved = all.filter((p) => p.saved && !p.mine);
  const hidden = all.filter((p) => p.standard && p.hidden && !p.mine);
  const room = limits().stickerPacksPerPerson - mine.length;
  if (mine.length === 0 && saved.length === 0 && hidden.length === 0) return (
    <div class="empty" data-no-packs=""><b>{say.stickers.noneTitle}</b><p class="hint">{say.stickers.noneBody}</p>
      <button class="btn" type="button" data-new-pack="" onClick={() => s.begin(null)}>{say.stickers.makeNew}</button></div>
  );
  return (
    <>
      <h2 class="section">{say.stickers.mineHeading}</h2>
      {mine.length === 0 ? null : <ul class="list" data-my-packs="">{mine.map((p) => (
        <PackRow key={p.id} p={p}><button class="ib" type="button" data-edit-pack={p.id} aria-label={say.stickers.packOpen(p.name)} onClick={() => s.begin(p)}>{icons.chevron()}</button></PackRow>))}</ul>}
      <button class="btn" type="button" data-new-pack="" disabled={room <= 0} onClick={() => s.begin(null)}>{say.stickers.makeNew}</button>
      <p class="hint" data-can-make="">{say.stickers.canMake(Math.max(0, room))}</p>
      {saved.length === 0 ? null : (
        <>
          <h2 class="section">{say.stickers.savedHeading}</h2>
          <ul class="list" data-saved-packs="">{saved.map((p) => (
            <PackRow key={p.id} p={p} by><button class="btn secondary small" type="button" data-unsave={p.id} onClick={() => void s.change(`unsave ${p.id}`, () => s.api.unsaveStickerPack(p.id))}>{say.stickers.unsave}</button></PackRow>))}</ul>
        </>)}
      {hidden.length === 0 ? null : (
        <>
          <h2 class="section">{say.stickers.hiddenHeading}</h2>
          <ul class="list" data-hidden-packs="">{hidden.map((p) => (
            <PackRow key={p.id} p={p} by><button class="btn secondary small" type="button" data-show={p.id} onClick={() => void s.change(`show ${p.id}`, () => s.api.showStickerPack(p.id))}>{say.stickers.showAgain}</button></PackRow>))}</ul>
        </>)}
    </>
  );
}

function PackEditor({ s, d }: { s: Packs; d: Draft }) {
  const max = limits().stickersPerPack;
  const busy = s.busy.value;
  return (
    <>
      <div class="gsub"><button class="ib" type="button" data-back-list="" aria-label={say.stickers.back} onClick={() => void s.finish()}>{icons.back()}</button><b>{d.id === null ? say.stickers.newTitle : d.name}</b></div>
      <div class="field"><label for="pack-name">{say.stickers.nameLabel}</label>
        <div class="input"><input id="pack-name" name="pack-name" type="text" maxlength={limits().stickerPackChars} autocomplete="off" value={d.name}
          onInput={(e) => { s.draft.value = { ...d, name: e.currentTarget.value }; }} /></div></div>
      <h2 class="section">{say.stickers.stickersCount(d.stickers.length, max)}</h2>
      <div class="stk-grid" data-pack-grid="">
        {d.stickers.map((k) => (
          <div key={k.id} class="stk-own" data-pack-sticker={k.id}><img src={stickerUrl(k.code)} alt="" width="44" height="44" loading="lazy" draggable={false} />
            <button class="tray-x" type="button" data-remove-sticker="" aria-label={say.stickers.removeOne} onClick={() => void s.removeOne(k.id)}>{icons.close()}</button></div>))}
        {d.stickers.length >= max ? null : (
          <label key="add" class={`addtile ${busy ? 'busy' : ''}`} data-add-stickers="">{icons.plus()}<span>{say.stickers.addPictures}</span>
            <input class="file-input" type="file" accept="image/png,image/webp,image/jpeg,image/gif" multiple disabled={busy}
              onChange={(e) => { const input = e.currentTarget; const files = [...input.files ?? []]; input.value = ''; void s.addFiles(files); }} /></label>)}
      </div>
      <ErrorLine error={s.error} />
      <p class="hint" data-pack-told="">{say.stickers.told}</p>
      <button class="btn" type="button" data-pack-done="" disabled={busy} onClick={() => void s.finish()}>{say.stickers.done}</button>
      {d.id === null ? null : <button class="btn danger ask" type="button" data-delete-pack="" onClick={() => { s.asking.value = true; }}>{say.stickers.deletePack}</button>}
    </>
  );
}

function ErrorLine({ error }: { error: Signal<Failure | string | null> }) {
  const e = error.value;
  return typeof e === 'string' ? <p class="hint" role="alert" data-name-first="">{e}</p> : <ErrorBox failure={e} />;
}

function MyStickers({ api, o }: { api: Api; o: Options }) {
  const s = usePacks(api, o);
  const d = s.draft.value;
  return (
    <>
      <div class="my-stickers" data-my-stickers="">
        {d === null ? <ErrorLine error={s.error} /> : null}
        {!s.loaded.value ? null : d === null ? <PackList s={s} /> : <PackEditor s={s} d={d} />}
      </div>
      {d === null || d.id === null || !s.asking.value ? null : (
        <Question title={say.stickers.deleteTitle(d.name)} thing={<><b>{d.name}</b><small>{say.stickers.count(d.stickers.length)}</small></>} effect={say.stickers.deleteEffect}
          act={say.stickers.deleteAct} danger busy={s.busy.value} onYes={() => void s.deletePack()} onNo={() => { s.asking.value = false; }} />)}
    </>
  );
}

export function mountMyStickers(root: HTMLElement, api: Api, o: Options): void {
  mountView(root, <MyStickers api={api} o={o} />);
}
