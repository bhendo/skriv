import { type FC } from "react";

interface ErrorBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export const ErrorBanner: FC<ErrorBannerProps> = ({ message, onDismiss }) => {
  if (!message) return null;

  return (
    <div
      style={{
        padding: "8px 16px",
        backgroundColor: "var(--skriv-color-surface-low)",
        borderBottom: "1px solid var(--skriv-color-outline)",
        color: "var(--skriv-color-error)",
        fontSize: 13,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
      }}
    >
      <span>{message}</span>
      <button
        onClick={onDismiss}
        style={{
          background: "none",
          border: "none",
          cursor: "pointer",
          color: "var(--skriv-color-error)",
          fontSize: 16,
        }}
      >
        x
      </button>
    </div>
  );
};
