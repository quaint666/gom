import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Api, Failure } from '../api.js';
import { linuxAppPage } from '../pkgsite.js';
import { say } from '../say.js';
import { useOnce } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { Brand, ErrorBox, Gate } from '../view/ui.js';

/**
 * Shown once, right after an account is made (through an invite, or when the owner approves a request): what Gom is, and the way in.
 * `group`: the group an invite added them to (?group=); without it, their only group if they have exactly one (an approval into a
 * group, where the waiting page cannot know which).
 */
export function mountWelcome(root: HTMLElement, api: Api, go: (path: string) => void, group: string | null, source = '', linuxApp = false): void {
  mountView(root, <Welcome api={api} go={go} group={group} source={source} linuxApp={linuxApp} />);
}

const Point = ({ icon, title, text, attr }: { icon: ComponentChildren; title: string; text: string; attr: string }) => (
  <li class="welcome-point" data-welcome={attr}><span class="lead-i">{icon}</span><span class="t"><b>{title}</b><small>{text}</small></span></li>
);

function Welcome({ api, go, group, source, linuxApp }: { api: Api; go: (path: string) => void; group: string | null; source: string; linuxApp: boolean }) {
  const [name, setName] = useState('');
  const [into, setInto] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<Failure | null>(null);

  useOnce(() => {
    void (async () => {
      const me = await api.me();
      if (!me.ok) { if (me.error === 'unauthorized') { go('/sign-in'); return; } setError(me); return; }
      setName(me.data.displayName);
      const list = await api.conversations();
      if (!list.ok) return;
      const groups = list.data.filter((c) => c.kind === 'group');
      const found = group === null ? (groups.length === 1 ? groups[0] : undefined) : groups.find((c) => c.id === group);
      if (found !== undefined) setInto({ id: found.id, title: found.title ?? '…' });
    })();
  });

  return (
    <div class="page welcome">
      <Gate /><Brand />
      <div><h1>{name === '' ? say.welcome.titleNoName : say.welcome.title(name)}</h1><p class="lead">{say.welcome.lead}</p></div>
      <ErrorBox failure={error} />
      <ul class="welcome-points">
        <Point icon={icons.lock()} title={say.welcome.inviteOnly} text={say.welcome.inviteOnlyNote} attr="invite-only" />
        <Point icon={icons.disk()} title={say.welcome.ownServer} text={say.welcome.ownServerNote} attr="own-server" />
        {into === null ? null : <Point icon={icons.users()} title={say.welcome.inGroup(into.title)} text={say.welcome.inGroupNote} attr="group" />}
      </ul>
      {into === null
        ? <a class="btn" href="/" data-welcome-start="" onClick={(e) => { e.preventDefault(); go('/'); }}>{say.welcome.start}</a>
        : <a class="btn" href={`/c/${into.id}`} data-welcome-group="" onClick={(e) => { e.preventDefault(); go(`/c/${into.id}`); }}>{say.welcome.openGroup(into.title)}</a>}
      <a class="btn secondary" href="/settings/profile" data-welcome-picture="" onClick={(e) => { e.preventDefault(); go('/settings/profile'); }}>{say.welcome.picture}</a>
      {linuxApp && source !== '' ? <a class="btn secondary" href={linuxAppPage(source)} target="_blank" rel="noopener" data-welcome-linux="">{say.welcome.linuxApp}</a> : null}
      <a class="btn secondary" href="/help" data-help-link="">{say.help.link}</a>
      {source === '' ? null : <p class="foot">{say.welcome.source} <a href={source} target="_blank" rel="noopener" data-source-link="">GitHub</a></p>}
    </div>
  );
}
