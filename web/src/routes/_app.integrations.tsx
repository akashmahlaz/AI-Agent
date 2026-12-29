import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { IntegrationsPage, type ConnectionsView } from "@/app/integrations/integrations-page";

const NAMES: Record<ConnectionsView, string> = { models: "AI models", github: "Code", hosting: "Hosting" };

// /integrations: the tools the workspace is connected to. ?open=models|github|hosting
// opens its AI models, code and hosts, each a page of Settings.
export const Route = createFileRoute("/_app/integrations")({
  validateSearch: (search: Record<string, unknown>): { open?: ConnectionsView } => ({
    open: typeof search.open === "string" && search.open in NAMES ? (search.open as ConnectionsView) : undefined,
  }),
  head: ({ match }) => ({ meta: [{ title: `${NAMES[(match.search as { open?: ConnectionsView }).open!] ?? "Tools"} · Settings · ${NAME}` }] }),
  component: () => <IntegrationsPage view={Route.useSearch().open} />,
});
