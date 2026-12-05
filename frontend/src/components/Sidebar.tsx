import React from "react";
import { NavLink } from "react-router-dom";
import {
  BarChart2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  LogOut,
  MapPin,
  Radio,
  ScanFace,
  ShieldAlert,
  Users,
  Video,
  X,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";

export interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const SIDEBAR_NAV_ITEMS: NavItem[] = [
  { label: "Overview Dashboard", to: "/", icon: LayoutGrid },
  { label: "Video Surveillance", to: "/video-surveillance", icon: Video },
  { label: "Facial Scanning", to: "/facial-scanning", icon: ScanFace },
  { label: "Live Monitoring", to: "/live-monitoring", icon: Radio },
  { label: "Crowd Intelligence", to: "/crowd-intelligence", icon: Users },
  { label: "Geospatial Intelligence", to: "/geospatial-intelligence", icon: MapPin },
  { label: "Incident Management", to: "/incidents", icon: ShieldAlert },
  { label: "Incident Timeline", to: "/incident-timeline", icon: Clock },
  { label: "Analytics & Reports", to: "/analytics-reports", icon: BarChart2 },
];

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const CentrixShieldLogo: React.FC<{ className?: string }> = ({ className = "h-10 w-10" }) => (
  <img
    src={`${import.meta.env.BASE_URL}drishti-logo.png`}
    alt="Drishti Portal Logo"
    className={`${className} select-none object-contain`}
    draggable={false}
  />
);

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) => {
  const { signOut } = useAuth();
  const renderBrandHeader = (mobileCloseButton: React.ReactNode) => (
    <div className="relative flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
      <NavLink
        to="/"
        onClick={onCloseMobile}
        className="flex items-center gap-3 focus:outline-none"
        title="Drishti Portal — Overview Dashboard"
      >
        <div className="relative flex shrink-0 items-center justify-center drop-shadow-[0_2px_8px_rgba(245,158,11,0.35)]">
          <CentrixShieldLogo className="h-11 w-11" />
        </div>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[14px] font-bold tracking-wider text-white">
            DRISHTI PORTAL
          </p>
          <p className="truncate text-[11px] font-medium text-slate-300/85">
            Aerial Crowd Vision
          </p>
        </div>
      </NavLink>
      {mobileCloseButton}
    </div>
  );

  const renderSectionHeader = (isCollapsed: boolean, isDesktop: boolean) => (
    <div
      className={`flex shrink-0 items-center px-4 pb-2 pt-4 ${
        isCollapsed ? "justify-center px-2" : "justify-between"
      }`}
    >
      {!isCollapsed && (
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
          Operations Modules
        </span>
      )}
      {isDesktop && (
        <button
          type="button"
          onClick={onToggleCollapse}
          className="rounded p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus:ring-1 focus:ring-blue-400/60"
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {isCollapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      )}
    </div>
  );

  const renderNavList = (isCollapsed: boolean, closeOnClick: boolean) => (
    <nav
      className="flex-1 space-y-1 overflow-y-auto px-2.5 py-1.5 scrollbar-thin"
      aria-label="Primary Navigation"
    >
      {SIDEBAR_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            onClick={closeOnClick ? onCloseMobile : undefined}
            title={isCollapsed ? item.label : undefined}
            className={({ isActive }) =>
              `group relative flex items-center rounded-md transition-all duration-150 ${
                isCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2"
              } text-[13px] ${
                isActive
                  ? "bg-gradient-to-r from-[#0C4BA0] via-[#1258B8] to-[#1562CA] font-semibold text-white shadow-[0_4px_16px_rgba(18,88,184,0.45)] ring-1 ring-blue-400/30"
                  : "font-medium text-slate-200/90 hover:bg-white/[0.08] hover:text-white"
              }`
            }
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={`h-[17px] w-[17px] shrink-0 transition-transform duration-150 ${
                    isActive
                      ? "text-white"
                      : "text-slate-100/90 group-hover:scale-105 group-hover:text-white"
                  }`}
                />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );

  const renderLogoutButton = (isCollapsed: boolean) => {
    if (isCollapsed) {
      return (
        <button
          type="button"
          onClick={() => signOut()}
          className="relative z-10 mx-2 mb-3 flex items-center justify-center rounded-lg border border-red-400/30 bg-red-950/50 p-2.5 text-red-200 transition-colors hover:bg-red-600 hover:text-white"
          title="Logout / Lock Session"
          aria-label="Logout"
        >
          <LogOut className="h-5 w-5" />
        </button>
      );
    }

    return (
      <div className="relative z-10 mx-3 mb-3.5 mt-2">
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            signOut();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-400/35 bg-red-950/60 px-3.5 py-2.5 text-xs font-bold tracking-wide text-red-100 shadow-sm transition-colors hover:border-red-500 hover:bg-red-600 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          <span>Logout</span>
        </button>
      </div>
    );
  };

  const backgroundDecorations = (
    <>
      {/* Subtle deep-blue ambient glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-75"
        style={{
          background:
            "radial-gradient(circle at 95% 22%, rgba(30, 100, 210, 0.22) 0%, rgba(7, 22, 41, 0) 55%), linear-gradient(180deg, #07172A 0%, #061425 65%, #081C36 100%)",
        }}
      />
      {/* Subtle wave linework at sidebar footer */}
      <svg
        viewBox="0 0 260 110"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="pointer-events-none absolute bottom-0 left-0 w-full opacity-35"
        aria-hidden="true"
      >
        <path
          d="M-10 92C45 64 110 105 170 76C215 54 245 64 275 48"
          stroke="#1D6BE0"
          strokeWidth="1.2"
        />
        <path
          d="M-10 104C60 72 130 112 195 82C232 65 252 72 275 62"
          stroke="#287CF6"
          strokeWidth="1"
          strokeOpacity="0.65"
        />
      </svg>
    </>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`relative hidden h-full shrink-0 flex-col overflow-hidden border-r border-white/10 bg-[#061425] text-slate-200 transition-all duration-200 lg:flex ${
          collapsed ? "w-[72px]" : "w-64"
        }`}
      >
        {backgroundDecorations}

        <div className="relative z-10 flex h-full flex-col">
          {renderSectionHeader(collapsed, true)}
          {renderNavList(collapsed, false)}
          {renderLogoutButton(collapsed)}
        </div>
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-64 flex-col overflow-hidden border-r border-white/10 bg-[#061425] text-slate-200 shadow-2xl">
            {backgroundDecorations}
            <div className="relative z-10 flex h-full flex-col">
              {renderBrandHeader(
                <button
                  type="button"
                  onClick={onCloseMobile}
                  className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
                  aria-label="Close navigation menu"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              {renderSectionHeader(false, false)}
              {renderNavList(false, true)}
              {renderLogoutButton(false)}
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
