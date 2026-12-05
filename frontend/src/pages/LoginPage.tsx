import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, wakeBackend } from "../services/client";
import { alarmAudio } from "../utils/alarmAudio";

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [hoveredTrigger, setHoveredTrigger] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const showLoginPopup = hoveredTrigger || pinnedOpen;

  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [slowWake, setSlowWake] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    wakeBackend().catch(() => {});
  }, []);

  useEffect(() => {
    if (!submitting) {
      setSlowWake(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowWake(true), 2500);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  // Pre-filled default demo credentials so operator can sign in immediately
  const [loginUsername, setLoginUsername] = useState("operator");
  const [loginPassword, setLoginPassword] = useState("sentinel2026");

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    alarmAudio.unlock();
    setFormError(null);
    if (!loginUsername.trim() || !loginPassword) {
      setFormError("Enter both username and password.");
      return;
    }
    setSubmitting(true);
    try {
      await login(loginUsername.trim(), loginPassword);
      notify({
        type: "success",
        title: "Operator Session Authenticated",
        message: `Signed in as ${loginUsername.trim()}.`,
      });
      navigate("/", { replace: true });
    } catch (err) {
      setFormError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const resetDemoCredentials = () => {
    setFormError(null);
    setLoginUsername("operator");
    setLoginPassword("sentinel2026");
  };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#040E1C] p-4"
      style={{
        backgroundImage:
          "radial-gradient(circle at 50% 45%, rgba(37, 99, 235, 0.24) 0%, rgba(7, 22, 43, 0.96) 58%, #030A15 100%)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setPinnedOpen(false);
          setHoveredTrigger(false);
        }
      }}
    >
      {/* Subtle Architectural Command Grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #60A5FA 1px, transparent 1px), linear-gradient(to bottom, #60A5FA 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {/* Centered Thick & Shining Logo Crest — Hovering or Clicking Opens Login Popup */}
      <div
        role="button"
        tabIndex={0}
        onMouseEnter={() => setHoveredTrigger(true)}
        onMouseLeave={() => setHoveredTrigger(false)}
        onClick={() => setPinnedOpen(true)}
        onFocus={() => setPinnedOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setPinnedOpen(true);
        }}
        className="group relative flex cursor-pointer flex-col items-center justify-center focus:outline-none"
        aria-label="Hover or click Drishti Portal emblem to sign in"
      >
        {/* Radiant Dual Gold & Cobalt Halo */}
        <div
          className={`pointer-events-none absolute -inset-6 rounded-full blur-3xl transition-all duration-500 ${
            showLoginPopup ? "scale-95 opacity-30" : "opacity-80 group-hover:scale-110 group-hover:opacity-100"
          }`}
          style={{
            background:
              "radial-gradient(circle, rgba(245,158,11,0.34) 0%, rgba(37,122,253,0.34) 48%, rgba(6,20,37,0) 75%)",
          }}
        />

        {/* Thick, Crisp, Luminous Emblem */}
        <div
          className={`relative overflow-hidden rounded-full p-3 transition-all duration-500 ${
            showLoginPopup
              ? "scale-95 opacity-25 blur-[2px]"
              : "opacity-100 group-hover:scale-[1.04]"
          }`}
        >
          <img
            src={`${import.meta.env.BASE_URL}drishti-logo.png`}
            alt="DRISHTI PORTAL Emblem"
            draggable={false}
            className="relative z-10 h-[310px] w-[310px] select-none object-contain contrast-110 saturate-125 brightness-105 drop-shadow-[0_0_24px_rgba(245,158,11,0.45)] drop-shadow-[0_14px_38px_rgba(37,122,253,0.48)] sm:h-[410px] sm:w-[410px]"
          />
          {/* Animated Specular Metallic Shine Sweep */}
          <div className="animate-drishti-shine pointer-events-none absolute inset-y-0 left-0 z-20 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent mix-blend-screen" />
        </div>

        {!showLoginPopup && (
          <div className="relative z-10 mt-3 flex flex-col items-center text-center transition-all duration-300">
            <p className="text-xl font-extrabold tracking-[0.26em] text-white drop-shadow-[0_2px_10px_rgba(37,122,253,0.45)]">
              DRISHTI PORTAL
            </p>
            <p className="mt-2 inline-flex items-center gap-2 rounded-full border border-amber-400/35 bg-[#091D36]/85 px-4 py-1.5 text-xs font-medium text-amber-100 shadow-[0_4px_20px_rgba(0,0,0,0.4)] backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_8px_#FBBF24]" />
              Hover emblem to authenticate
            </p>
          </div>
        )}
      </div>

      {/* Hover / Active Premium Login Modal */}
      {showLoginPopup && (
        <div
          onMouseEnter={() => setHoveredTrigger(true)}
          onMouseLeave={() => setHoveredTrigger(false)}
          onMouseDown={() => setPinnedOpen(true)}
          className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center p-4"
        >
          <div className="pointer-events-auto relative grid w-full max-w-[880px] overflow-hidden rounded-2xl border border-amber-400/25 bg-white shadow-[0_32px_90px_rgba(0,0,0,0.78)] ring-1 ring-white/10 transition-all duration-200 md:grid-cols-12">
            {/* Close / Unpin Popup Button */}
            <button
              type="button"
              onClick={() => {
                setPinnedOpen(false);
                setHoveredTrigger(false);
              }}
              aria-label="Close login popup"
              className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white/90 text-slate-500 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="h-4 w-4" />
            </button>

            {/* Left Panel: Big Thick & Shining DRISHTI PORTAL Emblem Showcase */}
            <div
              className="relative flex flex-col items-center justify-center overflow-hidden p-8 text-white md:col-span-5"
              style={{
                background:
                  "radial-gradient(circle at 50% 44%, #10325E 0%, #091E3A 58%, #051123 100%)",
              }}
            >
              {/* Ambient Emblem Backlight */}
              <div
                className="pointer-events-none absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl"
                style={{
                  background:
                    "radial-gradient(circle, rgba(245,158,11,0.34) 0%, rgba(37,122,253,0.28) 52%, transparent 78%)",
                }}
              />

              {/* Big Shining Crest Logo */}
              <div className="relative overflow-hidden rounded-full p-2">
                <img
                  src={`${import.meta.env.BASE_URL}drishti-logo.png`}
                  alt="DRISHTI PORTAL Crest"
                  draggable={false}
                  className="relative z-10 h-60 w-60 select-none object-contain contrast-110 saturate-125 brightness-105 drop-shadow-[0_0_22px_rgba(245,158,11,0.45)] drop-shadow-[0_12px_28px_rgba(37,122,253,0.45)] sm:h-64 sm:w-64"
                />
                <div className="animate-drishti-shine pointer-events-none absolute inset-y-0 left-0 z-20 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent mix-blend-screen" />
              </div>

              <div className="relative z-10 mt-4 text-center">
                <h1 className="text-lg font-extrabold tracking-[0.22em] text-white">
                  DRISHTI PORTAL
                </h1>
                <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.18em] text-amber-300/90">
                  Aerial Crowd Vision
                </p>
              </div>
            </div>

            {/* Right Panel: Premium Operator Sign-In Form (Old Login Only) */}
            <div className="flex flex-col justify-between bg-gradient-to-b from-white to-slate-50/90 p-7 sm:p-9 md:col-span-7">
              <div>
                {/* Top Access Classification Badge */}
                <div className="mb-6 flex items-center justify-between pr-8">
                  <div className="inline-flex items-center gap-2 rounded-full border border-blue-200/80 bg-blue-50/90 px-3 py-1 text-[11px] font-semibold tracking-wide text-[#0B223E]">
                    <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
                    <span>AUTHORIZED OPERATOR ACCESS</span>
                  </div>
                  <span className="hidden items-center gap-1.5 text-[11px] font-medium text-emerald-700 sm:inline-flex">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Secure Session
                  </span>
                </div>

                {/* Title */}
                <div className="mb-6">
                  <h2 className="text-2xl font-bold tracking-tight text-[#0B1F3A]">
                    Command Portal Sign In
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Authenticate with your operator credentials to enter the live command dashboard.
                  </p>
                </div>

                {formError && (
                  <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/90 px-3.5 py-3 text-xs text-red-700 shadow-sm">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <span>{formError}</span>
                  </div>
                )}

                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  {/* Username Input */}
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Operator Username
                    </label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={loginUsername}
                        onFocus={() => setPinnedOpen(true)}
                        onChange={(e) => {
                          setPinnedOpen(true);
                          setLoginUsername(e.target.value);
                        }}
                        placeholder="e.g., operator"
                        className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm font-medium text-slate-800 shadow-sm transition-all placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-600/10"
                      />
                    </div>
                  </div>

                  {/* Password Input */}
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        value={loginPassword}
                        onFocus={() => setPinnedOpen(true)}
                        onChange={(e) => {
                          setPinnedOpen(true);
                          setLoginPassword(e.target.value);
                        }}
                        placeholder="Enter operator password"
                        className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-11 text-sm font-medium text-slate-800 shadow-sm transition-all placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-600/10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Primary Submit CTA */}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="group/btn mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0A2240] via-[#10325E] to-[#174680] py-3 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(11,34,62,0.28)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
                  >
                    <KeyRound className="h-4 w-4 text-amber-300" />
                    <span>
                      {submitting
                        ? slowWake
                          ? "Waking Server & Signing In..."
                          : "Authenticating..."
                        : "Sign In to Dashboard"}
                    </span>
                    <ArrowRight className="h-4 w-4 transition-transform group-hover/btn:translate-x-0.5" />
                  </button>
                </form>
              </div>

              {/* Refined Default Demo Credentials Strip */}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-300/70 bg-gradient-to-r from-amber-50/90 to-amber-100/40 px-4 py-3 text-xs text-amber-950 shadow-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-amber-200/70 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-amber-900">
                    DEMO
                  </span>
                  <code className="font-mono font-semibold text-slate-800">operator</code>
                  <span className="text-amber-700/70">/</span>
                  <code className="font-mono font-semibold text-slate-800">sentinel2026</code>
                </div>
                <button
                  type="button"
                  onClick={resetDemoCredentials}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 shadow-sm transition-colors hover:bg-amber-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset Demo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
