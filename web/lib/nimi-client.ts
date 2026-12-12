import { getNimiShell, waitForNimiShell } from "@nimiplatform/app-shell";
import type { NimiAIConfigSnapshot } from "@nimiplatform/sdk/ai";

export const DEEPTUTOR_APP_ID = "org.nimiplatform.deeptutor";

export async function readNimiModelConfiguration(
  slotId: "main" | "embed",
): Promise<NimiAIConfigSnapshot> {
  const shell = getNimiShell() ?? await waitForNimiShell();
  const scope = shell.scope;
  if (!scope) {
    throw Object.assign(new Error("runtime-service-unavailable"), {
      reasonCode: "runtime-service-unavailable",
      actionHint: "open_nimi_desktop_and_retry",
    });
  }
  return scope.client.aiConfig.get({ slotId });
}

export async function readNimiVoices() {
  const shell = getNimiShell() ?? await waitForNimiShell();
  const scope = shell.scope;
  if (!scope) {
    throw new Error("Nimi session is unavailable.");
  }
  return scope.client.aiConfig.listOptions({
    kind: "preset-voices",
    slotId: "speech",
  });
}
