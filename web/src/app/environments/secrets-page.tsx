import "@/app/ui-kit/kit.css";
import "./environments.css";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GROUPS } from "@/app/org/data";
import { useWorkspaces } from "@/app/org/workspace";
import { groupsQuery } from "@/app/org/api";
import { SetupFrame, SetupTop } from "@/app/setup-nav/setup-nav";
import { useToast } from "@/app/ui-kit/toast";
import { ENV_REPOS, SECRETS, type Secret } from "./environments.data";
import { SecretDialog, Secrets } from "./secrets";
import { UsesDialog } from "@/app/projects/uses";
import "@/app/projects/launch.css";
import { envApi, envsQuery, secretsQuery, toSecrets } from "./live";

// /secrets: what the workspace shares with its projects. A project's own
// values, and which of these its live site gets, are on the project's page.

const DEV = import.meta.env.DEV;

export function SecretsPage() {
  const [secrets, setSecrets] = useState<Secret[]>(DEV ? SECRETS : []);
  const [flash, setFlash] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ open: boolean; editing: Secret | null }>({ open: false, editing: null });
  const [uses, setUses] = useState<string | null>(null);
  const [toastNode, toast] = useToast();
  const qc = useQueryClient();
  const { current: wsNow } = useWorkspaces();
  const ws = wsNow?.id ?? "";
  const sq = useQuery({ ...secretsQuery(ws), enabled: !!ws, retry: false });
  const eq = useQuery({ ...envsQuery(ws), enabled: !!ws });
  const gq = useQuery({ ...groupsQuery(ws), enabled: !!ws && wsNow?.kind === "team" });
  const live = !!sq.data;
  const canEdit = sq.data?.canEdit ?? DEV;
  useEffect(() => {
    if (sq.data) setSecrets(toSecrets(sq.data.secrets));
  }, [sq.data]);
  const refetch = () => void qc.invalidateQueries({ queryKey: ["secrets", ws] });

  return (
    <SetupFrame
      page="secrets"
      className="pg-environments"
      top={<SetupTop title="Settings" sub={`${wsNow?.name ?? ""} · Shared secrets`} />}
    >
      <div className="shead">
        <h1>Shared secrets</h1>
        <p>
          Keys more than one project needs. Keep a key that belongs to a single
          project on that project's page instead.
        </p>
      </div>
      {sq.isError ? (
        <div className="errbox" role="alert">
          <span className="sp">{sq.error instanceof Error && /role/.test(sq.error.message) ? "Your role here doesn’t open the shared secrets. A workspace admin can add one for you." : "The secrets didn’t load. Nothing has changed; try again in a moment."}</span>
          <button type="button" className="btn sm" onClick={() => void sq.refetch()}>
            Try again
          </button>
        </div>
      ) : !live && !DEV ? (
        <div className="sk" style={{ height: 220, borderRadius: 14 }} aria-label="Loading" />
      ) : (
        <Secrets
          secrets={secrets}
          flash={flash}
          canEdit={canEdit}
          canLive={sq.data?.canLive ?? canEdit}
          onUses={setUses}
          onAdd={() => setDlg({ open: true, editing: null })}
          onReplace={(s) => setDlg({ open: true, editing: s })}
          onDelete={(s) => {
            if (!live) return setSecrets((l) => l.filter((x) => x !== s));
            void envApi.deleteSecret(s.n).then(
              () => (toast(`${s.n} deleted`), refetch()),
              (e: unknown) => toast(e instanceof Error ? e.message : "Couldn’t delete it"),
            );
          }}
        />
      )}
      <SecretDialog
        open={dlg.open}
        editing={dlg.editing}
        existing={secrets}
        repos={eq.data ? eq.data.repos.map((r) => r.name) : DEV ? ENV_REPOS : []}
        groups={gq.data ? gq.data.groups.map((g: { name: string }) => g.name) : DEV ? GROUPS.map((g) => g.n) : []}
        persist={
          live
            ? async (rec, value) => {
                const b = { value, exposure: rec.x, scope: rec.scope, list: rec.list };
                await (dlg.editing ? envApi.replaceSecret(rec.n, b) : envApi.addSecret({ name: rec.n, ...b }));
                refetch();
              }
            : undefined
        }
        onClose={() => setDlg((d) => ({ ...d, open: false }))}
        onSave={(rec) => {
          setSecrets((l) => (dlg.editing ? l.map((x) => (x === dlg.editing ? rec : x)) : [rec, ...l]));
          setFlash(null);
          requestAnimationFrame(() => setFlash(rec.n));
        }}
      />
      {uses && <UsesDialog name={uses} onClose={() => setUses(null)} />}
      {toastNode}
    </SetupFrame>
  );
}
