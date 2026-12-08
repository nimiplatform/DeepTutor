import { ensureNimiShellMounted } from '@nimiplatform/app-shell/runtime';

export function mountDesktopNimiShell(doc: Document = document): void {
  ensureNimiShellMounted(doc);
}
