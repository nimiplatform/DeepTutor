"use client";
import { useTranslation } from "react-i18next";
import { isNimiApp } from "@/lib/nimi/carrier";
import { getNimiShell } from "@nimiplatform/app-shell";
import { ModelsWorkspace } from "@/components/settings/ModelsWorkspace";
import { ModelSectionGuideBanner } from "@/components/settings/ModelSectionGuideBanner";
import { SettingsPageHeader } from "@/components/settings/shared";
import { VoicePlaybackPrefs } from "./VoicePlaybackPrefs";
export default function VoiceSettingsPage() {
  const { t } = useTranslation();
  return (
    <div>
      <SettingsPageHeader
        title={t("settings.serviceConfig.voiceServices")}
        description={isNimiApp
          ? t("Read assistant replies aloud and transcribe recordings using models configured in Nimi.")
          : t("Manage speech synthesis and transcription models using saved providers.")}
      />
      {!isNimiApp && <ModelSectionGuideBanner kind="voice" />}
      <VoicePlaybackPrefs />
      {isNimiApp ? (
        <button
          type="button"
          className="text-sm underline"
          onClick={() => getNimiShell()?.openCenter({ section: "models", slotId: "speech" })}
        >
          {t("Open model settings")}
        </button>
      ) : <ModelsWorkspace page="voice" />}
    </div>
  );
}
