import { menuPoint } from '../menu.js';
import { say } from '../say.js';
import * as icons from '../view/icons.js';
import { MenuItem, RowMenu } from '../view/menu.js';
import type { Page } from './page.js';

/** The "+" beside the chat list's search: one icon, two ways in (CON-13). */
export function createPlusMenu(page: Page, go: (path: string) => void) {
  const at$ = page.held<{ x: number; y: number } | null>(null);
  /** Closes the menu without a choice; the focus goes back to the "+". */
  const close = () => { at$.value = null; page.root.querySelector<HTMLElement>('[data-list-plus]')?.focus(); };
  const to = (path: string) => () => { at$.value = null; go(path); };

  return {
    button: () => (
      <button class="ib plus" type="button" data-list-plus="" aria-label={say.friends.plus} aria-haspopup="menu" aria-expanded={at$.value === null ? 'false' : 'true'}
        onClick={(e) => { at$.value = menuPoint(e); }}>{icons.plus()}</button>
    ),
    view: () => at$.value === null ? null : (
      <RowMenu label={say.friends.plus} at={at$.value} onClose={close}>
        <MenuItem attr="add-friend" icon={icons.userPlus()} label={say.friends.addFriend} run={to('/friends?add')} />
        <MenuItem attr="new-group" icon={icons.users()} label={say.friends.newGroup} run={to('/groups/new')} />
      </RowMenu>
    ),
  };
}
