import { useState } from 'preact/hooks';
import type { Api, Failure, Person } from '../api.js';
import { limits } from '../limits.js';
import { matches } from '../search.js';
import { say } from '../say.js';
import { useBusy, useOnce } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { AppBar, Avatar, ErrorBox } from '../view/ui.js';

/** Make a group: a name, and some of your friends. `withFriend` (a Gom ID, from "make a group with this friend") starts ticked. */
export function mountNewGroup(root: HTMLElement, api: Api, go: (path: string) => void, withFriend: string | null = null): void {
  mountView(root, <NewGroup api={api} go={go} withFriend={withFriend} />);
}

function NewGroup({ api, go, withFriend }: { api: Api; go: (path: string) => void; withFriend: string | null }) {
  const [friends, setFriends] = useState<Person[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('');
  const { busy, start, stop } = useBusy();
  const [error, setError] = useState<Failure | null>(null);

  useOnce(() => {
    void api.me().then(async (me) => {
      if (!me.ok) { if (me.error === 'unauthorized') go('/sign-in'); else setError(me); return; }
      const result = await api.friends();
      if (result.ok) {
        setFriends(result.data.friends);
        if (withFriend !== null && result.data.friends.some((f) => f.gomId === withFriend)) setPicked(new Set([withFriend]));
      } else setError(result);
    });
  });

  const toggle = (gomId: string, on: boolean): void => {
    const next = new Set(picked);
    if (on) next.add(gomId); else next.delete(gomId);
    setPicked(next);
  };

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (title.trim() === '') { setError({ ok: false, status: 0, error: 'invalid_title' }); return; }
    if (picked.size === 0) { setError({ ok: false, status: 0, error: 'no_members' }); return; }
    if (!start()) return;
    setError(null);
    const result = await api.createGroup(title.trim(), [...picked]);
    if (result.ok) { go(`/c/${result.data.id}`); return; }   // the button stays off until the page has gone
    stop();
    setError(result);
  }

  return (
    <>
      <AppBar title={say.newGroup.title} back="/" />
      <div class="page">
        <ErrorBox failure={error} />
        {friends === null ? null : friends.length === 0 ? <>
          <p class="lead">{say.newGroup.noFriends}</p>
          <a class="btn" href="/friends">{say.common.addFriends}</a></> : (
          <form onSubmit={onSubmit}>
            <div class="field">
              <label for="group-title">{say.group.name}</label>
              <div class="input"><input id="group-title" name="title" type="text" maxlength={limits().nameChars} autocomplete="off" enterkeyhint="done"
                value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></div>
            </div>
            <fieldset class="picks">
              <legend class="section">{say.newGroup.pickMembers}{picked.size > 0 ? <> · <span data-picked="">{picked.size}</span></> : null}</legend>
              <div class="searchfield input">{icons.search()}
                <input type="search" name="find" aria-label={say.friends.findFriends} placeholder={say.friends.findFriends} autocomplete="off" maxlength={limits().nameChars}
                  value={query} onInput={(e) => setQuery(e.currentTarget.value)} /></div>
              {friends.map((f, i) => !matches(`${f.displayName} ${f.gomId}`, query) ? null : (
                <div key={f.gomId} class="pick"><input type="checkbox" id={`pick-${i}`} value={f.gomId} checked={picked.has(f.gomId)}
                  onChange={(e) => toggle(f.gomId, e.currentTarget.checked)} />
                  <label for={`pick-${i}`}><Avatar name={f.displayName} small picture={f.avatar} /><span><b>{f.displayName}</b> <small>@{f.gomId}</small></span></label></div>
              ))}
              {friends.every((f) => !matches(`${f.displayName} ${f.gomId}`, query)) ? <p class="hint" data-no-match="">{say.friends.noMatch}</p> : null}
            </fieldset>
            <button class="btn" type="submit" disabled={busy}>{say.newGroup.create}</button>
          </form>)}
      </div>
    </>
  );
}
