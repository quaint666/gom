/** What a second start of the program asks the running one to do, instead of showing its window: `gom-desktop --toggle-mute`. */
export const TOGGLE_MUTE_FLAG = '--toggle-mute';

/** Whether the program was started to mute or unmute the call. Only the exact word counts: a path or a longer flag that holds it does not. */
export const isToggleMute = (argv: readonly string[]): boolean => argv.includes(TOGGLE_MUTE_FLAG);
