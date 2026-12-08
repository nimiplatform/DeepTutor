import { Capacitor } from '@capacitor/core';
import { saveAndroidFile } from './android-file';

export async function downloadWorkspaceFile(blob: Blob, filename: string) {
  if (Capacitor.getPlatform() === 'android') {
    await saveAndroidFile(blob, filename, new AbortController().signal);
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
