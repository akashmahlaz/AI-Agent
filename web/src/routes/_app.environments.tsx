import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { EnvironmentsPage } from "@/app/environments/environments-page";

// /environments: per-repository sandbox recipes, the setup log replay and
// the workspace's write-only secrets.
export const Route = createFileRoute("/_app/environments")({
  head: () => ({ meta: [{ title: `Environments · ${NAME}` }] }),
  component: EnvironmentsPage,
});
