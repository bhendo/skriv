import { afterEach } from "vitest";

// Testing Library unmounts what a test rendered only when Vitest runs with
// globals, which this project doesn't. Files on the node environment have
// nothing to unmount and skip loading React DOM.
if (typeof document !== "undefined") {
  const { cleanup } = await import("@testing-library/react");
  afterEach(cleanup);
}
