import { useRef } from 'preact/hooks';
import * as icons from '../view/icons.js';
import { say } from '../say.js';
import { stickerUrl } from '../stickers.js';
import { ErrorBox } from '../view/ui.js';
import { useOwner } from './store.js';

/** Every pack in Gom, folded away until asked for. The owner's own can be made standard (in everyone's picker); another person's can only be looked at or removed. Who saved or sent a pack is not shown, and not known here. */
export function PacksPart() {
  const { store, do: d } = useOwner();
  /** The packs opened (each is folded away until asked for, so many packs are a short list). */
  const openPacks = useRef(new Set<string>());
  const packs = store.packs.value;
  return (
    <>
      <p class="hint">{say.owner.stickersNote}</p>
      <ErrorBox failure={store.packError.value} />
      {packs.length === 0 ? <p class="hint" data-no-packs="">{say.owner.noPacks}</p> : packs.map((p) => {
        const ownerMade = p.makerGomId === null || p.makerGomId === store.ownGomId.value;
        return (
          <details key={p.id} class="card pack" data-pack={p.id} open={openPacks.current.has(p.id)}
            onToggle={(e) => { const el = e.currentTarget; if (el.open) openPacks.current.add(p.id); else openPacks.current.delete(p.id); }}>
            <summary class="pack-head"><span class="t"><b>{p.name}</b><small data-pack-line="">{say.owner.packLine(p.maker ?? store.ownName.value, p.count, p.standard)}</small></span>{icons.chevron()}</summary>
            {ownerMade ? (
              <>
                <div class="pick" data-pack-standard=""><input type="checkbox" id={`std-${p.id}`} checked={p.standard} onChange={(e) => void d.setStandard(p.id, e.currentTarget.checked)} />
                  <label for={`std-${p.id}`}>{say.owner.standardLabel}</label></div>
                <p class="hint">{say.owner.standardHint}</p>
              </>) : null}
            {p.stickers.length === 0 ? null : <div class="stk-grid">{p.stickers.map((s) => (
              <div key={s.id} class="stk-own" data-pack-sticker={s.id}><img src={stickerUrl(s.code)} alt="" width="44" height="44" loading="lazy" draggable={false} /></div>))}</div>}
            {ownerMade ? null : <button class="btn small danger ask" type="button" data-wipe-pack="" onClick={() => { store.asking.value = { kind: 'wipe', id: p.id, busy: false }; }}>{say.owner.wipePack}</button>}
          </details>);
      })}
    </>
  );
}
