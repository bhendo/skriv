import { type FC } from "react";

interface ErrorBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export const ErrorBanner: FC<ErrorBannerProps> = ({ message, onDismiss }) => {
  if (!message) return null;

  return (
    <div className="banner error" role="alert">
      <span>{message}</span>
      <button className="icon-btn" onClick={onDismiss} aria-label="Dismiss">
        &#x2715;
      </button>
    </div>
  );
};
