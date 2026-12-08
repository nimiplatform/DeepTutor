import { getNimiShell, waitForNimiShell } from "@nimiplatform/app-shell";
import type { NimiAIConfigSnapshot } from "@nimiplatform/sdk/ai";
import type { NimiLocalAppClient } from "@nimiplatform/sdk";

export const DEEPTUTOR_APP_ID = "org.nimiplatform.deeptutor";

type ConnectionReader = {
  auth: {
    status(): Promise<{
      sessionBound: boolean;
      reasonCode: string;
      actionHint?: string;
    }>;
  };
  aiConfig: Pick<NimiLocalAppClient["aiConfig"], "get">;
};

/** Formal same-Host recovery read. Never changes configuration or starts AI. */
export async function readNimiModelConfiguration(
  client?: ConnectionReader,
): Promise<NimiAIConfigSnapshot> {
  if (client) {
    const status = await client.auth.status();
    if (!status.sessionBound) {
      throw Object.assign(new Error(status.reasonCode), {
        reasonCode: status.reasonCode,
        actionHint: status.actionHint,
      });
    }
    return client.aiConfig.get();
  }
  const shell = getNimiShell() ?? await waitForNimiShell();
  const scope = shell.scope;
  if (!scope) {
    throw Object.assign(new Error("runtime-service-unavailable"), {
      reasonCode: "runtime-service-unavailable",
      actionHint: "open_nimi_desktop_and_retry",
    });
  }
  return scope.client.aiConfig.get({ slotId: "main" });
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
