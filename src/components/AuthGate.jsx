import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { hasSupabaseConfig, supabase } from "../lib/supabase";
import { PasswordInput } from "./PasswordInput";

const PASSWORD_RESET_QUERY = "password-reset";
const PASSWORD_RESET_PATH = "/reset-password";
const PASSWORD_RESET_STORAGE_KEY = "aifit.password-reset-callback";

function getPasswordResetRedirectUrl() {
  const url = new URL(PASSWORD_RESET_PATH, window.location.origin);
  url.searchParams.set(PASSWORD_RESET_QUERY, "1");
  return url.toString();
}

function hasPasswordResetMarker() {
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return (
    window.location.pathname === PASSWORD_RESET_PATH ||
    window.sessionStorage.getItem(PASSWORD_RESET_STORAGE_KEY) === "1" ||
    searchParams.get(PASSWORD_RESET_QUERY) === "1" ||
    searchParams.get("type") === "recovery" ||
    hashParams.get("type") === "recovery"
  );
}

function clearPasswordResetMarker() {
  const url = new URL(window.location.href);
  window.sessionStorage.removeItem(PASSWORD_RESET_STORAGE_KEY);
  [
    PASSWORD_RESET_QUERY,
    "code",
    "error",
    "error_code",
    "error_description",
    "type",
  ].forEach((param) => url.searchParams.delete(param));

  if (url.hash) {
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
    [
      "access_token",
      "expires_at",
      "expires_in",
      "refresh_token",
      "token_type",
      "type",
    ].forEach((param) => hashParams.delete(param));
    const nextHash = hashParams.toString();
    url.hash = nextHash ? `#${nextHash}` : "";
  }

  window.history.replaceState({}, document.title, `/${url.search}${url.hash}`);
}

const AuthContext = createContext({
  session: null,
  signOut: async () => {},
  updatePassword: async () => {},
  goToHomepage: () => {},
  returnToApp: () => {},
  hasCloud: false,
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthGate({ children }) {
  const isPasswordResetLink = hasPasswordResetMarker();
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showAuthForm, setShowAuthForm] = useState(isPasswordResetLink);
  const [showHomepage, setShowHomepage] = useState(false);
  const [mode, setMode] = useState(isPasswordResetLink ? "update-password" : "sign-in");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(hasSupabaseConfig);
  const isUpdatingPassword = mode === "update-password";
  const needsPasswordResetSession = isUpdatingPassword && !session;

  useEffect(() => {
    if (!hasSupabaseConfig) {
      return;
    }

    let isMounted = true;

    if (isPasswordResetLink) {
      setMode("update-password");
      setShowAuthForm(true);
      setShowHomepage(false);
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      const isRecoveryEvent = event === "PASSWORD_RECOVERY";
      const shouldShowPasswordUpdate = isRecoveryEvent || hasPasswordResetMarker();

      if (shouldShowPasswordUpdate) {
        setMode("update-password");
        setShowAuthForm(true);
        setShowHomepage(false);
        if (isRecoveryEvent) {
          setMessage("Enter a new password to finish resetting your account.");
        }
      }

      setSession(nextSession);
      setLoading(false);
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!isMounted) {
        return;
      }

      if (error) {
        setMessage(error.message);
      } else {
        setSession(data.session);
        setShowHomepage(false);
      }
      setLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) {
      return;
    }

    if (isUpdatingPassword) {
      setShowAuthForm(true);
      setShowHomepage(false);
      return;
    }

    setShowHomepage(false);
    setShowAuthForm(false);
    setMessage("");
  }, [isUpdatingPassword, session]);

  const authValue = useMemo(
    () => ({
      session,
      signOut: handleSignOut,
      updatePassword: handleUpdatePassword,
      goToHomepage: () => setShowHomepage(true),
      returnToApp: () => setShowHomepage(false),
      hasCloud: hasSupabaseConfig,
    }),
    [session]
  );

  if (!hasSupabaseConfig) {
    return <AuthContext.Provider value={authValue}>{children}</AuthContext.Provider>;
  }

  async function handleMagicLink(event) {
    event.preventDefault();
    setMessage("");
    setLoading(true);

    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: window.location.origin,
      },
    });

    if (error) {
      setMessage(error.message);
    } else {
      setMessage("Check your email for the sign-in link.");
    }

    setLoading(false);
  }

  async function handlePasswordAuth(event) {
    event.preventDefault();
    setMessage("");

    if ((mode === "sign-up" || mode === "update-password") && password !== confirmPassword) {
      setMessage("Passwords do not match.");
      return;
    }

    setLoading(true);

    if (mode === "update-password" && !session) {
      setMessage("That reset link is expired or missing its recovery session. Request a new reset email.");
      setLoading(false);
      return;
    }

    const response =
      mode === "update-password"
        ? await handleUpdatePassword(password)
        : mode === "sign-up"
          ? await supabase.auth.signUp({ email, password })
          : await supabase.auth.signInWithPassword({ email, password });

    const { data, error } = response;

    if (error) {
      setMessage(error.message);
    } else {
      if (mode === "update-password") {
        clearPasswordResetMarker();
        setPassword("");
        setConfirmPassword("");
        setMode("sign-in");
        setShowAuthForm(false);
        setShowHomepage(false);
        setMessage("Password updated.");
        setLoading(false);
        return;
      }

      if (data.session) {
        setSession(data.session);
        setShowHomepage(false);
        setShowAuthForm(false);
      }

      setMessage(
        mode === "sign-up"
          ? "Account created. If email confirmation is required, check your inbox."
          : "Signed in."
      );
    }

    setLoading(false);
  }

  async function handleResetPassword(event) {
    event.preventDefault();
    setMessage("");
    setLoading(true);

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: getPasswordResetRedirectUrl(),
    });

    if (error) {
      setMessage(error.message);
    } else {
      setMessage("Password reset email sent.");
    }

    setLoading(false);
  }

  async function handleSignOut() {
    setSession(null);
    setShowHomepage(false);
    setMessage("");
    await supabase.auth.signOut();
  }

  async function handleUpdatePassword(nextPassword) {
    return supabase.auth.updateUser({ password: nextPassword });
  }

  if (loading) {
    return (
      <main className="app-shell">
        <section className="card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">AI Fit Cloud</p>
              <h2>Loading session</h2>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (!session || showHomepage) {
    if (!showAuthForm) {
      return (
        <main className="app-shell landing-shell">
          <section className="landing-hero card">
            <div className="button-row landing-top-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  if (session) {
                    setShowHomepage(false);
                    setShowAuthForm(false);
                    setMessage("");
                    return;
                  }

                  setMode("sign-in");
                  setShowAuthForm(true);
                }}
              >
                Open Dashboard
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setMode("sign-in");
                  setShowAuthForm(true);
                }}
              >
                Sign In / Create Account
              </button>
            </div>

            <div className="landing-hero-top" aria-hidden="true">
              <article className="landing-logo-stage">
                <img
                  className="landing-hero-image"
                  src="/homepageimage.png"
                  alt="AI Fit neon logo with flexing figure"
                />
              </article>
            </div>

            <div className="landing-copy">
              <h1 className="landing-title">Built for the version of you that actually follows through.</h1>
              <p className="landing-text">
                Track nutrition, macros, scale trend, and workouts in one dark, fast, high-signal
                system. No spreadsheet feel. No bloated fitness-app clutter.
              </p>
              <div className="landing-pill-row" aria-label="Core features">
                <span className="landing-pill">Nutrition</span>
                <span className="landing-pill">Macros</span>
                <span className="landing-pill">Weight</span>
                <span className="landing-pill">Workouts</span>
              </div>
            </div>

            <div className="landing-visual-grid" aria-hidden="true">
              <div className="landing-neon-metrics">
                <article className="landing-neon-card">
                  <div className="landing-neon-card__header">
                    <span className="landing-kicker">Daily target lock</span>
                    <strong>1,884 cal</strong>
                  </div>
                  <p>Protein 182g • Carbs 201g • Fat 58g</p>
                </article>
                <article className="landing-neon-card">
                  <div className="landing-neon-card__header">
                    <span className="landing-kicker">Weight trend</span>
                    <strong>-0.8 lb / week</strong>
                  </div>
                  <div className="landing-mini-chart">
                    <span />
                    <span />
                    <span />
                    <span />
                    <span />
                  </div>
                </article>
                <article className="landing-neon-card">
                  <div className="landing-neon-card__header">
                    <span className="landing-kicker">Workout flow</span>
                    <strong>Push A</strong>
                  </div>
                  <p>Rest timer, sets, reps, load, and history side by side.</p>
                </article>
              </div>
            </div>
          </section>

          <section className="card landing-section landing-section--accent">
            <div className="section-heading">
              <div>
                <p className="eyebrow">What it does</p>
                <h2>Everything you need to stay on track in one place.</h2>
              </div>
              <p className="muted">
                Instead of bouncing between notes, spreadsheets, and different apps, you can manage the whole day here.
              </p>
            </div>

            <div className="landing-feature-grid">
              <article className="summary-panel landing-feature-panel">
                <p className="eyebrow">Nutrition</p>
                <strong>Log meals fast and keep your macros tight</strong>
                <span>Track calories and macros with quick search, saved foods, meals, and restaurant options.</span>
              </article>
              <article className="summary-panel landing-feature-panel">
                <p className="eyebrow">Body weight</p>
                <strong>Know whether your body weight is actually moving</strong>
                <span>See trend data instead of getting thrown off by one random weigh-in.</span>
              </article>
              <article className="summary-panel landing-feature-panel">
                <p className="eyebrow">Training</p>
                <strong>Train with more structure and better feedback</strong>
                <span>Log workouts, track sets and load, and compare against what you did last time.</span>
              </article>
            </div>
          </section>

          <section className="card landing-section landing-section--dark">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Why it works</p>
                <h2>Built to help you stay consistent when motivation is not enough.</h2>
              </div>
            </div>

            <div className="landing-detail-grid">
              <article className="log-card">
                <h3>Hit your targets without overthinking it</h3>
                <p className="muted">
                  When logging is quick and the numbers are clear, it is easier to stay locked in day after day.
                </p>
              </article>
              <article className="log-card">
                <h3>See what is working faster</h3>
                <p className="muted">
                  Your food, scale trend, and workouts live in one place, so you can connect your habits to your results.
                </p>
              </article>
              <article className="log-card">
                <h3>Keep momentum when life gets busy</h3>
                <p className="muted">
                  The easier it is to log a meal, a lift, or a weigh-in, the less likely you are to fall off when the day gets crowded.
                </p>
              </article>
            </div>

          </section>
        </main>
      );
    }

    return (
      <main className="app-shell">
        <section className="card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">AI Fit Cloud</p>
              <h2>
                {mode === "sign-up"
                  ? "Create your account"
                  : mode === "reset"
                    ? "Reset your password"
                    : mode === "update-password"
                      ? needsPasswordResetSession
                        ? "Reset link expired"
                        : "Choose a new password"
                      : mode === "magic-link"
                        ? "Email me a sign-in link"
                        : "Sign in to sync your data"}
              </h2>
            </div>
            <p className="muted">
              {needsPasswordResetSession
                ? "Request a fresh password reset email, then open the newest link from your inbox."
                : isUpdatingPassword
                ? "Enter and confirm the new password for your account."
                : "Use email and password for regular login. Magic link stays available as a fallback."}
            </p>
          </div>

          <form
            className="form-grid"
            onSubmit={
              needsPasswordResetSession
                ? handleResetPassword
                : mode === "magic-link"
                ? handleMagicLink
                : mode === "reset"
                  ? handleResetPassword
                  : handlePasswordAuth
            }
          >
            {isUpdatingPassword && !needsPasswordResetSession ? null : (
              <label>
                Email
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </label>
            )}

            {mode === "sign-in" ||
            mode === "sign-up" ||
            (mode === "update-password" && !needsPasswordResetSession) ? (
              <>
                  <PasswordInput
                    key={mode}
                    label={isUpdatingPassword ? "New password" : "Password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={isUpdatingPassword ? "Enter new password" : "Enter password"}
                    required
                    minLength={mode === "sign-in" ? undefined : 10}
                  />

                {mode === "sign-up" || mode === "update-password" ? (
                    <PasswordInput
                      key={`${mode}-confirm`}
                      label={isUpdatingPassword ? "Confirm new password" : "Confirm password"}
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      placeholder={isUpdatingPassword ? "Re-enter new password" : "Re-enter password"}
                      required
                      minLength={10}
                    />
                ) : null}
              </>
            ) : null}

            <button type="submit" className="primary-button">
              {mode === "sign-up"
                ? "Create account"
                : mode === "reset" || needsPasswordResetSession
                  ? "Send reset email"
                  : mode === "update-password"
                    ? "Update password"
                    : mode === "magic-link"
                      ? "Email me a magic link"
                      : "Sign in"}
            </button>
          </form>

          {isUpdatingPassword && !needsPasswordResetSession ? null : (
            <div className="button-row">
              <button type="button" className="secondary-button" onClick={() => setMode("sign-in")}>
                Sign in
              </button>
              <button type="button" className="secondary-button" onClick={() => setMode("sign-up")}>
                Create account
              </button>
              <button type="button" className="secondary-button" onClick={() => setMode("reset")}>
                Forgot password
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setMode("magic-link")}
              >
                Magic link
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setMessage("");
                  setShowAuthForm(false);
                  setShowHomepage(Boolean(session));
                }}
              >
                Back
              </button>
            </div>
          )}

          {message ? <p className="muted">{message}</p> : null}
        </section>
      </main>
    );
  }

  return <AuthContext.Provider value={authValue}>{children}</AuthContext.Provider>;
}
