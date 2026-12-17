import { useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { say } from '../say.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { Brand, ErrorBox } from '../view/ui.js';

/** Opened from someone's add-me link. Nothing is sent until the button is pressed: a link must never change anything. */
export function mountAdd(root: HTMLElement, api: Api, go: (path: string) => void, gomId: string): void {
  mountView(root, <Add api={api} go={go} gomId={gomId} />);
}

function Add({ api, go, gomId }: { api: Api; go: (path: string) => void; gomId: string }) {
  const [ready, setReady] = useState(false);
  const [done, setDone] = useState('');
  const { busy, start, stop } = useBusy();
  const [error, setError] = useState<Failure | null>(null);

  useOnce(() => {
    void api.me().then((result) => {
      if (result.ok) setReady(true);
      else if (result.error === 'unauthorized') go(`/sign-in?next=${encodeURIComponent('/add/' + gomId)}`);
      else { setReady(true); setError(result); }
    });
  });

  async function send(): Promise<void> {
    if (!start()) return;
    setError(null);
    const result = await api.askFriend(gomId);
    stop();
    if (!result.ok) { setError(result); return; }
    setDone(result.data.status === 'friends' ? say.friends.alreadyFriends(gomId) : say.friends.requestSentTo(gomId));
  }

  return (
    <div class="page center">
      <Brand />
      {ready ? <>
        <div><h1>{say.account.befriendTitle(gomId)}</h1></div>
        <ErrorBox failure={error} />
        {done === '' ? <button class="btn" type="button" data-send="" disabled={busy} onClick={() => void send()}>{say.account.sendFriendRequest}</button> : null}
        {done === '' ? null : <p class="lead" role="status">{done}</p>}
        <a class="btn secondary" href={done === '' ? '/' : '/friends'}>{done === '' ? say.account.toHome : say.account.seeFriends}</a></> : null}
    </div>
  );
}
