import { type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * The plugin commands src-tauri/capabilities/default.json lets the webview
 * call, worked out from Tauri's ACL manifest by a Rust test
 * (src-tauri/src/e2e_permissions.rs), which also keeps this list current.
 */
const GRANTED_COMMANDS: string[] = JSON.parse(
  readFileSync(new URL("./granted-commands.json", import.meta.url), "utf8")
);
/** A write captured by the mocked write_file / write_new_file commands. */
export interface MockWrite {
  path: string;
  content: string;
}

/** A dialog the app showed: a file dialog with where it starts, or a message box. */
export interface MockDialog {
  kind: "open" | "save" | "message";
  defaultPath?: string;
}

declare global {
  // Mock globals injected into the page; scoped to the e2e tsconfig project.
  interface Window {
    __TAURI_MOCK_WRITES__?: MockWrite[];
    __TAURI_MOCK_OPENED_URLS__?: string[];
    __TAURI_MOCK_DIALOGS__?: MockDialog[];
    __TAURI_MOCK_EMIT__?: (event: string, payload?: unknown) => void;
    __TAURI_MOCK_FILES__?: Record<string, string>;
    __TAURI_MOCK_CLOSED__?: boolean;
    __TAURI_INTERNALS__?: unknown;
    __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown;
  }
}

/**
 * Mock responses keyed by Tauri command name.
 * Tests configure this before navigating.
 */
export interface TauriMockConfig {
  /** Response for get_opened_file — default: null (no file on launch) */
  openedFile?: string | null;
  /** Response for open_document — default: empty string */
  fileContent?: string;
  /** Per-path open_document responses — takes precedence over fileContent */
  fileContents?: Record<string, string>;
  /** Whether write_file should succeed — default: true */
  writeShouldSucceed?: boolean;
  /** Response for clipboard readText — default: "" (empty clipboard) */
  clipboardText?: string;
  /**
   * What folders hold, by location: a local directory (`/notes`) or an S3
   * folder (`s3://bucket/prefix/`). list_document_folder and list_folder
   * answer from it — default: every folder is empty
   */
  folders?: Record<string, MockFolder>;
  /** Response for get_recent_files — default: [] */
  recentFiles?: string[];
  /** Button label returned by plugin:dialog|message — default: "Ok" */
  messageResponse?: string;
  /** Response for list_s3_buckets; null when the profile may not list them — default: [] */
  s3Buckets?: string[] | null;
}

/**
 * One level of a folder. The mock adds the location, name and ancestors the
 * backend returns with it, derived from the location.
 */
export interface MockFolder {
  folders?: Array<{ name: string; path: string }>;
  files?: Array<{ name: string; path: string }>;
  truncated?: boolean;
  /** The folder can't be listed: listing it fails with this. */
  error?: string;
}

const DEFAULT_CONFIG: Required<TauriMockConfig> = {
  openedFile: null,
  fileContent: "",
  fileContents: {},
  writeShouldSucceed: true,
  clipboardText: "",
  folders: {},
  recentFiles: [],
  messageResponse: "Ok",
  s3Buckets: [],
};

/**
 * Injects the Tauri mock into the page before app code loads.
 * Call this before page.goto().
 *
 * This mocks `window.__TAURI_INTERNALS__` and `window.__TAURI_EVENT_PLUGIN_INTERNALS__`
 * which are required by `@tauri-apps/api/core`, `@tauri-apps/api/event`,
 * `@tauri-apps/api/window`, and `@tauri-apps/plugin-dialog`.
 */
export async function injectTauriMock(page: Page, config: TauriMockConfig = {}): Promise<void> {
  const merged = { ...DEFAULT_CONFIG, ...config, granted: GRANTED_COMMANDS };

  await page.addInitScript((cfg) => {
    const writes: Array<{ path: string; content: string }> = [];

    // Expose writes array so tests can read it
    window.__TAURI_MOCK_WRITES__ = writes;
    const openedUrls: string[] = [];
    window.__TAURI_MOCK_OPENED_URLS__ = openedUrls;
    const dialogs: MockDialog[] = [];
    window.__TAURI_MOCK_DIALOGS__ = dialogs;
    // Per-path contents open_document reads; tests may change them.
    const files: Record<string, string> = { ...cfg.fileContents };
    window.__TAURI_MOCK_FILES__ = files;

    // --- Callback system (mirrors @tauri-apps/api/mocks) ---
    const callbacks = new Map<number, (data: unknown) => void>();
    let nextEventId = 1;
    // Event listeners by event id, so tests can emit backend events.
    const listeners = new Map<number, { event: string; handler: number }>();
    window.__TAURI_MOCK_EMIT__ = (event, payload) => {
      for (const [id, listener] of listeners) {
        if (listener.event === event) callbacks.get(listener.handler)?.({ event, id, payload });
      }
    };

    function transformCallback(callback?: (data: unknown) => void, once = false): number {
      const identifier = crypto.getRandomValues(new Uint32Array(1))[0];
      callbacks.set(identifier, (data: unknown) => {
        if (once) {
          callbacks.delete(identifier);
        }
        if (callback) callback(data);
      });
      return identifier;
    }

    function unregisterCallback(id: number) {
      callbacks.delete(id);
    }

    // --- Folders, named as the backend names them ---
    /** The folder a document sits in. */
    function folderOf(doc: string): string {
      const cut = doc.lastIndexOf("/");
      if (doc.startsWith("s3://")) return doc.slice(0, cut + 1);
      return cut > 0 ? doc.slice(0, cut) : "/";
    }

    /** The folder above: none above the disk root or a bucket's root. */
    function parentOf(location: string): string | null {
      if (location.startsWith("s3://")) {
        const rest = location.slice("s3://".length).replace(/\/$/, "");
        const cut = rest.lastIndexOf("/");
        return cut < 0 ? null : `s3://${rest.slice(0, cut + 1)}`;
      }
      if (location === "/") return null;
      return location.slice(0, location.lastIndexOf("/")) || "/";
    }

    /** The folders above, nearest first. */
    function ancestorsOf(location: string): string[] {
      const above: string[] = [];
      for (let at = parentOf(location); at !== null; at = parentOf(at)) above.push(at);
      return above;
    }

    function listFolder(location: string) {
      const folder = cfg.folders[location] ?? {};
      // A command fails with its message, not an Error
      if (folder.error) throw folder.error;
      const segments = location.replace(/^s3:\/\//, "").split("/");
      return {
        location,
        name: segments.filter(Boolean).pop() ?? location,
        ancestors: ancestorsOf(location),
        folders: folder.folders ?? [],
        files: folder.files ?? [],
        truncated: folder.truncated ?? false,
      };
    }

    // --- Invoke handler ---
    async function invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
      // Plugin commands need a permission, as in the app.
      if (cmd.startsWith("plugin:") && !cfg.granted.includes(cmd)) {
        console.warn(
          `[tauri-mock] denied: ${cmd} isn't granted by src-tauri/capabilities/default.json ` +
            "(after changing it, refresh e2e/fixtures/granted-commands.json: " +
            "UPDATE_E2E_PERMISSIONS=1 cargo test e2e_permissions)"
        );
        throw new Error(`${cmd} not allowed by the capability`);
      }
      switch (cmd) {
        // App commands
        case "get_opened_file":
          return cfg.openedFile;

        case "open_document": {
          const path = args?.path as string;
          return files[path] ?? cfg.fileContent;
        }

        case "list_document_folder":
          return listFolder(folderOf(args?.path as string));

        case "list_folder":
          return listFolder(args?.location as string);

        case "get_recent_files":
          return cfg.recentFiles;

        case "focus_existing_window":
          return false;

        case "list_s3_buckets":
          return cfg.s3Buckets;

        case "list_aws_profiles":
          return { profiles: [], selected: null };

        case "set_aws_profile":
          return undefined;

        // Rust asks every window to close; this page is the only window.
        case "quit_app":
          window.__TAURI_MOCK_EMIT__?.("quit-requested");
          return undefined;

        case "close_window":
          window.__TAURI_MOCK_CLOSED__ = true;
          return undefined;

        case "write_file": {
          if (!cfg.writeShouldSucceed) {
            throw new Error("Mock write failure");
          }
          writes.push({
            path: (args?.path as string) ?? "",
            content: (args?.content as string) ?? "",
          });
          return undefined;
        }

        case "write_new_file": {
          writes.push({
            path: (args?.path as string) ?? "",
            content: (args?.content as string) ?? "",
          });
          return undefined;
        }

        // Mirrors the auto-save pref into the native menu checkbox; no
        // menu exists in the browser harness.
        case "sync_auto_save_menu":
          return undefined;

        // Path plugin — every directory helper multiplexes through this
        // command; answer only homeDir() (used for the abbreviated title)
        // so a future helper still hits the unhandled-command warning.
        case "plugin:path|resolve_directory": {
          const HOME_BASE_DIRECTORY = 21; // BaseDirectory.Home
          if (args?.directory === HOME_BASE_DIRECTORY) {
            return "/Users/test";
          }
          console.warn(`[tauri-mock] unhandled command: ${cmd}`, args);
          return null;
        }

        // Clipboard plugin
        case "plugin:clipboard-manager|read_text":
          return cfg.clipboardText;

        // Dialog plugin
        // File dialogs: recorded, then cancelled.
        case "plugin:dialog|open":
        case "plugin:dialog|save": {
          const options = args?.options as { defaultPath?: string } | undefined;
          dialogs.push({
            kind: cmd === "plugin:dialog|open" ? "open" : "save",
            defaultPath: options?.defaultPath,
          });
          return null;
        }

        case "plugin:dialog|message":
          dialogs.push({ kind: "message" });
          return cfg.messageResponse;

        // Event plugin — listen returns an event ID
        case "plugin:event|listen": {
          const id = nextEventId++;
          listeners.set(id, { event: args?.event as string, handler: args?.handler as number });
          return id;
        }

        case "plugin:event|unlisten":
          listeners.delete(args?.eventId as number);
          return undefined;

        // Window plugin
        case "plugin:window|set_title":
          return undefined;

        // Opener plugin
        case "plugin:opener|open_url":
          openedUrls.push(args?.url as string);
          return undefined;

        default:
          console.warn(`[tauri-mock] unhandled command: ${cmd}`, args);
          return null;
      }
    }

    // --- Set up __TAURI_INTERNALS__ ---
    window.__TAURI_INTERNALS__ = {
      invoke,
      transformCallback,
      unregisterCallback,
      callbacks,
      convertFileSrc: (filePath: string, protocol = "asset") => {
        const path = encodeURIComponent(filePath);
        return `${protocol}://localhost/${path}`;
      },
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { windowLabel: "main", label: "main" },
      },
    };

    // --- Set up __TAURI_EVENT_PLUGIN_INTERNALS__ ---
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (_event: string, eventId: number) => {
        unregisterCallback(eventId);
      },
    };
  }, merged);
}
