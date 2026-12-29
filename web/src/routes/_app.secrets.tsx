import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { SecretsPage } from "@/app/environments/secrets-page";

// /secrets: the workspace's shared, write-only secrets.
export const Route = createFileRoute("/_app/secrets")({
  head: () => ({ meta: [{ title: `Shared secrets · Settings · ${NAME}` }] }),
  component: SecretsPage,
});
