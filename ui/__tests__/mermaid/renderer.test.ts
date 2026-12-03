import { describe, it, expect, vi, beforeEach } from "vitest";

const initialize = vi.hoisted(() => vi.fn());
vi.mock("mermaid", () => ({ default: { initialize, render: vi.fn() } }));

/** A fresh renderer module, so each test starts with mermaid unloaded. */
async function freshRenderer() {
  vi.resetModules();
  return import("../../mermaid/renderer");
}

beforeEach(() => {
  initialize.mockReset();
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
});

describe("loadMermaid (#118)", () => {
  it("loads and initializes mermaid once, on first use", async () => {
    const { loadMermaid } = await freshRenderer();
    expect(initialize).not.toHaveBeenCalled();

    const [a, b] = await Promise.all([loadMermaid(), loadMermaid()]);
    expect(a).toBe(b);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize.mock.calls[0][0]).toMatchObject({ securityLevel: "strict" });
  });

  it("retries after a failed load instead of caching the failure", async () => {
    const { loadMermaid } = await freshRenderer();
    initialize.mockImplementationOnce(() => {
      throw new Error("load failed");
    });
    await expect(loadMermaid()).rejects.toThrow("load failed");

    await expect(loadMermaid()).resolves.toBeDefined();
    expect(initialize).toHaveBeenCalledTimes(2);
  });
});

describe("reinitMermaid", () => {
  it("doesn't load mermaid for a theme change before any diagram", async () => {
    const { reinitMermaid, registerThemeRerender } = await freshRenderer();
    const rerender = vi.fn();
    registerThemeRerender(rerender);

    reinitMermaid();
    await new Promise((resolve) => setTimeout(resolve));
    expect(initialize).not.toHaveBeenCalled();
    expect(rerender).not.toHaveBeenCalled();
  });

  it("handles a theme change during a load that fails", async () => {
    const { loadMermaid, reinitMermaid } = await freshRenderer();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    initialize.mockImplementationOnce(() => {
      throw new Error("load failed");
    });
    const load = loadMermaid();
    reinitMermaid();

    await expect(load).rejects.toThrow("load failed");
    // Vitest fails the run on an unhandled rejection; the failure is logged.
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });

  it("re-initializes and re-renders every diagram once mermaid is loaded", async () => {
    const { loadMermaid, reinitMermaid, registerThemeRerender, cacheSvg, getCachedSvg } =
      await freshRenderer();
    await loadMermaid();
    const rerender = vi.fn();
    registerThemeRerender(rerender);
    cacheSvg("graph TD", "<svg/>");

    reinitMermaid();
    // Colors are baked into cached SVGs, so the cache empties right away.
    expect(getCachedSvg("graph TD")).toBeUndefined();
    await vi.waitFor(() => expect(rerender).toHaveBeenCalledTimes(1));
    expect(initialize).toHaveBeenCalledTimes(2);
  });
});
