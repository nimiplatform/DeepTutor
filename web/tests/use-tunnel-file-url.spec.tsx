import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeShell = {
  scope: { viewKey: string } | null;
  snapshot: { runtime: { status: string } };
  addEventListener: (name: string, fn: EventListener) => void;
  removeEventListener: (name: string, fn: EventListener) => void;
  emit: (name: string) => void;
};

let currentShell: FakeShell | null = null;

vi.mock("@nimiplatform/app-shell", () => ({
  getNimiShell: () => currentShell,
}));

import { downloadTunnelFile, useTunnelFileUrl } from "@/lib/use-tunnel-file-url";

function createFakeShell(status: string, hasScope = status === "connected"): FakeShell {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    scope: hasScope ? { viewKey: "view-1" } : null,
    snapshot: { runtime: { status } },
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
    emit(name) {
      for (const fn of listeners.get(name) ?? []) {
        fn(new Event(name));
      }
    },
  };
}

function Probe({ url }: { url: string | null }) {
  const resolved = useTunnelFileUrl(url);
  return <div data-testid="resolved">{resolved ?? ""}</div>;
}

describe("useTunnelFileUrl", () => {
  const originalCarrier = process.env.NEXT_PUBLIC_NIMI_CARRIER;
  const originalAltCarrier = process.env.NIMI_DEEPTUTOR_CARRIER;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_NIMI_CARRIER;
    delete process.env.NIMI_DEEPTUTOR_CARRIER;
    delete (window as { electronAPI?: unknown }).electronAPI;
    currentShell = null;
  });

  afterEach(() => {
    if (originalCarrier === undefined) {
      delete process.env.NEXT_PUBLIC_NIMI_CARRIER;
    } else {
      process.env.NEXT_PUBLIC_NIMI_CARRIER = originalCarrier;
    }
    if (originalAltCarrier === undefined) {
      delete process.env.NIMI_DEEPTUTOR_CARRIER;
    } else {
      process.env.NIMI_DEEPTUTOR_CARRIER = originalAltCarrier;
    }
    delete (window as { electronAPI?: unknown }).electronAPI;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("returns /api/* URLs untouched outside remote tunnel mode or when electronAPI is present", () => {
    const fetchSpy = vi.spyOn(window, "fetch");
    const desktopView = render(
      <Probe url="/api/knowledge-bases/kb1/file?path=paper.pdf" />,
    );
    expect(desktopView.getByTestId("resolved").textContent).toBe(
      "/api/knowledge-bases/kb1/file?path=paper.pdf",
    );
    desktopView.unmount();

    process.env.NEXT_PUBLIC_NIMI_CARRIER = "web";
    (window as { electronAPI?: unknown }).electronAPI = {};
    const electronView = render(
      <Probe url="/api/knowledge-bases/kb1/file?path=paper.pdf" />,
    );
    expect(electronView.getByTestId("resolved").textContent).toBe(
      "/api/knowledge-bases/kb1/file?path=paper.pdf",
    );
    electronView.unmount();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("passes through blob:, data:, and external URLs untouched in remote tunnel mode", () => {
    process.env.NEXT_PUBLIC_NIMI_CARRIER = "web";
    const fetchSpy = vi.spyOn(window, "fetch");
    for (const url of [
      "blob:https://example.test/1",
      "data:image/png;base64,AA==",
      "https://cdn.example.test/a.png",
    ]) {
      const view = render(<Probe url={url} />);
      expect(view.getByTestId("resolved").textContent).toBe(url);
      view.unmount();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fetches /api/* via window.fetch, produces a blob: URL, and revokes on nimi:revoked and unmount", async () => {
    process.env.NEXT_PUBLIC_NIMI_CARRIER = "web";
    currentShell = createFakeShell("connected");
    let seq = 0;
    URL.createObjectURL = vi.fn(() => `blob:deeptutor/file-${++seq}`);
    const revokeSpy = vi.fn();
    URL.revokeObjectURL = revokeSpy;
    const fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async () =>
      new Response(new Blob(["%PDF-1.7"], { type: "application/pdf" }), {
        status: 200,
      }),
    );

    const view = render(
      <Probe url="/api/knowledge-bases/kb1/file?path=paper.pdf" />,
    );
    await waitFor(() => {
      expect(view.getByTestId("resolved").textContent).toBe(
        "blob:deeptutor/file-1",
      );
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/knowledge-bases/kb1/file?path=paper.pdf",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    act(() => {
      window.dispatchEvent(new CustomEvent("nimi:revoked"));
    });
    expect(revokeSpy).toHaveBeenCalledWith("blob:deeptutor/file-1");
    expect(view.getByTestId("resolved").textContent).toBe("");
    view.unmount();

    const secondView = render(
      <Probe url="/api/knowledge-bases/kb1/file?path=figure.png" />,
    );
    await waitFor(() => {
      expect(secondView.getByTestId("resolved").textContent).toBe(
        "blob:deeptutor/file-2",
      );
    });
    secondView.unmount();
    expect(revokeSpy).toHaveBeenCalledWith("blob:deeptutor/file-2");
  });

  it("retries after transient 503 on reconnect without refetching once loaded", async () => {
    process.env.NEXT_PUBLIC_NIMI_CARRIER = "web";
    const shell = createFakeShell("reconnecting", false);
    currentShell = shell;
    URL.createObjectURL = vi.fn(() => "blob:deeptutor/recovered");
    URL.revokeObjectURL = vi.fn();

    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(new Blob(["%PDF-1.7"], { type: "application/pdf" }), {
          status: 200,
        }),
      );

    const view = render(
      <Probe url="/api/knowledge-bases/kb1/file?path=lecture.pdf" />,
    );
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    expect(view.getByTestId("resolved").textContent).toBe("");

    // State change while still disconnected must not retry yet.
    act(() => {
      shell.emit("nimi:state-change");
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Reconnect triggers automatic retry and resolves blob URL.
    shell.snapshot.runtime.status = "connected";
    shell.scope = { viewKey: "view-1" };
    act(() => {
      shell.emit("nimi:state-change");
    });

    await waitFor(() => {
      expect(view.getByTestId("resolved").textContent).toBe(
        "blob:deeptutor/recovered",
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Further state changes once loaded must not trigger another fetch.
    act(() => {
      shell.emit("nimi:state-change");
      shell.emit("nimi:scope-change");
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    view.unmount();
  });

  it("downloads tunnel files through window.fetch or reuses an existing blob URL", async () => {
    URL.createObjectURL = vi.fn(() => "blob:deeptutor/download-1");
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValue(
        new Response(new Blob(["hello"], { type: "text/plain" }), {
          status: 200,
        }),
      );

    await downloadTunnelFile(
      "/api/knowledge-bases/kb1/file?path=notes.txt",
      "notes.txt",
      "blob:deeptutor/existing",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalledTimes(1);

    await downloadTunnelFile(
      "/api/knowledge-bases/kb1/file?path=notes.txt",
      "notes.txt",
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });
});
