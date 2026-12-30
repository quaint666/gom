import { useRef, useState } from 'preact/hooks';
import type { Failure, User } from '../api.js';
import { chooseCrop } from '../crop.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import { menuPoint } from '../menu.js';
import { coverUrl, viewedAvatarUrl } from '../ui.js';
import * as icons from '../view/icons.js';
import { MenuItem, RowMenu } from '../view/menu.js';
import { Avatar, CoverStrip, ErrorBox, Viewable } from '../view/ui.js';
import { showPicture } from '../zoom.js';
import { useSettings } from './context.js';

/** The file just picked, handed on; the field is emptied so the same one can be picked again. */
const picked = (take: (file: File) => void) => (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) take(file);
};

/**
 * Hồ sơ's top, laid out as others see it: the cover, the picture over it, each with a pencil (UX-42), and the name. A photo's part is chosen in a dialog before it is saved. Without uploads on the server, only the letters on a plain band.
 */
function PictureCard({ u }: { u: User }) {
  const { api, store, busy, start, stop, signIn } = useSettings();
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState<Failure | null>(null);

  /** What every change of a picture does with the answer: the new person on success, a sign-in or a sentence otherwise. */
  const finish = (result: { ok: true; data: unknown } | { ok: false; error: string } & Parameters<typeof errorText>[0], change: Partial<User>, said: string): void => {
    // Signed out meanwhile: the forms stay off while the page goes to sign-in.
    if (!result.ok && result.error === 'unauthorized') { signIn(); return; }
    stop();
    if (result.ok) { store.user.value = { ...store.user.value!, ...change }; setStatus(said); }
    else { setStatus(''); setFailed(result as Failure); }
  };

  const [menu, setMenu] = useState<{ kind: 'avatar' | 'cover'; at: { x: number; y: number } } | null>(null);
  const avatarFile = useRef<HTMLInputElement>(null);
  const coverFile = useRef<HTMLInputElement>(null);
  const file = (kind: 'avatar' | 'cover') => (kind === 'cover' ? coverFile : avatarFile).current;
  const words = {
    avatar: { pencil: u.avatar ? say.settings.changePicture : say.settings.choosePicture, view: say.chat.viewAvatar, remove: say.settings.removePicture },
    cover: { pencil: u.cover ? say.settings.changeCover : say.settings.addCover, view: say.chat.viewCover, remove: say.settings.removeCover },
  };

  /** The one control on a picture: with one there it asks what to do, else there is only choosing. */
  const pencil = (kind: 'avatar' | 'cover') => (
    <button class={`me-cam ${kind === 'cover' ? 'pf-coveredit' : ''}`} type="button" {...{ [`data-${kind}-pick`]: '' }} disabled={busy}
      aria-label={words[kind].pencil} title={words[kind].pencil} aria-haspopup={u[kind] ? 'menu' : undefined}
      onClick={(e) => { if (u[kind]) setMenu({ kind, at: menuPoint(e) }); else file(kind)?.click(); }}>{icons.pencil()}</button>
  );

  const menuView = () => {
    if (menu === null) return null;
    const { kind, at } = menu;
    const run = (act: () => void) => () => { setMenu(null); act(); };
    return (
      <RowMenu label={words[kind].pencil} at={at} onClose={() => setMenu(null)}>
        <MenuItem attr={`${kind}-choose`} icon={icons.camera()} label={words[kind].pencil} run={run(() => file(kind)?.click())} />
        <MenuItem attr={`${kind}-view`} icon={icons.eye()} label={words[kind].view}
          run={run(() => showPicture({ src: kind === 'cover' ? coverUrl(u.cover!) : viewedAvatarUrl(u.avatar!), name: u.displayName }))} />
        <MenuItem attr={`${kind}-remove`} icon={icons.trash()} label={words[kind].remove} danger run={run(() => void remove(kind))} />
      </RowMenu>
    );
  };

  async function choose(file: File, kind: 'avatar' | 'cover'): Promise<void> {
    setStatus(''); setFailed(null);
    // The largest a picture may be; said before it is cut, and nothing of it sent. A moving one has less, which the server says.
    if (file.size > limits().imageBytes) { setFailed({ ok: false, status: 413, error: 'picture_too_large' }); return; }
    const chosen = await (kind === 'cover' ? chooseCrop(file, 'cover') : chooseCrop(file));
    if (chosen === null || !start()) return;
    setStatus(say.settings.saving);
    if (kind === 'cover') { const r = await api.setCover(file, chosen.crop); finish(r, r.ok ? { cover: r.data.cover } : {}, say.settings.pictureSaved); }
    else { const r = await api.setAvatar(file, chosen.crop); finish(r, r.ok ? { avatar: r.data.avatar } : {}, say.settings.pictureSaved); }
  }

  async function remove(kind: 'avatar' | 'cover'): Promise<void> {
    if (!start()) return;
    setFailed(null);
    const r = await (kind === 'cover' ? api.removeCover() : api.removeAvatar());
    finish(r, kind === 'cover' ? { cover: null } : { avatar: null }, say.settings.pictureRemoved);
  }

  return (
    <div class="me" data-avatar="">
      <div class="pf-coverbox">{u.cover
        ? <Viewable mark="view-cover" label={say.chat.viewCover} src={coverUrl(u.cover)} name={u.displayName} wide><CoverStrip cover={u.cover} /></Viewable>
        : <CoverStrip cover={null} />}
        {pencil('cover')}
        <input ref={coverFile} class="file-input" id="cover-file" type="file" accept="image/jpeg,image/png,image/webp" data-cover-file="" disabled={busy} tabIndex={-1}
          onChange={picked((file) => void choose(file, 'cover'))} />
      </div>
      <div class="pf-who">
        <div class="me-pic">{u.avatar
          ? <Viewable mark="view-picture" label={say.chat.viewAvatar} src={viewedAvatarUrl(u.avatar)} name={u.displayName}><Avatar name={u.displayName} big picture={u.avatar} large /></Viewable>
          : <Avatar name={u.displayName} big picture={null} />}
          {pencil('avatar')}
          <input ref={avatarFile} class="file-input" id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-avatar-file="" disabled={busy} tabIndex={-1}
            onChange={picked((file) => void choose(file, 'avatar'))} />
        </div>
        <div class="pf-name"><b>{u.displayName}</b><small>@{u.gomId}</small></div>
      </div>
      <ErrorBox failure={failed} />
      <p class="hint" role="status" data-avatar-status="">{status}</p>
      {menuView()}
    </div>
  );
}

/** The name others see and "Giới thiệu" (each opened to change it), the Gom ID, and the link that lets someone send a friend request. */
function ProfileRows({ u }: { u: User }) {
  const { api, store, busy, start, stop } = useSettings();
  const [nameOpen, setNameOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [nickname, setNickname] = useState(u.displayName);
  const [about, setAbout] = useState(u.about ?? '');
  const [saved, setSaved] = useState('');
  const [linkStatus, setLinkStatus] = useState('');
  const link = `${location.origin}/add/${u.gomId}`;

  async function copyLink(): Promise<void> {
    try { await navigator.clipboard.writeText(link); setLinkStatus(say.friends.copied); } catch { setLinkStatus(say.friends.copyFailed); }
  }

  async function saveNickname(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    store.error.value = null; setSaved('');
    const result = await api.setNickname(nickname);
    stop();
    if (result.ok) { store.user.value = { ...store.user.value!, ...result.data }; setNickname(result.data.displayName); setSaved(say.settings.saved); } else store.error.value = result;
  }

  async function saveAbout(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    store.error.value = null; setSaved('');
    const result = await api.setAbout(about);
    stop();
    if (result.ok) { store.user.value = { ...store.user.value!, about: result.data.about }; setAbout(result.data.about ?? ''); setSaved(say.settings.saved); } else store.error.value = result;
  }

  return (
    <>
      <ul class="kv">
        <li><details class="kv-edit" open={nameOpen} onToggle={(e) => setNameOpen(e.currentTarget.open)}>
          <summary><span class="t"><small>{say.settings.displayName}</small><b>{u.displayName}</b></span>
            <span class="kv-i" aria-hidden="true">{icons.pencil()}</span><span class="sr-only">{say.settings.editName}</span></summary>
          <form data-nickname="" onSubmit={saveNickname}>
            <label class="sr-only" for="display-name">{say.settings.displayName}</label>
            <div class="input"><input id="display-name" name="displayName" type="text" autocomplete="nickname" maxlength={limits().nameChars} enterkeyhint="done"
              value={nickname} onInput={(e) => setNickname(e.currentTarget.value)} /></div>
            <p class="hint">{say.settings.displayNameHint(u.gomId)}</p>
            <button class="btn" type="submit" disabled={busy}>{say.settings.saveName}</button>
          </form>
        </details></li>
        <li data-about-row=""><details class="kv-edit" open={aboutOpen} onToggle={(e) => setAboutOpen(e.currentTarget.open)}>
          <summary><span class="t"><small>{say.common.about}</small><b class={`pf-about ${u.about ? '' : 'none'}`}>{u.about || say.settings.noAbout}</b></span>
            <span class="kv-i" aria-hidden="true">{icons.pencil()}</span><span class="sr-only">{say.settings.editAbout}</span></summary>
          <form data-about="" onSubmit={saveAbout}>
            <label class="sr-only" for="about">{say.common.about}</label>
            <div class="input"><textarea id="about" name="about" rows={3} maxlength={limits().aboutChars}
              value={about} onInput={(e) => setAbout(e.currentTarget.value)} /></div>
            <p class="hint">{say.settings.aboutHint(limits().aboutChars, limits().aboutLines)}</p>
            <button class="btn" type="submit" disabled={busy}>{say.settings.saveAbout}</button>
          </form>
        </details></li>
        <li><span class="t"><small>{say.settings.gomId}</small><b>@{u.gomId}</b></span></li>
        <li><span class="t"><small>{say.settings.friendLink}</small><b data-friend-link="">{link}</b></span>
          <button class="ib" type="button" data-copy-link="" aria-label={say.friends.copyLink} onClick={() => void copyLink()}>{icons.copy()}</button></li>
      </ul>
      <p class="hint" role="status" data-nickname-status="">{saved || linkStatus}</p>
      <p class="hint">{say.settings.profileNote}</p>
    </>
  );
}

export function ProfilePart({ u }: { u: User }) {
  return <><PictureCard u={u} /><ProfileRows u={u} /></>;
}
