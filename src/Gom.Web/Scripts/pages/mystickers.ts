import { html, nothing, render } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Api, CustomPack, Failure } from '../api.js';
import { chooseCrop, type Crop } from '../crop.js';
import * as icons from '../icons.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { stickerUrl } from '../stickers.js';
import { errorBox, question, showQuestions } from '../ui.js';

/**
 * "Nhãn dán của tôi": the packs you made, the ones you saved and the standard ones you hid; making a pack from your own pictures, adding to
 * one, taking a picture out, deleting it (asked first). A still picture is cropped first (a square, as for a profile picture) and sent as a
 * PNG; a moving GIF goes as it is. The server makes the small WebP. `edit` opens one pack at once (from the panel's "Sửa", `?pack=`).
 */

/** The part of a picture a crop chose, as a PNG (the picture upright, so a phone's turned photos are right). */
export async function croppedPng(file: File, crop: Crop): Promise<Blob | null> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (bitmap === null) return null;
  const side = Math.max(1, Math.round(crop.size * Math.min(bitmap.width, bitmap.height)));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(side, 1024);
  canvas.getContext('2d')?.drawImage(bitmap, crop.x * bitmap.width, crop.y * bitmap.height, side, side, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

interface Draft { id: string | null; name: string; stickers: { id: string; code: string }[] }

export function mountMyStickers(root: HTMLElement, api: Api, o: { pack: string | null; changed: () => void }): void {
  let packs: CustomPack[] = [];
  let draft: Draft | null = null;
  let error: Failure | string | null = null;
  let busy = false;
  let asking = false;
  let loaded = false;

  const row = (p: CustomPack, after: unknown, by = false) => html`
    <li class="li pack-row" data-pack-row=${p.id}>
      ${p.stickers[0] === undefined ? html`<span class="pack-face"></span>` : html`<img class="pack-face" src=${stickerUrl(p.stickers[0].code)} alt="" width="40" height="40">`}
      <div class="t"><b>${p.name}</b><small>${by ? say.stickers.byMaker(p.maker ?? '…', p.stickers.length) : say.stickers.count(p.stickers.length)}</small></div>${after}</li>`;

  const listView = () => {
    const mine = packs.filter((p) => p.mine);
    const saved = packs.filter((p) => p.saved && !p.mine);
    const hidden = packs.filter((p) => p.standard && p.hidden && !p.mine);
    const room = limits().stickerPacksPerPerson - mine.length;
    if (mine.length === 0 && saved.length === 0 && hidden.length === 0) return html`
      <div class="empty" data-no-packs><b>${say.stickers.noneTitle}</b><p class="hint">${say.stickers.noneBody}</p>
        <button class="btn" type="button" data-new-pack @click=${() => begin(null)}>${say.stickers.makeNew}</button></div>`;
    return html`
      <h2 class="section">${say.stickers.mineHeading}</h2>
      ${mine.length === 0 ? nothing : html`<ul class="list" data-my-packs>${mine.map((p) => row(p, html`<button class="ib" type="button" data-edit-pack=${p.id} aria-label=${say.stickers.packOpen(p.name)} @click=${() => begin(p)}>${icons.chevron()}</button>`))}</ul>`}
      <button class="btn" type="button" data-new-pack ?disabled=${room <= 0} @click=${() => begin(null)}>${say.stickers.makeNew}</button>
      <p class="hint" data-can-make>${say.stickers.canMake(Math.max(0, room))}</p>
      ${saved.length === 0 ? nothing : html`<h2 class="section">${say.stickers.savedHeading}</h2>
        <ul class="list" data-saved-packs>${saved.map((p) => row(p, html`<button class="btn secondary small" type="button" data-unsave=${p.id} @click=${() => void change(() => api.unsaveStickerPack(p.id))}>${say.stickers.unsave}</button>`, true))}</ul>`}
      ${hidden.length === 0 ? nothing : html`<h2 class="section">${say.stickers.hiddenHeading}</h2>
        <ul class="list" data-hidden-packs>${hidden.map((p) => row(p, html`<button class="btn secondary small" type="button" data-show=${p.id} @click=${() => void change(() => api.showStickerPack(p.id))}>${say.stickers.showAgain}</button>`, true))}</ul>`}`;
  };

  const editView = (d: Draft) => {
    const max = limits().stickersPerPack;
    return html`
      <div class="gsub"><button class="ib" type="button" data-back-list aria-label=${say.stickers.back} @click=${() => void finish()}>${icons.back()}</button><b>${d.id === null ? say.stickers.newTitle : d.name}</b></div>
      <div class="field"><label for="pack-name">${say.stickers.nameLabel}</label>
        <div class="input"><input id="pack-name" name="pack-name" type="text" maxlength=${limits().stickerPackChars} autocomplete="off" .value=${live(d.name)}
          @input=${(e: Event) => { d.name = (e.target as HTMLInputElement).value; }}></div></div>
      <h2 class="section">${say.stickers.stickersCount(d.stickers.length, max)}</h2>
      <div class="stk-grid" data-pack-grid>${d.stickers.map((s) => html`
        <div class="stk-own" data-pack-sticker=${s.id}><img src=${stickerUrl(s.code)} alt="" width="44" height="44" loading="lazy" draggable="false">
          <button class="tray-x" type="button" data-remove-sticker aria-label=${say.stickers.removeOne} @click=${() => void removeOne(s.id)}>${icons.close()}</button></div>`)}
        ${d.stickers.length >= max ? nothing : html`<label class="addtile ${busy ? 'busy' : ''}" data-add-stickers>${icons.plus()}<span>${say.stickers.addPictures}</span>
          <input class="file-input" type="file" accept="image/png,image/webp,image/jpeg,image/gif" multiple ?disabled=${busy}
            @change=${(e: Event) => { const input = e.target as HTMLInputElement; const files = [...input.files ?? []]; input.value = ''; void addFiles(files); }}></label>`}</div>
      <p class="hint" data-pack-told>${say.stickers.told}</p>
      <button class="btn" type="button" data-pack-done ?disabled=${busy} @click=${() => void finish()}>${say.stickers.done}</button>
      ${d.id === null ? nothing : html`<button class="btn danger ask" type="button" data-delete-pack @click=${() => { asking = true; update(); }}>${say.stickers.deletePack}</button>`}`;
  };

  const deleteAsk = () => draft === null || draft.id === null || !asking ? nothing : question({
    title: say.stickers.deleteTitle(draft.name), thing: html`<b>${draft.name}</b><small>${say.stickers.count(draft.stickers.length)}</small>`, effect: say.stickers.deleteEffect,
    act: say.stickers.deleteAct, danger: true, busy,
    onYes: () => void deletePack(), onNo: () => { asking = false; update(); },
  });

  const view = () => html`<div class="my-stickers" data-my-stickers>${error === null ? nothing : typeof error === 'string' ? html`<p class="hint" role="alert" data-name-first>${error}</p>` : errorBox(error)}
    ${!loaded ? nothing : draft === null ? listView() : editView(draft)}</div>${deleteAsk()}`;
  const update = () => { render(view(), root); showQuestions(root); };

  async function load(): Promise<void> {
    const result = await api.stickerPacks();
    if (result.ok) packs = result.data; else error = result;
    loaded = true;
    update();
  }

  function begin(p: CustomPack | null): void {
    error = null;
    draft = p === null ? { id: null, name: '', stickers: [] } : { id: p.id, name: p.name, stickers: [...p.stickers] };
    update();
  }

  /** The pack exists on the server before a picture goes to it: made when the first one is added, or when the name is kept. */
  async function ensure(): Promise<string | null> {
    if (draft === null) return null;
    if (draft.id !== null) return draft.id;
    if (draft.name.trim() === '') { error = say.stickers.nameFirst; update(); return null; }
    const made = await api.createStickerPack(draft.name);
    if (!made.ok) { error = made; update(); return null; }
    draft.id = made.data.id;
    return draft.id;
  }

  async function addFiles(files: File[]): Promise<void> {
    if (draft === null || busy || files.length === 0) return;
    error = null;
    const id = await ensure();
    if (id === null) return;
    busy = true; update();
    for (const file of files) {
      if (draft === null) break;
      let body: Blob | null = file;
      if (file.type !== 'image/gif') {
        const chosen = await chooseCrop(file);
        if (chosen === null) continue;
        if (chosen.crop !== undefined) body = await croppedPng(file, chosen.crop);
      }
      if (body === null) continue;
      const result = await api.addSticker(id, body);
      if (result.ok) draft.stickers.push(result.data); else { error ??= result; if (result.error === 'pack_full') break; }
      update();
    }
    busy = false;
    update();
  }

  async function removeOne(sticker: string): Promise<void> {
    const result = await api.deleteSticker(sticker);
    if (!result.ok) { error = result; update(); return; }
    if (draft !== null) draft.stickers = draft.stickers.filter((s) => s.id !== sticker);
    update();
  }

  /** Done (or back): the name is kept if it changed, and the list shows again. */
  async function finish(): Promise<void> {
    if (draft === null) return;
    error = null;
    if (draft.id === null && draft.name.trim() === '' && draft.stickers.length === 0) { draft = null; update(); return; }
    const id = await ensure();
    if (id === null) return;
    const before = packs.find((p) => p.id === id)?.name;
    if (before !== undefined && before !== draft.name.trim()) {
      const renamed = await api.renameStickerPack(id, draft.name);
      if (!renamed.ok) { error = renamed; update(); return; }
    }
    draft = null;
    await load();
    o.changed();
  }

  async function deletePack(): Promise<void> {
    if (draft === null || draft.id === null) return;
    busy = true; update();
    const result = await api.deleteStickerPack(draft.id);
    busy = false; asking = false;
    if (!result.ok) { error = result; update(); return; }
    draft = null;
    await load();
    o.changed();
  }

  async function change(act: () => Promise<{ ok: true } | Failure>): Promise<void> {
    const result = await act();
    if (!result.ok) error = result;
    await load();
    o.changed();
  }

  update();
  void load().then(() => {
    const wanted = o.pack === null ? undefined : packs.find((p) => p.id === o.pack && p.mine);
    if (wanted !== undefined) begin(wanted);
  });
}
