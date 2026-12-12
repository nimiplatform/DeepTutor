import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readNimiModelConfiguration } from "../lib/nimi-client";
import { useEmbeddingModels } from "../hooks/useEmbeddingModels";

const { shell, get, catalog } = vi.hoisted(() => ({
  shell: Object.assign(new EventTarget(), { scope: null as unknown }),
  get: vi.fn(),
  catalog: vi.fn(),
}));
vi.mock("@nimiplatform/app-shell", () => ({
  getNimiShell: () => shell,
  waitForNimiShell: async () => shell,
}));
vi.mock("@/lib/nimi/carrier", () => ({ isNimiApp: true }));
vi.mock("@/features/knowledge/api/engines", () => ({ getEngineModelOptions: catalog }));

beforeEach(() => {
  get.mockReset();
  shell.scope = { client: { aiConfig: { get } } };
});
afterEach(cleanup);

describe("supervised workspace configuration", () => {
  it("does not query the model when disconnected", async () => {
    shell.scope = null;
    await expect(readNimiModelConfiguration("main")).rejects.toMatchObject({
      reasonCode: "runtime-service-unavailable",
    });
    expect(get).not.toHaveBeenCalled();
  });

  it("does not retry a failed public read", async () => {
    const error = new Error("Unavailable");
    get.mockRejectedValue(error);
    await expect(readNimiModelConfiguration("embed")).rejects.toBe(error);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("unblocks indexing when the embedding slot becomes ready without submitting a provider profile", async () => {
    get.mockResolvedValueOnce({ effectiveSelections: [] }).mockResolvedValueOnce({
      effectiveSelections: [{ capabilityContract: "text.embed", state: "ready" }],
    });
    const { result } = renderHook(() => useEmbeddingModels({ profile_id: "other", model_id: "old" }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.ready).toBe(false);
    await act(async () => {
      shell.dispatchEvent(new CustomEvent("nimi:slot-change", { detail: { slotId: "embed" } }));
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.selection).toBeNull();
    expect(get).toHaveBeenLastCalledWith({ slotId: "embed" });
    expect(catalog).not.toHaveBeenCalled();
    await act(async () => {
      shell.scope = null;
      shell.dispatchEvent(new Event("nimi:scope-change"));
    });
    await waitFor(() => expect(result.current.ready).toBe(false));
  });
});
