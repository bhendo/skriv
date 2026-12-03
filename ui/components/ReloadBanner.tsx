import { type FC } from "react";

interface ReloadBannerProps {
  visible: boolean;
  onReload: () => void;
  onDismiss: () => void;
}

export const ReloadBanner: FC<ReloadBannerProps> = ({ visible, onReload, onDismiss }) => {
  if (!visible) return null;

  return (
    <div className="banner">
      <span>File changed on disk.</span>
      <div className="banner-actions">
        <button className="banner-action" onClick={onReload}>
          Reload
        </button>
        <button className="icon-btn" onClick={onDismiss} aria-label="Dismiss">
          &#x2715;
        </button>
      </div>
    </div>
  );
};
