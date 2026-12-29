import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { IntegrationsPage, type ConnectionsView } from "@/app/integrations/integrations-page";

// /integrations: everything the workspace is connected to. ?open=models|github
// opens one of them in full.
export const Route = createFileRoute("/_app/integrations")({
  validateSearch: (search: Record<string, unknown>): { open?: ConnectionsView } => ({
    open: search.open === "models" || search.open === "github" ? search.open : undefined,
  }),
  head: () => ({ meta: [{ title: `Connections · ${NAME}` }] }),
  component: () => <IntegrationsPage view={Route.useSearch().open} />,
});
