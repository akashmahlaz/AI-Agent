import { createFileRoute } from "@tanstack/react-router";
import { NAME } from "@/lib/brand";
import { RepoHome } from "@/app/repos/home";

// /repos/$name: a repository's home and its path to main.
export const Route = createFileRoute("/_app/repos/$name")({
  head: ({ params }) => ({ meta: [{ title: `${params.name} · Repositories · ${NAME}` }] }),
  component: RepoHomeRoute,
});

function RepoHomeRoute() {
  const { name } = Route.useParams();
  return <RepoHome name={name} />;
}
