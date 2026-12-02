import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  Calendar,
  ChevronDown,
  LogOut,
  Menu,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useClock } from "../hooks/useClock";
import type { Incident, SystemHealth } from "../types";
import { SeverityBadge } from "./SeverityBadge";
import { CentrixShieldLogo } from "./Sidebar";

interface AppHeaderProps {
  health: SystemHealth | null;
  openIncidents: Incident[];
  alarmActive?: boolean;
  onTriggerTestAlarm?: () => void;
  onOpenMobileMenu: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  openIncidents,
  onOpenMobileMenu,
}) => {
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const now = useClock(1000);
  const { operator, signOut } = useAuth();
  const navigate = useNavigate();

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const formattedClock = now.toLocaleString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <header
      className="relative z-40 flex h-16 shrink-0 items-center justify-between border-b border-white/10 bg-[#061425] px-3 text-white sm:px-5"
      style={{
        backgroundImage:
          "radial-gradient(circle at 18% 50%, rgba(28, 95, 204, 0.16) 0%, rgba(6, 20, 37, 0) 45%), linear-gradient(90deg, #07172A 0%, #061425 50%, #081A31 100%)",
      }}
    >
      {/* Left Brand + Prototype Badge */}
      <div className="flex items-center gap-3 sm:gap-4">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="rounded-md border border-white/15 bg-[#0D2440] p-1.5 text-slate-200 hover:bg-[#14335A] lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => navigate("/")}
          className="flex items-center gap-3 text-left focus:outline-none"
          title="Drishti Portal — Overview Dashboard"
        >
          <div className="shrink-0 drop-shadow-[0_2px_10px_rgba(245,158,11,0.35)]">
            <CentrixShieldLogo className="h-12 w-11" />
          </div>
          <div className="leading-tight">
            <p className="text-[14px] font-bold tracking-wider text-white sm:text-[15px]">
              DRISHTI PORTAL
            </p>
            <p className="hidden text-[11px] font-medium text-slate-300/85 sm:block">
              Aerial Crowd Vision
            </p>
          </div>
        </button>
      </div>

      {/* Right Operational Controls, Clock, Notifications, Operator Menu */}
      <div className="flex items-center gap-2 text-xs sm:gap-2.5">
        {/* Current Date & Time */}
        <div className="hidden items-center gap-2 pl-1.5 text-[11.5px] font-medium text-slate-200 xl:flex">
          <Calendar className="h-3.5 w-3.5 text-slate-300" />
          <span className="tabular-nums tracking-tight">{formattedClock}</span>
        </div>

        <div className="hidden h-6 w-px bg-white/15 xl:block" aria-hidden="true" />

        {/* Notifications Bell */}
        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setProfileOpen(false);
              setNotifOpen((prev) => !prev);
            }}
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-[#0D2542] text-white transition-colors hover:border-blue-400/35 hover:bg-[#14335A]"
            aria-label="Open incident notifications"
          >
            <Bell className="h-4 w-4 fill-white/90 text-white" />
            {openIncidents.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold text-white shadow">
                {openIncidents.length}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 rounded-lg border border-sentinel-border bg-white text-sentinel-text shadow-xl">
              <div className="flex items-center justify-between border-b border-sentinel-border px-3 py-2">
                <span className="text-xs font-semibold text-sentinel-navy">
                  Active Alerts ({openIncidents.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    navigate("/incidents");
                  }}
                  className="text-[11px] font-medium text-sentinel-blue hover:underline"
                >
                  Open Queue
                </button>
              </div>
              <div className="max-h-64 divide-y divide-sentinel-border overflow-y-auto">
                {openIncidents.length === 0 ? (
                  <p className="p-3 text-xs text-sentinel-muted">
                    No open alerts awaiting review.
                  </p>
                ) : (
                  openIncidents.slice(0, 6).map((inc) => (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        navigate(`/incidents?selected=${inc.id}`);
                      }}
                      className="block w-full px-3 py-2 text-left hover:bg-sentinel-bg"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-sentinel-navy">
                          {inc.incident_code}
                        </span>
                        <SeverityBadge severity={inc.priority} />
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-sentinel-text">
                        {inc.title}
                      </p>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="hidden h-6 w-px bg-white/15 sm:block" aria-hidden="true" />

        {/* Operator Profile Dropdown */}
        {operator && (
          <div ref={profileRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setProfileOpen((prev) => !prev);
              }}
              className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 text-left transition-colors hover:bg-white/[0.07] focus:outline-none"
              aria-label="Operator profile menu"
            >
              {/* Crisp Circular Operator Avatar */}
              <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/25 bg-gradient-to-b from-slate-200 to-slate-400 text-[#0A203B] shadow-inner">
                <svg viewBox="0 0 36 36" className="h-9 w-9" aria-hidden="true">
                  <circle cx="18" cy="18" r="18" fill="#CBD5E1" />
                  <circle cx="18" cy="13.5" r="5.5" fill="#7C5C48" />
                  <path
                    d="M12.5 12.2C12.5 8.8 15 7 18 7C21 7 23.5 8.8 23.5 12.2C22.4 10.6 20.4 9.8 18 9.8C15.6 9.8 13.6 10.6 12.5 12.2Z"
                    fill="#3E2B20"
                  />
                  <path
                    d="M7 33C8.5 25.5 12.8 22.5 18 22.5C23.2 22.5 27.5 25.5 29 33H7Z"
                    fill="#334155"
                  />
                  <path d="M15.5 22.5L18 28L20.5 22.5H15.5Z" fill="#F8FAFC" />
                  <path d="M17.2 24.2L18 29L18.8 24.2H17.2Z" fill="#1E5AA8" />
                </svg>
              </div>

              <div className="hidden leading-tight sm:block">
                <p className="text-[12.5px] font-semibold text-white">{operator.name}</p>
                <p className="font-mono text-[10.5px] text-slate-300/90">
                  {operator.badgeCode}
                </p>
              </div>

              <ChevronDown
                className={`h-4 w-4 text-slate-300 transition-transform duration-150 ${
                  profileOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {profileOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-lg border border-sentinel-border bg-white py-1 text-sentinel-text shadow-xl">
                <div className="border-b border-sentinel-border px-3.5 py-2.5">
                  <p className="text-xs font-bold text-sentinel-navy">{operator.name}</p>
                  <p className="text-[11px] text-sentinel-muted">
                    {operator.role} · {operator.badgeCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    signOut();
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs font-semibold text-sentinel-critical hover:bg-red-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Logout / Lock Session</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
