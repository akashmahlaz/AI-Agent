import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { AutomationsPage } from "@/app/automations/automations-page";

// /automations: tasks that start on their own from the team's tools.
export const Route = createFileRoute("/_app/automations")({
  head: () => ({ meta: [{ title: `Automations · ${NAME}` }] }),
  component: AutomationsPage,
});
