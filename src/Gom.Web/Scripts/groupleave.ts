import { say } from './say.js';

/**
 * What leaving a group says, shared by every place that offers it (the group's panel, the list's menu, Contacts): a leader with
 * others in the group must hand over first, so there is nothing to confirm; a leader alone in it ends the group by leaving, and the
 * question says so.
 */
export function leaveAsk(role: 'leader' | 'deputy' | 'member' | null | undefined, others: boolean): { handOver: boolean; note: string } {
  if (role === 'leader' && others) return { handOver: true, note: say.chat.leaderMustHandOver };
  return { handOver: false, note: role === 'leader' ? say.chat.lastOneDeletes : say.group.leaveNote };
}
