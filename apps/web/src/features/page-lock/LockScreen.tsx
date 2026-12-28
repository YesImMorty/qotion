import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { IconKey } from "../../common/ui/index.ts";
import { canEncrypt } from "./crypto.ts";
import { lockMessage, NEEDS_HTTPS } from "./messages.ts";
import { PasswordField } from "./PasswordField.tsx";
import type { LockedSession } from "./sessionTypes.ts";

export function LockScreen({ session, unsaved }: { session: LockedSession; unsaved: boolean }): ReactElement {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const usable = canEncrypt();

  // After the disabled field is usable again, so the next try can be typed at once
  useEffect(() => {
    if (error !== null) input.current?.select();
  }, [error]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy || password === "") return;
    setBusy(true);
    setError(null);
    session.unlock(password).then(
      () => setPassword(""),
      (err: unknown) => {
        setBusy(false);
        setError(lockMessage(err));
      },
    );
  };

  return (
    <div className="lock-screen">
      <IconKey size={28} className="lock-screen__icon" />
      <p className="lock-screen__title">This page is locked</p>
      {usable ? (
        <form className="lock-screen__form" onSubmit={submit}>
          <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" inputRef={input} disabled={busy} />
          {error !== null && (
            <p className="lock-dialog__error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="lock-dialog__confirm" disabled={busy || password === ""}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
        </form>
      ) : (
        <p className="lock-screen__hint">{NEEDS_HTTPS}</p>
      )}
      {unsaved && <UnsavedNote session={session} />}
    </div>
  );
}

function UnsavedNote({ session }: { session: LockedSession }): ReactElement {
  return (
    <p className="lock-screen__hint" role="status">
      This browser has edits to this page that are not on the server yet. Unlock the page to save them.{" "}
      {!session.hasUnsaved() && (
        <button type="button" className="lock-screen__discard" onClick={() => void session.discardLocalEdits()}>
          Discard them
        </button>
      )}
    </p>
  );
}
