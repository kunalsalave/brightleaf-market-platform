import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "../components/Icon";
import { appRoutes } from "../app/routes";

interface AppLayoutProps {
  activePath: string;
  children: ReactNode;
  selectedStore: string;
  onStoreChange: (store: string) => void;
  businessDate: string;
  onBusinessDateChange: (date: string) => void;
  onTakeTour: () => void;
  tourTarget?: string;
}

export function AppLayout({
  activePath,
  children,
  selectedStore,
  onStoreChange,
  businessDate,
  onBusinessDateChange,
  onTakeTour,
  tourTarget,
}: AppLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const activeRoute = appRoutes.find((route) => route.href === activePath) ?? appRoutes[0];
  const isAiFeatures = activePath === "/ai-features";

  useEffect(() => {
    const syncTourNavigation = () => {
      if (tourTarget?.startsWith("nav-")) setMobileOpen(window.matchMedia("(max-width: 760px)").matches);
      else setMobileOpen(false);
    };
    syncTourNavigation();
    window.addEventListener("resize", syncTourNavigation);
    return () => window.removeEventListener("resize", syncTourNavigation);
  }, [tourTarget]);

  return (
    <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      {mobileOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`sidebar ${mobileOpen ? "sidebar-mobile-open" : ""}`} aria-label="Primary navigation">
        <div className="brand-row">
          <a className="brand" href="#/dashboard" aria-label="Brightleaf Market home" onClick={() => setMobileOpen(false)}>
            <span className="brand-mark"><Icon name="leaf" size={21} /></span>
            <span className="brand-copy"><strong>brightleaf</strong><small>MARKET OPERATIONS</small></span>
          </a>
          <button className="icon-button sidebar-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><Icon name="close" /></button>
        </div>

        <div className="sidebar-section-label">WORKSPACE</div>
        <nav className="primary-nav">
          {appRoutes.map((route) => (
            <a
              key={route.href}
              href={`#${route.href}`}
              className={`nav-link ${activePath === route.href ? "nav-link-active" : ""}`}
              data-tour={`nav-${route.href.slice(1).replaceAll("/", "-")}`}
              aria-current={activePath === route.href ? "page" : undefined}
              title={collapsed ? route.label : undefined}
              onClick={() => setMobileOpen(false)}
            >
              <Icon name={route.icon} size={19} />
              <span>{route.label}</span>
              {route.href === "/connector" && <span className="nav-count">4</span>}
            </a>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="hub-status-card">
            <span className="hub-status-dot" />
            <div><strong>Hub connection</strong><small>Demo environment</small></div>
            <span className="hub-status-indicator">●</span>
          </div>
          <div className="sidebar-user">
            <span className="avatar avatar-sidebar">OP</span>
            <span className="user-copy"><strong>Operations team</strong><small>Head office</small></span>
          </div>
        </div>
        <button
          className="collapse-button"
          onClick={() => setCollapsed((value) => !value)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={17} />
          {!collapsed && <span>Collapse sidebar</span>}
        </button>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-leading">
            <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Icon name="menu" /></button>
            <h1 className="topbar-page-title">{activeRoute.headerTitle ?? activeRoute.label}</h1>
          </div>
          <div className="topbar-controls">
            <label className="top-control store-control" data-tour="store-selector">
              <span className="top-control-label">STORE</span>
              <select value={selectedStore} onChange={(event) => onStoreChange(event.target.value)} aria-label="Select store">
                <option value="all">All stores</option>
                <option value="BL01">BL01 Riverside</option>
                <option value="BL02">BL02 Old Town</option>
              </select>
              <Icon name="chevron-down" size={14} />
            </label>
            <label className="top-control date-control" data-tour="business-date">
              <Icon name="calendar" size={16} />
              <span className="sr-only">Business date</span>
              <input type="date" value={businessDate} onChange={(event) => onBusinessDateChange(event.target.value)} aria-label="Business date" />
            </label>
            <div className="notification-wrap">
              <button className="icon-button notification-button" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((value) => !value)}><Icon name="bell" size={19} /></button>
              {notificationsOpen && <div className="notification-popover"><strong>Notifications are not connected</strong><p>Live notifications are not available yet.</p></div>}
            </div>
            <button className="button button-secondary take-tour-button" onClick={onTakeTour} aria-label="Take a Tour">
              <Icon name="help" size={16} /><span>Take a Tour</span>
            </button>
            <div className="profile-button" aria-label="Operations team profile">
              <span className="avatar">OP</span>
              <span className="profile-copy"><strong>Operations</strong><small>Head office</small></span>
              <Icon name="chevron-down" size={15} />
            </div>
          </div>
        </header>

        <main id="main-content" className="main-content">
          <div className="demo-banner" role="note">
            <span className="demo-banner-icon"><Icon name="alert" size={16} /></span>
            <span><strong>{isAiFeatures ? "Invoice data" : `${activeRoute.label} data`}</strong>{isAiFeatures ? " is requested from the local API. Business Q&A is not connected and does not return live answers." : " is requested from the local API."}</span>
            <span className="demo-pill">{isAiFeatures ? "API DATA · Q&A UNAVAILABLE" : "DATABASE DATA"}</span>
          </div>
          {children}
          <footer className="page-footer">
            <span>Brightleaf Market Operations</span>
            <span>{isAiFeatures ? "Invoice records from the local API · Business Q&A not connected" : "Local database data"}</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
