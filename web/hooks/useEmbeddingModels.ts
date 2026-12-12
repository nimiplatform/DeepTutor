"use client";

import { useEffect, useState } from "react";
import { waitForNimiShell } from "@nimiplatform/app-shell";
import { isNimiApp } from "@/lib/nimi/carrier";
import { readNimiModelConfiguration } from "@/lib/nimi-client";
import { getEngineModelOptions } from "@/features/knowledge/api/engines";
import type {
  EmbeddingModelSelection,
  ModelOption,
} from "@/features/knowledge/model/types";

export function useEmbeddingModels(
  preferred?: EmbeddingModelSelection,
  enabled = true,
) {
  const [options, setOptions] = useState<ModelOption[]>([]);
  const [selection, setSelection] = useState<EmbeddingModelSelection | null>(
    isNimiApp ? null : preferred || null,
  );
  const [embeddingReady, setEmbeddingReady] = useState(false);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const profileId = preferred?.profile_id;
  const modelId = preferred?.model_id;
  useEffect(() => {
    if (!enabled) return;
    if (isNimiApp) {
      const controller = new AbortController();
      const { signal } = controller;
      let revision = 0;
      const refresh = async () => {
        const current = ++revision;
        setLoading(true);
        setError(null);
        setEmbeddingReady(false);
        try {
          const config = await readNimiModelConfiguration("embed");
          if (signal.aborted || current !== revision) return;
          setEmbeddingReady(config.effectiveSelections.some(
            item => item.capabilityContract === "text.embed" && item.state === "ready",
          ));
        } catch (cause) {
          if (!signal.aborted && current === revision)
            setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          if (!signal.aborted && current === revision) setLoading(false);
        }
      };
      void waitForNimiShell({ signal }).then(shell => {
        if (signal.aborted) return;
        shell.addEventListener("nimi:slot-change", event => {
          if (event.detail.slotId === "embed") void refresh();
        }, { signal });
        shell.addEventListener("nimi:scope-change", refresh, { signal });
        void refresh();
      }).catch(cause => {
        if (signal.aborted) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      });
      return () => controller.abort();
    }
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return;
        setLoading(true);
        setError(null);
        return getEngineModelOptions(["embedding"]);
      })
      .then((data) => {
        if (cancelled || !data) return;
        const choices = data.embedding?.options || [];
        setOptions(choices);
        const target =
          profileId && modelId
            ? { profile_id: profileId, model_id: modelId }
            : data.embedding?.active;
        const match = choices.find(
          (option) =>
            option.profile_id === target?.profile_id &&
            option.model_id === target?.model_id,
        );
        const selected = match || (!profileId ? choices[0] : null);
        setSelection(
          selected
            ? { profile_id: selected.profile_id, model_id: selected.model_id }
            : null,
        );
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, profileId, modelId]);
  const ready = !loading && !error && (isNimiApp ? embeddingReady : !!selection);
  return { options, selection, setSelection, loading, error, ready };
}
