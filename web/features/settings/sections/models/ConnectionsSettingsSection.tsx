"use client";

import { useTranslation } from "react-i18next";

import { isNimiApp } from "@/lib/nimi/carrier";
import { ProvidersWorkspace } from "@/components/settings/ProvidersWorkspace";
import { ModelSectionGuideBanner } from "@/components/settings/ModelSectionGuideBanner";
import { SettingsPageHeader } from "@/components/settings/shared";

export default function ConnectionsSettingsPage() {
  const { t } = useTranslation();
  return (
    <div>
      <SettingsPageHeader
        title={t("Providers")}
        description={isNimiApp
          ? t("Configure and test search engines using saved providers.")
          : t("Manage provider names, URLs, and credentials. Configure models on their own pages.")}
      />
      {!isNimiApp && <ModelSectionGuideBanner kind="connections" />}
      <ProvidersWorkspace />
    </div>
  );
}
