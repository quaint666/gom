import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Api, Failure, GroupUse, MessageTrimResult, PersonUse, Storage, TrimResult, TrimRule } from '../api.js';
import { formatSize } from '../text.js';
import * as icons from '../view/icons.js';
import { noSpellcheck } from '../view/attrs.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { AppBar, ErrorBox, Picker, Segmented } from '../view/ui.js';
import { say } from '../say.js';

/** "3 ảnh và tệp · 1,2 MB" */
const sent = (files: number, bytes: number): string => say.storage.sent(files, formatSize(bytes));

/** The word the owner types to trim; the server checks the same. */
const CONFIRM = 'Delete';

/** "2026-01-31" for a date input, in this device's time. */
const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "3 ảnh (1,2 MB), 1 video (30 MB) và 1 tệp (12 MB)" */
const counted = (r: TrimResult): string =>
  say.storage.counted(r.pictures.count, formatSize(r.pictures.bytes), r.videos.count, formatSize(r.videos.bytes), r.files.count, formatSize(r.files.bytes));

/** The end of the chosen day where the owner is: the day itself is trimmed too. */
const dayEnd = (day: string): string => {
  const d = new Date(`${day}T00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
};

/**
 * A clean-up's form: the choices, the preview of what they would delete, the word typed, the delete. Changing any choice drops the
 * preview, so what is confirmed is always what was previewed.
 */
function useTrim<C extends { day: string }, R extends { before: string }>(first: C, o: {
  preview: (c: C) => Promise<{ ok: true; data: R } | Failure>;
  run: (c: C, before: string, typed: string) => Promise<{ ok: true; data: R } | Failure>;
  done: (r: R) => string;
  failed: (error: Failure | null) => void;
  reload: () => Promise<void>;
}) {
  const [choices, setChoices] = useState(first);
  const [preview, setPreview] = useState<R | null>(null);
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState('');
  const act = useBusy();
  /** Counts the changes of choices: an answer asked for before the last one is of choices no longer shown. */
  const changes = useRef(0);

  return {
    choices, preview, typed, done, busy: act.busy, type: setTyped,
    choose(change: Partial<C>): void {
      changes.current++;
      setChoices((c) => ({ ...c, ...change }));
      setPreview(null); setTyped(''); setDone('');
      act.stop();
    },
    async ask(): Promise<void> {
      if (!act.start()) return;
      const asked = changes.current;
      const result = await o.preview(choices);
      if (changes.current !== asked) return;
      act.stop();
      if (result.ok) { setPreview(result.data); o.failed(null); } else o.failed(result);
    },
    async run(): Promise<void> {
      if (preview === null || !act.start()) return;
      const result = await o.run(choices, preview.before, typed);
      act.stop();
      if (!result.ok) { o.failed(result); return; }
      setPreview(null); setTyped(''); setDone(o.done(result.data));
      o.failed(null);
      await o.reload();
    },
  };
}

type Form<C extends { day: string }, R extends { before: string }> = ReturnType<typeof useTrim<C, R>>;
type FileChoices = { day: string; kind: TrimRule['kind']; where: string; announcements: boolean; minMb: string };
type MessageChoices = { day: string; where: string; announcements: boolean };

const fileRule = (c: FileChoices, before = dayEnd(c.day)): TrimRule => ({
  before, kind: c.kind, where: c.where, announcements: c.announcements,
  minBytes: c.minMb.trim() === '' ? null : Math.round(Number(c.minMb) * 1024 * 1024),
});
const messageRule = (c: MessageChoices, before = dayEnd(c.day)) => ({ before, where: c.where, announcements: c.announcements });
const total = (r: TrimResult) => r.pictures.count + r.videos.count + r.files.count;
/** "347 tin nhắn, kèm 120 ảnh (400 MB) và 3 tệp (10 MB)" */
const mcounted = (r: MessageTrimResult) => say.storage.messagesWith(r.messages, counted(r));

/** Where a trim may reach: everywhere, every one-to-one chat together (never one alone), or one group. */
const places = (s: Storage): [string, string][] => [
  ['all', say.storage.everywhere], ['direct', say.storage.allDirect],
  ...s.groups.map((g): [string, string] => [g.id, say.storage.inGroup(g.title ?? say.storage.group)])];

const Day = ({ id, value, pick }: { id: string; value: string; pick: (day: string) => void }) => (
  <div class="field"><label for={id}>{say.storage.sentUpTo}</label>
    <div class="input"><input id={id} name={id} type="date" max={isoDay(new Date())} value={value} onChange={(e) => pick(e.currentTarget.value)} /></div></div>
);

/** Only clearing everywhere can reach the announcement channel, and only with this ticked. */
const Announcements = ({ id, where, ticked, set }: { id: string; where: string; ticked: boolean; set: (on: boolean) => void }) => where !== 'all' ? null : (
  <div class="pick"><input type="checkbox" id={id} checked={ticked} onChange={(e) => set(e.currentTarget.checked)} />
    <label for={id}>{say.storage.includeAnnouncements}</label></div>
);

/** What a preview found, and the word to type before it can be deleted. */
function Confirm({ form, summary, note, id, typed, type, busy, run }: {
  form: 'trim' | 'mtrim'; summary: string; note: string; id: string; typed: string; type: (v: string) => void; busy: boolean; run: () => void;
}) {
  const mark = (part: string) => ({ [`data-${form}-${part}`]: '' });
  return (
    <div class="confirm-zone">
      <p {...mark('summary')}>{summary}</p>
      <p class="hint">{note}</p>
      <div class="field"><label for={id}>{say.storage.typeToConfirm(CONFIRM)}</label>
        <div class="input"><input id={id} name={id} type="text" autocomplete="off" autocapitalize="off" ref={noSpellcheck} value={typed}
          onInput={(e) => type(e.currentTarget.value)} /></div></div>
      <button class="btn danger arm" type="button" {...mark('confirm')} disabled={typed !== CONFIRM || busy} onClick={run}>{say.storage.deleteForever}</button>
    </div>
  );
}

function MessageTrimCard({ s, f }: { s: Storage; f: Form<MessageChoices, MessageTrimResult> }) {
  const c = f.choices;
  const p = f.preview;
  return (
    <div class="card" data-mtrim="">
      <Day id="mtrim-day" value={c.day} pick={(day) => f.choose({ day })} />
      <Picker id="mtrim-where" label={say.storage.where} value={c.where} options={places(s)} onChange={(where) => f.choose({ where })} />
      <Announcements id="mtrim-announcements" where={c.where} ticked={c.announcements} set={(on) => f.choose({ announcements: on })} />
      <button class="btn secondary" type="button" data-mtrim-preview="" disabled={c.day === '' || f.busy} onClick={() => void f.ask()}>{say.storage.preview}</button>
      {p === null ? null : p.messages === 0 && total(p) === 0
        ? <p class="hint" data-mtrim-none="">{say.storage.noMessageMatches}</p>
        : <Confirm form="mtrim" id="mtrim-confirm" summary={say.storage.willDeleteMessages(mcounted(p), p.conversations)} note={say.storage.messagesNote}
            typed={f.typed} type={f.type} busy={f.busy} run={() => void f.run()} />}
      {f.done === '' ? null : <p class="hint" role="status" data-mtrim-done="">{f.done}</p>}
    </div>
  );
}

function FileTrimCard({ s, f }: { s: Storage; f: Form<FileChoices, TrimResult> }) {
  const c = f.choices;
  const p = f.preview;
  return (
    <div class="card" data-trim="">
      <Day id="trim-day" value={c.day} pick={(day) => f.choose({ day })} />
      <div class="field" data-trim-kind=""><span class="label">{say.storage.kind}</span>
        <Segmented<TrimRule['kind']> name="trim-kind" label={say.storage.kind} value={c.kind} onChange={(kind) => f.choose({ kind })} options={[
          ['all', say.storage.picturesAndFiles], ['image', say.storage.picturesOnly], ['video', say.storage.videosOnly], ['file', say.storage.filesOnly]]} /></div>
      <Picker id="trim-where" label={say.storage.where} value={c.where} options={places(s)} onChange={(where) => f.choose({ where })} />
      <Announcements id="trim-announcements" where={c.where} ticked={c.announcements} set={(on) => f.choose({ announcements: on })} />
      <div class="field"><label for="trim-min">{say.storage.largerThan}</label>
        <div class="input"><input id="trim-min" name="trim-min" type="number" min="0" step="0.1" inputmode="decimal" placeholder={say.storage.anySize} value={c.minMb}
          onChange={(e) => f.choose({ minMb: e.currentTarget.value })} /></div></div>
      <button class="btn secondary" type="button" data-trim-preview="" disabled={c.day === '' || f.busy} onClick={() => void f.ask()}>{say.storage.preview}</button>
      {p === null ? null : total(p) === 0
        ? <p class="hint" data-trim-none="">{say.storage.noFileMatches}</p>
        : <Confirm form="trim" id="trim-confirm" summary={say.storage.willDeleteFiles(counted(p), p.conversations)} note={say.storage.filesNote}
            typed={f.typed} type={f.type} busy={f.busy} run={() => void f.run()} />}
      {f.done === '' ? null : <p class="hint" role="status" data-trim-done="">{f.done}</p>}
    </div>
  );
}

const Line = ({ label, value, id }: { label: string; value: string; id: string }) =>
  <li class="li" data-total={id}><div class="t"><b>{label}</b><small>{value}</small></div></li>;

/** A group, with a delete for one nobody is in: a second tap confirms. */
function GroupRow({ g, asking, busy, ask, remove }: { g: GroupUse; asking: boolean; busy: boolean; ask: (id: string | null) => void; remove: (id: string) => void }) {
  return (
    <li class="li" data-group={g.id}>
      <div class="t">
        <b>{g.title ?? say.storage.group}{g.members === 0 ? <span class="tag">{say.storage.nobodyLeft}</span> : null}</b>
        <small>{say.storage.groupLine(g.members, g.messages, sent(g.files, g.bytes))}</small>
      </div>
      {g.members !== 0 ? null : asking ? (
        <>
          <button class="btn danger small" type="button" data-confirm-delete="" disabled={busy} onClick={() => remove(g.id)}>{say.storage.deleteForGood}</button>
          <button class="btn secondary small" type="button" data-cancel-delete="" onClick={() => ask(null)}>{say.common.cancel}</button>
        </>
      ) : <button class="btn secondary small" type="button" data-delete-group="" onClick={() => ask(g.id)}>{say.storage.deleteGroup}</button>}
    </li>
  );
}

const PersonRow = ({ p }: { p: PersonUse }) => (
  <li class="li" data-person={p.gomId}>
    <div class="t"><b>{p.displayName}{p.deleted ? <span class="tag">{say.storage.deleted}</span> : null}</b><small>@{p.gomId} · {sent(p.files, p.bytes)}</small></div>
  </li>
);

/** The two clean-ups have a page each, opened from a row (null: the page of totals). */
type Sub = 'files' | 'messages' | null;

function StoragePage({ api, go }: { api: Api; go: (path: string) => void }) {
  const [storage, setStorage] = useState<Storage | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [sub, setSub] = useState<Sub>(null);
  const removing = useBusy();
  const page = useRef<HTMLDivElement>(null);
  const opened = useRef(false);

  const load = async (): Promise<void> => {
    const result = await api.storage();
    if (result.ok) setStorage(result.data); else setError(result);
  };

  const files = useTrim<FileChoices, TrimResult>({ day: '', kind: 'all', where: 'all', announcements: false, minMb: '' }, {
    preview: (c) => api.trimPreview(fileRule(c)),
    run: (c, before, typed) => api.trimFiles(fileRule(c, before), typed),
    done: (r) => say.storage.deletedFiles(counted(r), r.conversations),
    failed: setError, reload: load,
  });
  const messages = useTrim<MessageChoices, MessageTrimResult>({ day: '', where: 'all', announcements: false }, {
    preview: (c) => api.trimMessagesPreview(messageRule(c)),
    run: (c, before, typed) => api.trimMessages(messageRule(c, before), typed),
    done: (r) => say.storage.deletedMessages(mcounted(r), r.conversations),
    failed: setError, reload: load,
  });

  const remove = async (id: string): Promise<void> => {
    if (!removing.start()) return;
    const result = await api.deleteEmptyGroup(id);
    removing.stop(); setConfirming(null);
    if (!result.ok) { setError(result); return; }
    setError(null);
    await load();
  };

  useOnce(() => {
    void api.me().then(async (result) => {
      if (!result.ok) {
        if (result.error === 'unauthorized') go('/sign-in'); else setError(result);
        return;
      }
      if (!result.data.isOwner) { go('/'); return; }
      await load();
    });
  });

  // Moving to a clean-up or back takes the focus along; the first drawing leaves it where it is.
  useLayoutEffect(() => {
    if (!opened.current) return;
    page.current?.querySelector<HTMLElement>(sub === null ? '[data-cleanups] button' : '[data-storage-back]')?.focus();
  }, [sub]);
  const open = (to: Sub) => { opened.current = true; setSub(to); };

  const totals = (s: Storage) => (
    <>
      <ul class="list">
        {s.disk === null ? null : <Line id="disk" label={say.storage.disk} value={say.storage.diskFree(formatSize(s.disk.free), formatSize(s.disk.total))} />}
        {s.uploadsFolder === null ? null : <Line id="folder" label={say.storage.folder} value={formatSize(s.uploadsFolder)} />}
        <Line id="database" label={say.storage.database} value={formatSize(s.database)} />
        <Line id="pictures" label={say.storage.picturesSent} value={`${s.pictures.count} · ${formatSize(s.pictures.bytes)}`} />
        <Line id="videos" label={say.storage.videosSent} value={`${s.videos.count} · ${formatSize(s.videos.bytes)}`} />
        <Line id="files" label={say.storage.filesSent} value={`${s.files.count} · ${formatSize(s.files.bytes)}`} />
      </ul>
      <p class="hint">{say.storage.folderNote}</p>
      <h2 class="section">{say.storage.groups}</h2>
      {s.groups.length === 0 ? <p class="hint" data-no-group="">{say.storage.noGroup}</p>
        : <ul class="list">{s.groups.map((g) => <GroupRow key={g.id} g={g} asking={confirming === g.id} busy={removing.busy} ask={setConfirming} remove={(id) => void remove(id)} />)}</ul>}
      <h2 class="section">{say.storage.direct}</h2>
      <ul class="list"><Line id="direct" label={say.storage.directChats(s.direct.conversations)} value={say.storage.directLine(s.direct.messages, sent(s.direct.files, s.direct.bytes))} /></ul>
      <p class="hint">{say.storage.directNote}</p>
      <h2 class="section">{say.storage.bySender}</h2>
      {s.people.length === 0 ? <p class="hint" data-no-person="">{say.storage.noSender}</p> : <ul class="list">{s.people.map((p) => <PersonRow key={p.gomId} p={p} />)}</ul>}
      <h2 class="section">{say.storage.cleanUp}</h2>
      <ul class="nav gnav" data-cleanups="">
        <li><button type="button" data-open-trim-files="" onClick={() => open('files')}><span class="lead-i" data-kind="app">{icons.image()}</span><span class="t"><b>{say.storage.trimFiles}</b></span><span class="chev">{icons.chevron()}</span></button></li>
        <li><button type="button" data-open-trim-messages="" onClick={() => open('messages')}><span class="lead-i" data-kind="app">{icons.trash()}</span><span class="t"><b>{say.storage.trimMessages}</b></span><span class="chev">{icons.chevron()}</span></button></li>
      </ul>
    </>
  );

  return (
    <>
      <AppBar title={say.storage.title} back="/settings" />
      <div class="page" ref={page}>
        <ErrorBox failure={error} />
        {storage === null ? null : sub === null ? totals(storage) : (
          <>
            <div class="gsub"><button class="ib" type="button" data-storage-back="" aria-label={say.common.back} onClick={() => open(null)}>{icons.back()}</button>
              <b>{sub === 'files' ? say.storage.trimFiles : say.storage.trimMessages}</b></div>
            {sub === 'files' ? <FileTrimCard s={storage} f={files} /> : <MessageTrimCard s={storage} f={messages} />}
          </>
        )}
      </div>
    </>
  );
}

/**
 * The owner's storage page: the disk, the database, pictures and files by group, one-to-one chats only together, and by person.
 * A group nobody is in (its last member deleted their account) can be deleted here, after a second tap. Old pictures and files, and
 * old messages, can be trimmed: a preview first, then "Delete" typed; gone for good, backups included.
 */
export function mountStorage(root: HTMLElement, api: Api, go: (path: string) => void): void {
  mountView(root, <StoragePage api={api} go={go} />);
}
