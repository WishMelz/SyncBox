import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Moon, ShieldCheck, Sun } from 'lucide-react';
import { BrandIcon } from '@/components/ui/brand-icon';
import { Button } from '@/components/ui/button';
import { toggleTheme, useThemeMode } from '@/lib/theme';
import { ApiError } from '@/services/api';
import { authApi, type Session } from '@/services/auth';

type LoginField = 'username' | 'password' | 'confirmPassword' | 'code';
type FieldErrors = Partial<Record<LoginField, string>>;

export function LoginPage({
  onLogin,
}: {
  onLogin: (s: Session, remember: boolean) => Promise<void>;
}) {
  const [twoFactor, setTwoFactor] = useState(false);
  const [register, setRegister] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [, , resolvedTheme] = useThemeMode();

  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  async function loadStatus() {
    setError('');
    setReady(false);
    try {
      const status = await authApi.status();
      setRegister(!status.initialized);
      setReady(true);
    } catch {
      setError('暂时无法连接服务器，请检查网络或服务状态后重试。');
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  function clearFieldError(field: LoginField) {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function validateField(field: LoginField, form: HTMLFormElement): string | undefined {
    const data = new FormData(form);
    const username = String(data.get('username') ?? '').trim();
    const password = String(data.get('password') ?? '');
    const confirmPassword = String(data.get('confirmPassword') ?? '');
    const code = String(data.get('code') ?? '').trim();

    if (field === 'username') {
      if (!username) return '请输入用户名。';
      return undefined;
    }
    if (field === 'password') {
      if (!password) return '请输入密码。';
      if (password.length < 6) return '密码长度至少为 6 位。';
      return undefined;
    }
    if (field === 'confirmPassword' && register) {
      if (!confirmPassword) return '请再次输入密码以确认。';
      if (confirmPassword !== password) return '两次输入的密码不一致。';
      return undefined;
    }
    if (field === 'code' && !register && twoFactor) {
      if (!code) return '请输入 6 位动态码或恢复码。';
      return undefined;
    }
    return undefined;
  }

  function handleFieldBlur(field: LoginField, form: HTMLFormElement | null) {
    if (!form) return;
    const message = validateField(field, form);
    setFieldErrors((prev) => {
      if (prev[field] === message) return prev;
      const next = { ...prev };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fieldsToCheck: LoginField[] = ['username', 'password'];
    if (register) fieldsToCheck.push('confirmPassword');
    if (!register && twoFactor) fieldsToCheck.push('code');

    const nextErrors: FieldErrors = {};
    for (const field of fieldsToCheck) {
      const msg = validateField(field, form);
      if (msg) nextErrors[field] = msg;
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setError('');
      const focusOrder: [LoginField, HTMLInputElement | null][] = [
        ['username', usernameRef.current],
        ['password', passwordRef.current],
        ['confirmPassword', confirmPasswordRef.current],
        ['code', codeRef.current],
      ];
      const firstInvalid = focusOrder.find(([key]) => Boolean(nextErrors[key]))?.[1];
      firstInvalid?.focus();
      return;
    }

    const data = new FormData(form);
    setFieldErrors({});
    setBusy(true);
    setError('');
    try {
      const s = register
        ? await authApi.setup(String(data.get('username')), String(data.get('password')))
        : await authApi.login(
            String(data.get('username')),
            String(data.get('password')),
            String(data.get('code') ?? '').trim(),
          );
      setRegister(false);
      setTwoFactor(false);
      await onLogin(s, remember);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TWO_FACTOR_REQUIRED') {
        setTwoFactor(true);
        setError('密码已验证，请输入验证器动态码或恢复码。');
      } else {
        if (e instanceof ApiError && e.status === 409) {
          setRegister(false);
        }
        setError(e instanceof ApiError ? e.message : '无法完成登录，请检查网络后重试。');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <header className="login-topbar">
        <div className="brand">
          <BrandIcon size={28} />
          SyncBox
        </div>
        <button
          type="button"
          className="theme-toggle-btn"
          aria-label={resolvedTheme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
          title={resolvedTheme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
          onClick={toggleTheme}
        >
          {resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </header>

      <main className="login-main">
        <section className="login-card" aria-labelledby="login-heading">
          <h1 id="login-heading" className="login-title">
            {!ready ? '连接你的工作台' : register ? '初始化私人空间' : '登录 SyncBox'}
          </h1>
          <p className="login-subtitle">
            {!ready
              ? error
                ? '连接未完成，请检查下方提示后重试。'
                : '正在检查服务状态，请稍候。'
              : register
                ? '首次使用请设置用户名和密码，其他设备使用同一账号登录。'
                : '个人多端文案与密钥同步工作台，一次登录长期保持。'}
          </p>

          <form onSubmit={submit} noValidate className="login-form-fields">
            <div className="login-field">
              <label htmlFor="login-username" className="field-label">
                用户名
              </label>
              <input
                ref={usernameRef}
                id="login-username"
                name="username"
                type="text"
                className="login-input"
                required
                autoComplete="username"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="next"
                maxLength={254}
                placeholder={register ? '设置用户名' : '输入用户名'}
                aria-invalid={fieldErrors.username ? true : undefined}
                aria-describedby={fieldErrors.username ? 'login-username-error' : undefined}
                onChange={() => clearFieldError('username')}
                onBlur={(event) => handleFieldBlur('username', event.currentTarget.form)}
              />
              {fieldErrors.username && (
                <p id="login-username-error" role="alert" className="login-field-error">
                  {fieldErrors.username}
                </p>
              )}
            </div>

            <div className="login-field">
              <label htmlFor="login-password" className="field-label">
                密码
              </label>
              <div className="password-input-wrap">
                <input
                  ref={passwordRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  className="login-input"
                  minLength={6}
                  maxLength={128}
                  required
                  autoComplete={register ? 'new-password' : 'current-password'}
                  enterKeyHint={register || twoFactor ? 'next' : 'done'}
                  placeholder={register ? '设置密码，至少 6 位' : '输入密码'}
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                  onChange={() => clearFieldError('password')}
                  onBlur={(event) => handleFieldBlur('password', event.currentTarget.form)}
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  title={showPassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {fieldErrors.password && (
                <p id="login-password-error" role="alert" className="login-field-error">
                  {fieldErrors.password}
                </p>
              )}
            </div>

            {register && (
              <div className="login-field">
                <label htmlFor="login-confirm-password" className="field-label">
                  确认密码
                </label>
                <input
                  ref={confirmPasswordRef}
                  id="login-confirm-password"
                  name="confirmPassword"
                  type={showPassword ? 'text' : 'password'}
                  className="login-input"
                  required
                  minLength={6}
                  maxLength={128}
                  autoComplete="new-password"
                  enterKeyHint="done"
                  placeholder="再次输入密码"
                  aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                  aria-describedby={
                    fieldErrors.confirmPassword ? 'login-confirm-password-error' : undefined
                  }
                  onChange={() => clearFieldError('confirmPassword')}
                  onBlur={(event) => handleFieldBlur('confirmPassword', event.currentTarget.form)}
                />
                {fieldErrors.confirmPassword && (
                  <p id="login-confirm-password-error" role="alert" className="login-field-error">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>
            )}

            {!register && twoFactor && (
              <div className="login-field">
                <label htmlFor="login-code" className="field-label">
                  两步验证码
                </label>
                <input
                  ref={codeRef}
                  id="login-code"
                  name="code"
                  type="text"
                  className="login-input"
                  autoFocus
                  autoComplete="one-time-code"
                  spellCheck={false}
                  autoCapitalize="none"
                  enterKeyHint="done"
                  required
                  maxLength={40}
                  placeholder="输入 6 位动态码或备用恢复码"
                  aria-invalid={fieldErrors.code ? true : undefined}
                  aria-describedby={
                    fieldErrors.code ? 'login-code-error login-code-hint' : 'login-code-hint'
                  }
                  onChange={() => clearFieldError('code')}
                  onBlur={(event) => handleFieldBlur('code', event.currentTarget.form)}
                />
                <p id="login-code-hint" className="login-field-hint">
                  密码已验证。请输入验证器中的 6 位动态码，或一个未使用的恢复码。
                </p>
                {fieldErrors.code && (
                  <p id="login-code-error" role="alert" className="login-field-error">
                    {fieldErrors.code}
                  </p>
                )}
              </div>
            )}

            <label className="remember-login">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              <span>在此设备保持登录（直到主动退出）</span>
            </label>

            {error && (
              <p role="alert" className="error-note">
                {error}
              </p>
            )}

            <Button type="submit" className="w-full h-10" disabled={busy || !ready}>
              {busy ? (register ? '正在设置…' : '正在登录…') : register ? '设置并进入' : '登录'}
              <ArrowRight size={16} />
            </Button>
          </form>

          {!ready && (
            <button type="button" className="login-reconnect-btn" onClick={loadStatus}>
              重新连接
            </button>
          )}

          <footer className="login-server-meta">
            <span>
              服务器 <code>{window.location.host}</code>
            </span>
            <span className="login-privacy-note">
              <ShieldCheck size={14} aria-hidden="true" />
              私有部署
            </span>
          </footer>
        </section>
      </main>
    </div>
  );
}
