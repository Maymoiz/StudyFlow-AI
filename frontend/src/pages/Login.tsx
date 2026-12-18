import { useState } from "react";
import {
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from "firebase/auth";
import { auth } from "../firebase";
import { useNavigate } from "react-router-dom";
import { API } from "../config";
import "../styles/auth.css";
import { authorizedFetch } from "../lib/authorizedFetch";

function friendlyError(code: string): string {
  switch (code) {
    case "auth/user-not-found": return "No account found with this email.";
    case "auth/wrong-password": return "Incorrect password. Please try again.";
    case "auth/invalid-email": return "Please enter a valid email address.";
    case "auth/too-many-requests": return "Too many attempts. Please try again later.";
    case "auth/invalid-credential": return "Incorrect email or password.";
    case "auth/popup-closed-by-user": return "Sign-in popup was closed. Please try again.";
    default: return "Something went wrong. Please try again.";
  }
}

async function syncUser(user: any) {
  try {
    await authorizedFetch(API.syncUser, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        uid: user.uid,
        email: user.email,
        name: user.displayName || "",
        photo: user.photoURL || "",
      }),
    });
  } catch {}
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
    const [publicComputer, setPublicComputer] = useState(false);
  const navigate = useNavigate();

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
            await setPersistence(auth, publicComputer ? browserSessionPersistence : browserLocalPersistence);
      const { user } = await signInWithEmailAndPassword(auth, email, password);
      await syncUser(user);
      navigate("/");
    } catch (err: any) {
      setError(friendlyError(err.code));
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogle() {
    setError("");
    setGoogleLoading(true);
    try {
      const provider = new GoogleAuthProvider();
            await setPersistence(auth, publicComputer ? browserSessionPersistence : browserLocalPersistence);
      const { user } = await signInWithPopup(auth, provider);
      await syncUser(user);
      navigate("/");
    } catch (err: any) {
      setError(friendlyError(err.code));
    } finally {
      setGoogleLoading(false);
    }
  }

  return (
    <div className="auth-container">
      {/* LEFT PANEL */}
      <div className="auth-left">
        <div className="auth-brand">
          <div className="auth-brand-icon">🎓</div>
          <div className="auth-brand-name">StudyFlow AI</div>
          <div className="auth-brand-tagline">Your personal AI-powered study companion</div>
        </div>
        <div className="auth-features">
          {[
            { icon: "🤖", text: "AI Tutor that explains anything" },
            { icon: "📝", text: "Smart notes that sync everywhere" },
            { icon: "📊", text: "Track your study progress" },
            { icon: "🎯", text: "Quizzes to test your knowledge" },
          ].map(f => (
            <div key={f.icon} className="auth-feature">
              <div className="auth-feature-icon">{f.icon}</div>
              {f.text}
            </div>
          ))}
        </div>
      </div>

      {/* RIGHT PANEL */}
      <div className="auth-right">
        <div className="auth-box">
                    <div className="auth-mobile-brand"><span aria-hidden="true">🎓</span> StudyFlow AI</div>
          <div className="auth-box-header">
            <h2>Welcome back</h2>
            <p className="auth-sub">Sign in to continue to StudyFlow</p>
          </div>

          {error && <p className="auth-error" role="alert">⚠️ {error}</p>}
          <label className="auth-public-check">
            <input
              type="checkbox"
              checked={publicComputer}
              onChange={e => setPublicComputer(e.target.checked)}
            />
            <span>This is a public computer. Sign me out when I close the browser.</span>
          </label>
          
          <button className="auth-google-btn" onClick={handleGoogle} disabled={googleLoading || loading}>
            {googleLoading ? <span className="auth-spinner" style={{ borderTopColor: "#4285f4" }} /> : (
              <>
                <svg className="auth-google-icon" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                Continue with Google
              </>
            )}
          </button>

          <div className="auth-divider">or</div>

          <form onSubmit={handleLogin} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                        <div className="auth-field">
              <label htmlFor="login-email">Email</label>
              <input
                id="login-email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="auth-field">
              <label htmlFor="login-password">Password</label>
              <div className="auth-pw-wrap">
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="auth-pw-toggle"
                  onClick={() => setShowPassword(s => !s)}
                  aria-pressed={showPassword}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <button type="submit" className="auth-btn" disabled={loading || googleLoading}>
              {loading ? <span className="auth-spinner" /> : "Sign in"}
            </button>
          </form>

          <p className="auth-switch">
            Don't have an account?{" "}
            <button type="button" onClick={() => navigate("/signup")}>Create one</button>
          </p>
        </div>
      </div>
    </div>
  );
}