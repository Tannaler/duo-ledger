import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** 点按时轻轻震一下，手机不支持就什么都不做 */
export function buzz() {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* 不支持震动 */
  }
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
  tall = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  tall?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return createPortal(
    <>
      <div className={`ui-veil ${open ? "on" : ""}`} onClick={onClose} aria-hidden="true" />
      <div className={`ui-sheet ${open ? "on" : ""} ${tall ? "tall" : ""}`} role="dialog" aria-modal="true" aria-hidden={!open}>
        <button className="ui-sheet-grab" onClick={onClose} aria-label="收起" />
        {title && <h3 className="ui-sheet-title">{title}</h3>}
        {open && <div className="ui-sheet-body">{children}</div>}
      </div>
    </>,
    document.body
  );
}

type ShowToast = (text: string, undo?: () => void) => void;

const ToastContext = createContext<ShowToast>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ text: string; undo?: () => void; on: boolean }>({ text: "", on: false });
  const timer = useRef<number | undefined>(undefined);

  const show = useCallback<ShowToast>((text, undo) => {
    window.clearTimeout(timer.current);
    setState({ text, undo, on: true });
    timer.current = window.setTimeout(() => setState((s) => ({ ...s, on: false })), 3200);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {createPortal(
        <div className={`ui-toast ${state.on ? "on" : ""}`} role="status">
          <span>{state.text}</span>
          {state.undo && (
            <button
              onClick={() => {
                state.undo?.();
                setState((s) => ({ ...s, on: false }));
              }}
            >
              撤销
            </button>
          )}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ShowToast {
  return useContext(ToastContext);
}
