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
 * Modale commune à toute l'application.
 * Sur mobile, elle devient une feuille basse compacte plein écran avec zones
 * sûres iOS ; sur ordinateur, une boîte centrée classique.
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
      className="modal-overlay-sheet fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm md:items-center md:p-4"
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
        className={`modal-panel relative flex max-h-[calc(100dvh-0.75rem)] w-full ${maxWidth} flex-col overflow-hidden rounded-t-2xl border border-[rgba(255,255,255,0.1)] bg-[#141414] shadow-2xl md:max-h-[90vh] md:rounded-xl`}
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/15 md:hidden"
        />
        <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-2 md:px-6 md:pb-0 md:pt-6">
          <div className="min-w-0 pt-1 md:pt-0">
            <h2
              id={titleId}
              className="break-words text-base font-semibold text-[#f5f5f5] md:text-lg"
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
            className="modal-close inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#8a8a8a] transition-colors hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5] disabled:cursor-not-allowed disabled:opacity-40 md:h-8 md:w-8 md:rounded-lg"
          >
            <X className="h-5 w-5 md:h-4 md:w-4" />
          </button>
        </div>
        <div className="modal-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-3 md:px-6 md:pb-6 md:pt-4">
          {children}
        </div>
        {footer && (
          <div className="modal-footer-safe flex flex-wrap items-center justify-end gap-2 border-t border-[rgba(255,255,255,0.08)] px-4 pt-3 md:px-6 md:py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;
