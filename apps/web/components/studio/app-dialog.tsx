"use client";

import { useEffect, useRef, useState } from "react";

type DialogReq =
  | {
      kind: "confirm";
      message: string;
      okLabel?: string;
      danger?: boolean;
      resolve: (value: boolean) => void;
    }
  | {
      kind: "prompt";
      message: string;
      initial: string;
      okLabel?: string;
      maxLength?: number;
      resolve: (value: string | null) => void;
    };

let activeListener: ((req: DialogReq) => void) | null = null;
const pendingQueue: DialogReq[] = [];

function enqueue(req: DialogReq) {
  if (activeListener) activeListener(req);
  else pendingQueue.push(req);
}

export function askConfirm(
  message: string,
  options?: { okLabel?: string; danger?: boolean },
): Promise<boolean> {
  return new Promise((resolve) => {
    enqueue({
      kind: "confirm",
      message,
      okLabel: options?.okLabel,
      danger: options?.danger ?? /delete|remove|clear|suspend|discard|leave/i.test(message),
      resolve,
    });
  });
}

export function askPrompt(
  message: string,
  initial = "",
  options?: { okLabel?: string; maxLength?: number },
): Promise<string | null> {
  return new Promise((resolve) => {
    enqueue({
      kind: "prompt",
      message,
      initial,
      okLabel: options?.okLabel ?? "Save",
      maxLength: options?.maxLength ?? 50,
      resolve,
    });
  });
}

export function AppDialogHost() {
  const [req, setReq] = useState<DialogReq | null>(null);
  const [text, setText] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const queue = [...pendingQueue];
    pendingQueue.length = 0;
    const handler = (next: DialogReq) => {
      setReq((current) => {
        if (current) {
          pendingQueue.push(next);
          return current;
        }
        if (next.kind === "prompt") setText(next.initial);
        return next;
      });
    };
    activeListener = handler;
    for (const item of queue) handler(item);
    return () => {
      if (activeListener === handler) activeListener = null;
    };
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (req) {
      if (!el.open) el.showModal();
      if (req.kind === "prompt") {
        inputRef.current?.focus();
        inputRef.current?.select();
      } else {
        okRef.current?.focus();
      }
    } else if (el.open) {
      el.close();
    }
  }, [req]);

  function close(accepted: boolean) {
    if (!req) return;
    const current = req;
    const next = pendingQueue.shift() ?? null;
    if (!next && dialogRef.current?.open) dialogRef.current.close();
    if (next?.kind === "prompt") setText(next.initial);
    setReq(next);
    if (current.kind === "confirm") current.resolve(accepted);
    else current.resolve(accepted ? text : null);
  }

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      role="alertdialog"
      aria-label={req?.kind === "confirm" ? "Confirm action" : req?.message ?? "Dialog"}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close(false);
      }}
    >
      {req && (
        <form
          className="app-dialog-body"
          onSubmit={(e) => {
            e.preventDefault();
            close(true);
          }}
        >
          <p className="app-dialog-msg">{req.message}</p>
          {req.kind === "prompt" && (
            <input
              ref={inputRef}
              className="app-dialog-input"
              type="text"
              maxLength={req.maxLength}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Enter name"
            />
          )}
          <div className="app-dialog-actions">
            <button
              type="button"
              className="app-dialog-cancel"
              onClick={() => close(false)}
            >
              Cancel
            </button>
            <button
              ref={okRef}
              type="submit"
              className={
                req.kind === "confirm" && req.danger
                  ? "app-dialog-ok danger"
                  : "app-dialog-ok"
              }
            >
              {req.okLabel ?? (req.kind === "confirm" ? "Confirm" : "Save")}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
