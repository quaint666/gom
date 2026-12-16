import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import type { Desktop, NoteLevel } from '../desktop.js';
import { say } from '../say.js';
import { segmented } from '../ui.js';

/**
 * Settings' notification card in the desktop app (`desktop.ts`): the switch, how much a notification says (as on a phone), and what
 * closing the window does. The choices are the app's, kept on this computer, so changing one asks the app and shows at once.
 */
export function desktopCard(desktop: Desktop): TemplateResult {
  const s = desktop.settings();
  const preview = say.settings.pushPreview[s.level];
  return html`
    <div class="card" data-desktop>
      <div class="pick"><input type="checkbox" id="desktop-on" data-desktop-switch .checked=${live(s.notifications)}
        @change=${(e: Event) => desktop.change({ notifications: (e.target as HTMLInputElement).checked })}>
        <label for="desktop-on">${say.desktop.on}</label></div>
      ${s.notifications ? html`
        <div class="push-level" data-desktop-level>
          <span class="field-title">${say.settings.pushShows}</span>
          ${segmented<NoteLevel>({ name: 'desktop-level', label: say.settings.pushShows, value: s.level,
            options: [['words', say.settings.pushLevelWords], ['name', say.settings.pushLevelName], ['nothing', say.settings.pushLevelNothing]], onChange: (level) => desktop.change({ level }) })}
          <div class="push-preview" data-desktop-preview aria-live="polite"><span class="push-mark" aria-hidden="true">G</span>
            <span class="t"><b>${preview[0]}</b><small>${preview[1]}</small></span></div>
        </div>` : nothing}
      <div class="push-level" data-desktop-close>
        <span class="field-title">${say.desktop.closeTitle}</span>
        ${segmented<'tray' | 'quit'>({ name: 'desktop-close', label: say.desktop.closeTitle, value: s.closeToTray ? 'tray' : 'quit',
          options: [['tray', say.desktop.closeTray], ['quit', say.desktop.closeQuit]], onChange: (v) => desktop.change({ closeToTray: v === 'tray' }) })}
        <p class="hint">${s.closeToTray ? say.desktop.closeTrayNote : say.desktop.closeQuitNote}</p>
      </div>
      ${s.startAtLogin === undefined ? nothing : html`
        <div class="pick" data-desktop-login><input type="checkbox" id="desktop-login" data-desktop-login-switch .checked=${live(s.startAtLogin)}
          @change=${(e: Event) => desktop.change({ startAtLogin: (e.target as HTMLInputElement).checked })}>
          <label for="desktop-login">${say.desktop.startAtLogin}</label></div>
        <p class="hint">${s.closeToTray ? say.desktop.startAtLoginTrayNote : say.desktop.startAtLoginWindowNote}</p>`}
    </div>`;
}
