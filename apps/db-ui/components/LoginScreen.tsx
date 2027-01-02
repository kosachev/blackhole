import { useEffect, useRef, useState } from "preact/hooks";

import { BusyButton } from "../../shared/components/BusyButton";
import { BrandMarkIcon, EyeIcon, EyeOffIcon } from "../../shared/components/Icons";
import { loginRequest } from "../api";

export type LoginScreenProps = {
  initialError?: string;
  onSuccess: (token: string) => void;
};

export function LoginScreen({ initialError = "", onSuccess }: LoginScreenProps) {
  const [password, setPassword] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.type = revealed ? "text" : "password";
    }
  }, [revealed]);

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const token = await loginRequest(password);
      setPassword("");
      setRevealed(false);
      onSuccess(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка входа.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand">
          <BrandMarkIcon size={18} />
          <span>GERDA</span>
          <span class="slash" aria-hidden="true">
            /
          </span>
          <span class="muted">Отчёты</span>
        </div>
        <h1>Вход</h1>
        <form class="auth-form" onSubmit={(e) => void handleSubmit(e)}>
          <label class="field">
            <span>Пароль</span>
            <div class="input-wrap">
              <input
                ref={inputRef}
                type="password"
                autocomplete="current-password"
                required
                maxLength={1024}
                value={password}
                onInput={(e) => setPassword(e.currentTarget.value)}
              />
              <button
                type="button"
                class="btn-inline"
                aria-label={revealed ? "Скрыть пароль" : "Показать пароль"}
                aria-pressed={revealed}
                title={revealed ? "Скрыть пароль" : "Показать пароль"}
                onClick={() => setRevealed((prev) => !prev)}
              >
                {revealed ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
          </label>
          <BusyButton type="submit" class="btn-primary full" busy={busy} busyLabel="Вход…">
            Войти
          </BusyButton>
        </form>
        {error ? (
          <p class="alert alert-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
