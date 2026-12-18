import { useState } from "react";
import { withS3Scheme } from "../utils/path";
import { Dialog } from "./Dialog";
import {
  S3_ROOT,
  isMarkdownLocation,
  normalizeS3Location,
  parentS3Location,
  useS3Browser,
  type S3BrowserView,
} from "../hooks/useS3Browser";

interface S3OpenDialogProps {
  /** Open the markdown object at this `s3://` location. */
  onOpen: (path: string) => void;
  onClose: () => void;
}

/** The value of the profile select that stands for "let the AWS chain pick". */
const DEFAULT_PROFILE = "";

function StatusLine({ view }: { view: S3BrowserView }) {
  switch (view.status) {
    case "loading":
      return <div className="sidebar-empty">Loading…</div>;
    case "error":
      return (
        <div className="s3-error" role="alert">
          {view.message}
        </div>
      );
    case "no-bucket-list":
      return (
        <div className="sidebar-empty">
          This profile can’t list buckets. Type a location, like s3://bucket/notes/.
        </div>
      );
    case "listed": {
      const { folders, files, truncated } = view.listing;
      if (folders.length === 0 && files.length === 0) {
        return <div className="sidebar-empty">No folders or markdown files here</div>;
      }
      return truncated ? <div className="sidebar-empty">Showing only the first entries</div> : null;
    }
  }
}

/**
 * File › Open from S3… (#180): browse the buckets the chosen AWS profile can
 * reach and open a markdown object. The system file dialog can't show S3.
 */
export function S3OpenDialog({ onOpen, onClose }: S3OpenDialogProps) {
  const { profiles, location, view, navigate, selectProfile } = useS3Browser();
  const [input, setInput] = useState(location);

  const go = (target: string) => {
    setInput(target);
    void navigate(target);
  };

  const submit = () => {
    if (isMarkdownLocation(input)) {
      onOpen(withS3Scheme(input));
    } else {
      go(normalizeS3Location(input));
    }
  };

  const listing = view.status === "listed" ? view.listing : null;

  return (
    <Dialog title="Open from S3" className="s3-dialog" onClose={onClose}>
      <label className="s3-field">
        <span>AWS profile</span>
        <select
          value={profiles.selected ?? DEFAULT_PROFILE}
          onChange={(e) => void selectProfile(e.target.value || null)}
        >
          <option value={DEFAULT_PROFILE}>Default</option>
          {profiles.profiles.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <form
        className="s3-field"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          className="search-input"
          aria-label="S3 location"
          placeholder="s3://bucket/folder/"
          value={input}
          autoFocus
          spellCheck={false}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit">Go</button>
      </form>
      <div className="s3-list" aria-label="S3 folder">
        {location !== S3_ROOT && (
          <button className="sidebar-item s3-folder" onClick={() => go(parentS3Location(location))}>
            ↑ Up
          </button>
        )}
        {listing?.folders.map((folder) => (
          <button
            key={folder.path}
            className="sidebar-item s3-folder"
            title={folder.path}
            onClick={() => go(folder.path)}
          >
            {folder.name}/
          </button>
        ))}
        {listing?.files.map((file) => (
          <button
            key={file.path}
            className="sidebar-item"
            title={file.path}
            onClick={() => onOpen(file.path)}
          >
            {file.name}
          </button>
        ))}
        <StatusLine view={view} />
      </div>
    </Dialog>
  );
}
