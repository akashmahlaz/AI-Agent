import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { AgentsPage } from "@/app/agents/agents-page";

// /agents: the team, AGENTS.md rules, custom agents and skills.
export const Route = createFileRoute("/_app/agents")({
  head: () => ({ meta: [{ title: `Agents · ${NAME}` }] }),
  component: AgentsPage,
});
