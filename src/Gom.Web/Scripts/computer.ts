/**
 * A computer, used mainly with a mouse, only ever shows linking codes; phones and tablets scan them (E2E-120). The Linux app is a
 * computer whatever its screen takes.
 */
import { desktopPort } from './desktop.js';

export const isComputer = (): boolean => desktopPort() !== undefined || !matchMedia('(pointer: coarse)').matches;
