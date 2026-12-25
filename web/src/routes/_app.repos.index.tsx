import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { ReposList } from "@/app/repos/list";

// /repos: every repository the agents can work in.
export const Route = createFileRoute("/_app/repos/")({
  head: () => ({ meta: [{ title: `Repositories · ${NAME}` }] }),
  component: ReposList,
});
