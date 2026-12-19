import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

export const ErrorBanner: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <div
    role="alert"
    className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
  >
    {children}
  </div>
);

export const NoticeBanner: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <div
    role="status"
    className="rounded-lg border border-[#c8a55e]/30 bg-[#c8a55e]/10 px-4 py-3 text-sm text-[#e6cf9a]"
  >
    {children}
  </div>
);

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalProps {
  open?: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  maxWidth?: string;
  closeDisabled?: boolean;
  /** Nom accessible du dialogue quand le titre seul ne suffit pas. */
  ariaLabel?: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Modale commune à toute l'application : titre sans logo, largeur adaptée au
 * contenu, hauteur limitée à l'écran avec corps défilant, fermeture par la
 * croix, Échap ou clic à l'extérieur, focus piégé dans le dialogue.
 */
const Modal: React.FC<ModalProps> = ({
  open = true,
  title,
  subtitle,
  maxWidth = "max-w-lg",
  closeDisabled = false,
  ariaLabel,
  onClose,
  footer,
  children,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (!dialog.contains(document.activeElement)) {
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      const initialTarget =
        dialog.querySelector<HTMLElement>("[data-autofocus]") ||
        focusable[0] ||
        dialog;
      initialTarget.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !dialog.contains(document.activeElement)
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialog.contains(document.activeElement)
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !closeDisabled) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeDisabled, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : titleId}
        tabIndex={-1}
        className={`relative flex max-h-[90vh] w-full ${maxWidth} flex-col overflow-hidden rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#141414] shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="break-words text-lg font-semibold text-[#f5f5f5]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-xs text-[#8a8a8a]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Fermer"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8a8a8a] transition-colors hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
          {children}
        </div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[rgba(255,255,255,0.08)] px-5 py-3 sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;
