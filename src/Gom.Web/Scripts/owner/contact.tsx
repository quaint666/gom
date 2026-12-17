import type { ContactMessage } from '../api.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { formatTime } from '../ui.js';
import { useOwner } from './store.js';

function ContactRow({ c }: { c: ContactMessage }) {
  const { store } = useOwner();
  return (
    <li class="li" data-contact={c.id}>
      <div class="t"><small>{formatTime(c.createdAt)}{c.replyTo === null ? null : ` · ${say.owner.contactReply(c.replyTo)}`}</small>
        <span class="request-note">{c.body}</span></div>
      <button class="btn secondary small" type="button" data-delete-contact="" onClick={() => { store.asking.value = { kind: 'letter', id: c.id, busy: false }; }}>{say.owner.remove}</button>
    </li>
  );
}

/** What people wrote in the privacy page's form, newest first. */
export function ContactPart() {
  const { store } = useOwner();
  const contacts = store.contacts.value;
  return (
    <>
      <p class="hint">{say.owner.contactNote(limits().contactKeepDays)}</p>
      {contacts.length === 0 ? <p class="hint" data-no-contact="">{say.owner.noContact}</p> : <ul class="list" data-contact-list="">{contacts.map((c) => <ContactRow key={c.id} c={c} />)}</ul>}
    </>
  );
}
