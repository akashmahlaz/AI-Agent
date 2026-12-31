import { createFileRoute, redirect } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { IntegrationsPage } from "@/app/integrations/integrations-page";

type Open = "models" | "github" | "hosting";

// /integrations: the team's tools, reached only through the gate. ?open=hosting
// shows only the hosts; models and github are old links to pages of Settings.
export const Route = createFileRoute("/_app/integrations")({
  validateSearch: (search: Record<string, unknown>): { open?: Open } => ({
    open: ["models", "github", "hosting"].includes(search.open as Open) ? (search.open as Open) : undefined,
  }),
  beforeLoad: ({ search }) => {
    if (search.open === "models" || search.open === "github")
      throw redirect({ to: "/settings", search: { section: search.open === "models" ? "providers" : "github" }, replace: true });
  },
  head: () => ({ meta: [{ title: `Integrations · ${NAME}` }] }),
  component: () => <IntegrationsPage hosting={Route.useSearch().open === "hosting"} />,
});
