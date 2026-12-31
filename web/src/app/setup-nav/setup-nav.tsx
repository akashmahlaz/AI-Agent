import "@/app/ui-kit/kit.css";
import "./setup.css";
// The frame the setup pages share (agents, environments, automations,
// integrations, shared secrets): the page's top bar, then a scrolling body with the
// "Setup / Organization" section list on the left and the page on the right.
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { useSidebar } from "@/lib/sidebar";
import { useWorkspaces } from "@/app/org/workspace";
import { route } from "@/app/org/routes";
import { cx } from "@/app/ui-kit/cx";

export type SetupPageId =
  "agents" | "environments" | "automations" | "integrations" | "secrets";

const svg = {
  width: 15,
  height: 15,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  "aria-hidden": true,
} as const;

const SETUP: { id: SetupPageId; label: string; to: string; icon: ReactNode }[] =
  [
    {
      id: "agents",
      label: "Agents",
      to: "/agents",
      icon: (
        <svg {...svg}>
          <circle cx="5" cy="5" r="2" />
          <circle cx="11" cy="5" r="2" />
          <circle cx="5" cy="11" r="2" />
          <circle cx="11" cy="11" r="2" />
        </svg>
      ),
    },
    {
      id: "environments",
      label: "Environments",
      to: "/environments",
      icon: (
        <svg {...svg} strokeLinejoin="round">
          <path d="M8 1.8l5.5 3v6.4L8 14.2l-5.5-3V4.8z" />
          <path d="M2.5 4.8L8 7.8l5.5-3M8 7.8v6.4" />
        </svg>
      ),
    },
    {
      id: "automations",
      label: "Automations",
      to: "/automations",
      icon: (
        <svg {...svg} strokeLinejoin="round">
          <path d="M9 1.8L3.6 9h4l-.9 5.2L12.4 7H8.5z" />
        </svg>
      ),
    },
    {
      id: "integrations",
      label: "Integrations",
      to: "/integrations",
      icon: (
        <svg {...svg}>
          <path d="M6 2v3M10 2v3M4.5 5h7v3a3.5 3.5 0 01-7 0zM8 11.5V14" />
        </svg>
      ),
    },
    {
      id: "secrets",
      label: "Shared secrets",
      to: "/secrets",
      icon: (
        <svg {...svg}>
          <rect x="3" y="7" width="10" height="7" rx="2" />
          <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
        </svg>
      ),
    },
  ];

const ORGANIZATION: {
  label: string;
  to: string;
  count?: number;
  icon: ReactNode;
}[] = [
  {
    label: "Admin console",
    to: "/admin",
    icon: (
      <svg {...svg}>
        <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
      </svg>
    ),
  },
  {
    label: "Members",
    to: "/admin/members",
    count: -1,
    icon: (
      <svg {...svg}>
        <circle cx="5.5" cy="6" r="2.2" />
        <circle cx="11" cy="6.5" r="1.8" />
        <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" />
      </svg>
    ),
  },
  {
    label: "Policies",
    to: "/admin/policies",
    icon: (
      <svg {...svg}>
        <path d="M3.5 2h6l3 3v9h-9z" />
        <path d="M6 9.2l1.5 1.5 3-3" />
      </svg>
    ),
  },
  {
    label: "Audit log",
    to: "/admin/audit",
    icon: (
      <svg {...svg}>
        <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1" />
      </svg>
    ),
  },
  {
    label: "Settings",
    to: "/settings",
    icon: (
      <svg {...svg}>
        <circle cx="8" cy="8" r="2.2" />
        <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
      </svg>
    ),
  },
];

/** The "Setup / Organization" section list (a row of pills on narrow screens). */
export function SetupNav({ current }: { current: SetupPageId }) {
  // The member count is the current workspace's (-1 marks it in the list).
  const ws = useWorkspaces().current;
  const members = ws?.members;
  // The admin console is for owners and admins (the server refuses anyone else).
  const admin = ws?.role === "owner" || ws?.role === "admin";
  // On a narrow page the list is one row that scrolls: show the open page.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const n = nav.current;
    const a = n?.querySelector<HTMLElement>("[aria-current=page]");
    if (n && a) n.scrollLeft = a.offsetLeft - (n.clientWidth - a.offsetWidth) / 2;
  }, [current, admin]);
  return (
    <nav className="snav" aria-label="Setup" ref={nav}>
      <div className="lab">Setup</div>
      {SETUP.map((s) => (
        <Link
          key={s.id}
          to={route(s.to)}
          aria-current={s.id === current ? "page" : undefined}
        >
          {s.icon}
          {s.label}
        </Link>
      ))}
      <div className="lab">Organization</div>
      {ORGANIZATION.filter((o) => admin || !o.to.startsWith("/admin")).map((o) => (
        <Link key={o.label} to={route(o.to)}>
          {o.icon}
          {o.label}
          {o.count === -1 ? members != null && <span className="ct">{members}</span> : o.count != null && <span className="ct">{o.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** The page top bar: menu (phones), back to tasks, title and breadcrumb, actions. */
export function SetupTop({
  title,
  sub,
  children,
}: {
  title: ReactNode;
  sub: ReactNode;
  children?: ReactNode;
}) {
  const sidebar = useSidebar();
  return (
    <div className="top">
      <button
        type="button"
        className="iconbtn menu"
        aria-label="Open sidebar"
        onClick={sidebar.show}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
        </svg>
      </button>
      <Link className="iconbtn back" to="/chat" aria-label="Back to tasks">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden
        >
          <path d="M10 3.5L5.5 8l4.5 4.5" />
        </svg>
      </Link>
      <div className="title">
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      {children && <div className="acts">{children}</div>}
    </div>
  );
}

/**
 * A whole setup page: <div class="kit kpage setup pg-x">, its top bar, and
 * the scrolling body with the section list beside the page content.
 */
export function SetupFrame({
  page,
  className,
  top,
  children,
  bodyRef,
}: {
  page: SetupPageId;
  className?: string;
  top: ReactNode;
  children: ReactNode;
  bodyRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div className={cx("kit kpage setup", `pg-${page}`, className)}>
      {top}
      <div className="sbody" ref={bodyRef}>
        <div className="layout">
          <SetupNav current={page} />
          <div className="content">{children}</div>
        </div>
      </div>
    </div>
  );
}
