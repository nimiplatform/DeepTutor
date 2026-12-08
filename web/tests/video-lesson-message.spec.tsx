import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChatStateAdapterProvider, useChatStateAdapter } from "@/features/chat/ChatStateAdapter";
import { AssistantMessage } from "@/features/chat/messages/ChatMessageList";
import type { StreamEvent } from "@/features/chat/model/protocol";
import { compactTracePreview } from "@/features/chat/trace/memory";
import { initI18n } from "@/i18n/init";
import {
  bindBrowserWorkspaceStorage,
  resetBrowserWorkspaceStorage,
} from "@/shared/storage/web-workspace";

initI18n("en");
const transport = vi.hoisted(() => ({ emit: undefined as undefined | ((e: StreamEvent) => void) }));
const shellState = vi.hoisted(() => ({
  current: null as null | {
    bootstrap?: { previewSandboxUrl?: string };
    snapshot?: { runtime?: { status?: string } };
    scope?: { viewKey: string } | null;
    addEventListener: (name: string, fn: EventListener) => void;
    removeEventListener: (name: string, fn: EventListener) => void;
  },
}));
vi.mock("@nimiplatform/app-shell", () => ({
  getNimiShell: () => shellState.current,
}));
vi.mock("@/features/chat/transport/UnifiedTurnClient", () => ({
  UnifiedTurnClient: class {
    connected = true;
    constructor(emit: typeof transport.emit) { transport.emit = emit; }
    connect() {}
    disconnect() {}
    send() {}
    setResumeState() {}
  },
}));
const summary = "Derivatives measure change; integrals measure accumulation.";
const url = "/files/outputs/workspace/chat/video_lesson/turn-1/artifacts/lesson.html";
function event(type: StreamEvent["type"], seq: number, metadata = {}, content = ""): StreamEvent {
  return { type, seq, metadata, content, source: "video_lesson", stage: "render_output", timestamp: Date.now() / 1000,
    session_id: "session-1", turn_id: "turn-1" };
}
const result = event("result", 3, {
  title: "Calculus", response: summary,
  artifacts: [{ type: "html", url, filename: "lesson.html" }],
  code: { language: "tsx", content: "export const Lesson = () => null;" },
  render: { duration_seconds: 90, attempts: [{ stage: "done", errors: [] }] },
});
const done = event("done", 4, { status: "completed", user_message_id: 1, assistant_message_id: 2 });
function Harness() {
  const { state, sendMessage, regenerateLastMessage } = useChatStateAdapter();
  const msg = state.messages.at(-1);
  return <>
    <button onClick={() => sendMessage("Explain calculus", undefined, undefined, undefined, undefined,
      { capability: "video_lesson" })}>Generate lesson</button>
    <button onClick={() => regenerateLastMessage()}>Regenerate lesson</button>
    <output data-testid="session-capability">{state.activeCapability ?? "chat"}</output>
    <output data-testid="capability">{msg?.capability}</output>
    {msg?.role === "assistant" && <AssistantMessage msg={msg} isStreaming={state.isStreaming} />}
  </>;
}

describe("video lesson result delivery", () => {
  it("shows the player after a one-turn capability finishes in a normal chat", async () => {
    render(<ChatStateAdapterProvider><Harness /></ChatStateAdapterProvider>);
    fireEvent.click(screen.getByText("Generate lesson"));
    await act(async () => {
      transport.emit?.(event("session", 1, { session_id: "session-1" }));
      transport.emit?.(event("content", 2, {}, summary));
      transport.emit?.(result);
      transport.emit?.(done);
    });
    expect(await screen.findByTitle("Calculus")).toHaveAttribute("src", expect.stringContaining(url));
    expect(screen.getByTestId("capability")).toHaveTextContent("video_lesson");
    expect(screen.getByTestId("session-capability")).toHaveTextContent("chat");
    fireEvent.click(screen.getByText("Regenerate lesson"));
    expect(screen.getByTestId("capability")).toHaveTextContent("video_lesson");
  });

  it("restores the player from the persisted result preview", async () => {
    const events = compactTracePreview([event("content", 2, {}, summary), result, done]).events;
    render(<AssistantMessage msg={{ capability: "video_lesson", content: summary, events }} isStreaming={false} />);
    expect(await screen.findByTitle("Calculus")).toHaveAttribute("src", expect.stringContaining(url));
  });

  it("recognizes an authoritative video result when the message still has the chat capability", async () => {
    render(<AssistantMessage msg={{ capability: "chat", content: summary, events: [result, done] }} isStreaming={false} />);
    expect(await screen.findByTitle("Calculus")).toHaveAttribute("src", expect.stringContaining(url));
  });
  it("finds the playable result after an intermediate result without a page", async () => {
    render(<AssistantMessage msg={{ capability: "video_lesson", content: summary,
      events: [event("result", 1, { response: "Planning" }), result, done] }} isStreaming={false} />);
    expect(await screen.findByTitle("Calculus")).toHaveAttribute("src", expect.stringContaining(url));
  });

  it("does not turn an ordinary HTML artifact into a video player", () => {
    render(<AssistantMessage msg={{ capability: "chat", content: summary,
      events: [{ ...result, source: "chat" }, done] }} isStreaming={false} />);
    expect(screen.queryByTitle("Calculus")).toBeNull();
  });

  it("does not point an empty artifact URL back at the app", () => {
    render(<AssistantMessage msg={{ capability: "video_lesson", content: summary,
      events: [event("result", 3, { title: "Calculus", artifacts: [{ type: "html", url: " " }] }), done] }} isStreaming={false} />);
    expect(screen.queryByTitle("Calculus")).toBeNull();
  });

  it("loads nested lesson HTML through tunnel apiFetch into the Hosted Web isolated preview sandbox via postMessage", async () => {
    const prevCarrier = process.env.NEXT_PUBLIC_NIMI_CARRIER;
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    process.env.NEXT_PUBLIC_NIMI_CARRIER = "web";
    shellState.current = {
      bootstrap: { previewSandboxUrl: "https://sandbox.nimi.xyz/frame" },
      snapshot: { runtime: { status: "connected" } },
      scope: { viewKey: "view-1" },
      addEventListener() {},
      removeEventListener() {},
    };
    resetBrowserWorkspaceStorage();
    bindBrowserWorkspaceStorage("b".repeat(64));
    URL.createObjectURL = vi.fn(() => "blob:deeptutor/download-lesson-1");
    URL.revokeObjectURL = vi.fn();
    const htmlPayload = "<!doctype html><body>Lesson</body>";
    const fetchSpy = vi.spyOn(window, "fetch").mockResolvedValue(
      new Response(htmlPayload, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );
    try {
      const view = render(
        <AssistantMessage msg={{ capability: "video_lesson", content: summary, events: [result, done] }} isStreaming={false} />,
      );
      const iframe = (await screen.findByTitle("Calculus")) as HTMLIFrameElement;
      expect(iframe).toHaveAttribute("src", "https://sandbox.nimi.xyz/frame");
      expect(iframe.getAttribute("src")).not.toMatch(/^blob:/);
      expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringMatching(/^\/files\/outputs\/file\?.*path=workspace%2Fchat%2Fvideo_lesson%2Fturn-1%2Fartifacts%2Flesson\.html/),
        expect.objectContaining({ credentials: "include", signal: expect.any(AbortSignal) }),
      );

      // Download anchor uses the revocable blob URL with a .html filename rather than navigating to a CSP-blocked blob tab.
      const downloadLink = view.container.querySelector("a[download]");
      expect(downloadLink).not.toBeNull();
      expect(downloadLink).toHaveAttribute("href", "blob:deeptutor/download-lesson-1");
      expect(downloadLink).toHaveAttribute("download", "lesson.html");
      expect(downloadLink).not.toHaveAttribute("target", "_blank");

      const postMessageSpy = vi.fn();
      const fakeFrameWindow = { postMessage: postMessageSpy } as unknown as Window;
      Object.defineProperty(iframe, "contentWindow", {
        configurable: true,
        value: fakeFrameWindow,
      });

      // Messages from an unrelated window must be ignored.
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: { type: "nimi:sandbox-ready" },
          }),
        );
      });
      expect(postMessageSpy).not.toHaveBeenCalled();

      // Authentic sandbox-ready message from the iframe triggers nimi:sandbox-render with the fetched HTML.
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: fakeFrameWindow,
            data: { type: "nimi:sandbox-ready" },
          }),
        );
      });
      expect(postMessageSpy).toHaveBeenCalledTimes(1);
      expect(postMessageSpy).toHaveBeenCalledWith(
        { type: "nimi:sandbox-render", html: htmlPayload },
        "*",
      );

      view.unmount();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:deeptutor/download-lesson-1");
    } finally {
      shellState.current = null;
      fetchSpy.mockRestore();
      resetBrowserWorkspaceStorage();
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
      if (prevCarrier === undefined) delete process.env.NEXT_PUBLIC_NIMI_CARRIER;
      else process.env.NEXT_PUBLIC_NIMI_CARRIER = prevCarrier;
    }
  });

  it("falls back to /__nimi/sandbox/frame in local web dev when previewSandboxUrl is absent", async () => {
    const prevCarrier = process.env.NEXT_PUBLIC_NIMI_CARRIER;
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    process.env.NEXT_PUBLIC_NIMI_CARRIER = "web";
    shellState.current = null;
    resetBrowserWorkspaceStorage();
    bindBrowserWorkspaceStorage("c".repeat(64));
    URL.createObjectURL = vi.fn(() => "blob:deeptutor/download-lesson-2");
    URL.revokeObjectURL = vi.fn();
    const fetchSpy = vi.spyOn(window, "fetch").mockResolvedValue(
      new Response("<!doctype html><body>Local Dev Lesson</body>", { status: 200 }),
    );
    try {
      const view = render(
        <AssistantMessage msg={{ capability: "video_lesson", content: summary, events: [result, done] }} isStreaming={false} />,
      );
      const iframe = await screen.findByTitle("Calculus");
      expect(iframe).toHaveAttribute("src", "/__nimi/sandbox/frame");
      view.unmount();
    } finally {
      fetchSpy.mockRestore();
      resetBrowserWorkspaceStorage();
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
      if (prevCarrier === undefined) delete process.env.NEXT_PUBLIC_NIMI_CARRIER;
      else process.env.NEXT_PUBLIC_NIMI_CARRIER = prevCarrier;
    }
  });

});
