import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { listen, unlisten, fireListeners, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ listen }) }));

import { useWindowEvent } from "../../hooks/useWindowEvent";

describe("useWindowEvent", () => {
  beforeEach(resetTauriMocks);

  it("subscribes once and delivers payloads to the latest handler", async () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = renderHook(({ handler }) => useWindowEvent("ping", handler), {
      initialProps: { handler: first },
    });
    rerender({ handler: latest });

    await act(() => fireListeners("ping", 42));
    expect(listen).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledWith(42);
  });

  it("unsubscribes on unmount", async () => {
    const { unmount } = renderHook(() => useWindowEvent("ping", vi.fn()));
    unmount();
    await vi.waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
  });
});
