import "@/app/ui-kit/kit.css";
import "./setup.css";
// The frame of the pages in Settings that say what the work is built with
// (agents, environments, connections, shared secrets), and of Automations,
// which stands on its own: the page's top bar, then a scrolling body, with
// the settings list beside it.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useSidebar } from "@/lib/sidebar";
import { SettingsBody } from "@/app/settings/nav";
import { cx } from "@/app/ui-kit/cx";

export type SetupPageId =
  "agents" | "environments" | "automations" | "integrations" | "secrets";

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

/** A whole page: <div class="kit kpage setup pg-x">, its top bar and the scrolling body. */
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
  const body = (
    <div className="sbody" ref={bodyRef}>
      <div className="layout">
        <div className="content">{children}</div>
      </div>
    </div>
  );
  return (
    <div className={cx("kit kpage setup", `pg-${page}`, className)}>
      {top}
      {page === "automations" ? body : <SettingsBody>{body}</SettingsBody>}
    </div>
  );
}
