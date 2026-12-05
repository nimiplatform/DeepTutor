"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { NimiThemeProvider, TooltipProvider } from "@nimiplatform/kit/ui";
import { ModelConfigAIConfigSurface } from "@nimiplatform/kit/features/model-config";
import type { NimiAIConfigSnapshot } from "@nimiplatform/sdk/ai";
import { createNimiClientId } from "@nimiplatform/sdk/types";
import { openDesktopIntent } from "@nimiplatform/kit/shell/renderer/bridge";
import { DEEPTUTOR_APP_ID, getNimiLocalAppClient, readNimiModelConfiguration } from "@/lib/nimi-client";
import { isWebWorkspace, usesWebModelEditor, openWebModelSettings, watchWorkspaceConnection, workspaceTextStatus } from "@/lib/nimi/web-connection";
import Modal from "@/components/common/Modal";

export function NimiModelSettings({ capability = "text.generate" }: { capability?: string }) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<NimiAIConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshot(await readNimiModelConfiguration());
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    if (usesWebModelEditor()) return;
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("deeptutor:nimi-models-changed", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("deeptutor:nimi-models-changed", onFocus);
    };
  }, [refresh]);
  if (usesWebModelEditor()) return <button className="rounded-lg border p-3" onClick={openWebModelSettings}>{t("Nimi models")}</button>;
  if(isWebWorkspace)return <div className="space-y-3">
    <p>Learning tasks use the models configured for DeepTutor on your PC. Change those choices in the PC App.</p>
    {loading&&<p role="status">Reading PC model choices…</p>}{error&&<p role="alert">{error}</p>}
    {snapshot?.effectiveSelections?.map(choice=><div key={choice.capabilityContract} className="rounded-lg border p-3">
      <strong>{({"text.generate":"Learning and writing","text.embed":"Document retrieval","audio.transcribe":"Transcription","audio.synthesize":"Read aloud","image.generate":"Illustrations","video.generate":"Video"} as Record<string,string>)[choice.capabilityContract]||choice.capabilityContract}</strong>
      <p>{choice.resource?.oneofKind==="local"?choice.resource.local.label:choice.resource?.oneofKind==="cloud"?choice.resource.cloud.target.label:"No model selected"}</p>
      <p className="text-sm text-[var(--muted-foreground)]">{choice.state==="ready"?"Ready":choice.state==="missing"?"Not configured":choice.state==="blocked"?"Needs attention":"Unavailable"}{choice.resource?.oneofKind==="local"?" · On your PC":choice.resource?.oneofKind==="cloud"?" · Cloud service":""}</p>
      {choice.reasons.length>0&&<details><summary>Connection details</summary><p>{choice.reasons.join(", ")}</p></details>}
    </div>)}
    <button onClick={()=>void refresh()} className="rounded-lg border px-3 py-2">Refresh PC model choices</button>
  </div>;
  return (
    <NimiThemeProvider accentPack="nimi-accent"><TooltipProvider>
      <div className="nimi-model-settings">
        <ModelConfigAIConfigSurface
          context={{ owner: "app-ai-config", appId: DEEPTUTOR_APP_ID }}
          capabilityContracts={["text.generate", "text.embed", "audio.synthesize", "audio.transcribe", "image.generate", "video.generate"]}
          initialCapabilityContract={capability}
          capabilities={snapshot?.config ? snapshot.config.capabilities as never : snapshot ? null : undefined}
          revision={snapshot?.revision}
          effectiveSelections={snapshot?.effectiveSelections}
          listOptions={(query) => getNimiLocalAppClient().aiConfig.listOptions(query)}
          loading={loading && !snapshot} loadError={error}
          onRetry={() => { void refresh(); }}
          onOpenOwnerConfiguration={() => {
            void openDesktopIntent({ requestId: createNimiClientId("desktop-open"),
              intent: { kind: "open-apps", appId: DEEPTUTOR_APP_ID, section: "ai-models" } });
          }}
          onOverwrite={async (input) => {
            const result = await getNimiLocalAppClient().aiConfig.overwrite(input);
            setSnapshot({ config: result.config, revision: result.revision, effectiveSelections: [] });
            if (result.outcome === "committed") {
              void refresh();
              window.dispatchEvent(new Event("deeptutor:nimi-models-changed"));
            }
            return result;
          }}
        />
      </div>
    </TooltipProvider></NimiThemeProvider>
  );
}

export function NimiModelButton() {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const state = useSyncExternalStore(watchWorkspaceConnection, workspaceTextStatus, () => 'ready');
  const label = state === 'ready' ? t("Nimi models") : state === 'missing' ? t("Choose a learning model") : t("Learning model unavailable");
  return <>
    <button type="button" onClick={() => usesWebModelEditor() ? openWebModelSettings() : setOpen(true)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs">
      {label}
    </button>
    <Modal isOpen={open} onClose={() => setOpen(false)} width="lg" title={t("Models for learning")}>
      <div className="p-5">
        <p className="mb-4 text-sm text-[var(--muted-foreground)]">{t("Learning tasks share this App configuration. Re-index your materials after changing the embedding model.")}</p>
        {open && <NimiModelSettings />}
      </div>
    </Modal>
  </>;
}
