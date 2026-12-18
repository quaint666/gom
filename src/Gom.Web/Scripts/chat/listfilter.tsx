import type { Conversation } from '../api.js';
import { say } from '../say.js';
import { Segmented } from '../view/ui.js';
import type { Page } from './page.js';

/** What the filter above the chat list needs from the page. */
export interface ListFilterContext {
  /** The conversations the list shows without the filter. */
  chats(): Conversation[];
  openId(): string | null;
}

/** "All | Unread" above the chat list. */
export function createListFilter(page: Page, chat: ListFilterContext) {
  const shown$ = page.held<'all' | 'unread'>('all');

  return {
    control: () => (
      <Segmented<'all' | 'unread'> name="chats-shown" label={say.chat.chatsShown} value={shown$.value}
        options={[['all', say.chat.allChats], ['unread', say.chat.unreadChats]]} onChange={(value) => { shown$.value = value; }} />
    ),
    /** The unread ones while only they are asked for, else null. The open one stays: opening it must not take it from the list. */
    unread: (): Conversation[] | null => shown$.value === 'all' ? null
      : chat.chats().filter((c) => c.unread > 0 || c.markedUnread === true || c.id === chat.openId()),
  };
}
