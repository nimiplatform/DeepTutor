"use client";

import { useTranslation } from "react-i18next";
import { getNimiShell } from "@nimiplatform/app-shell";

const CAPABILITY_TO_SLOT: Record<string, string> = {
  "text.generate": "main",
  "text.embed": "embed",
  "audio.synthesize": "speech",
  "audio.transcribe": "transcribe",
  "image.generate": "image",
  "video.generate": "video",
};

export function NimiModelSettings({ capability = "text.generate" }: { capability?: string }) {
  const { t } = useTranslation();
  const slotId = CAPABILITY_TO_SLOT[capability] ?? "main";

  const openDrawer = () => {
    const shell = getNimiShell();
    if (!shell) return;
    if (slotId === "embed") shell.openModelDrawer("embed");
    else if (slotId === "speech") shell.openModelDrawer("speech");
    else if (slotId === "transcribe") shell.openModelDrawer("transcribe");
    else if (slotId === "image") shell.openModelDrawer("image");
    else if (slotId === "video") shell.openModelDrawer("video");
    else shell.openModelDrawer("main");
  };

  return (
    <div className="nimi-model-settings space-y-4 rounded-xl border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[var(--muted-foreground)]">
          {t("Learning tasks share this App configuration. Re-index your materials after changing the embedding model.")}
        </p>
        <button
          type="button"
          onClick={openDrawer}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--muted)]/55"
        >
          {t("Nimi models")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <nimi-model-pill slot-id="main" />
        <nimi-model-pill slot-id="embed" />
        <nimi-model-pill slot-id="speech" />
        <nimi-model-pill slot-id="transcribe" />
        <nimi-model-pill slot-id="image" />
        <nimi-model-pill slot-id="video" />
      </div>
    </div>
  );
}

export function NimiModelButton() {
  return <nimi-model-pill slot-id="main" />;
}
