import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { IntegrationsPage } from "@/app/integrations/integrations-page";

// /integrations: the team's tools, reached only through the gate.
export const Route = createFileRoute("/_app/integrations")({
  head: () => ({ meta: [{ title: `Integrations · ${NAME}` }] }),
  component: IntegrationsPage,
});
