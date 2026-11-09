"use client";
// ORZARYN — enterprise centres: Escrow, Simulator, Reconciliation, Trust, Milestones (P0 E2E)
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SectionHeader, StatCard, Money, StateBadge, LoadingState, EmptyState, ErrorState } from "@/components/orz/primitives";
import { orzFetch, OrzApiError } from "@/lib/client";

export function EscrowView() {
  const t = useQuery({ queryKey: ["treasury"], queryFn: () => orzFetch<{ totals: { treasury: string; escrowed: string; pending: string } }>("/api/treasury") });
  const wos = useQuery({ queryKey: ["workorders"], queryFn: () => orzFetch<{ publicId: string; state: string; fundingStatus: string; amount: string; asset: string; provider: { name: string } }[]>("/api/work-orders") });
  const escrowed = (wos.data ?? []).filter((w) => w.fundingStatus === "ESCROWED");
  return (
    <div>
      <SectionHeader title="Escrow Control Centre" desc="Funding, release, refund and dispute state per work order. Every financial step passes the Settlement Safety Engine." />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="In escrow" value={t.data ? <Money minor={t.data.totals.escrowed} /> : "..."} sub={escrowed.length + " funded orders"} />
        <StatCard label="Pending approval" value={t.data ? <Money minor={t.data.totals.pending} /> : "..."} sub="not yet funded" />
        <StatCard label="Treasury" value={t.data ? <Money minor={t.data.totals.treasury} /> : "..."} sub="deployable" />
      </div>
      <Card className="mt-4"><CardContent className="p-4">
        <h3 className="mb-3 font-semibold">Funded escrows</h3>
        {wos.isLoading ? <LoadingState /> : escrowed.length ? (
          <div className="space-y-2">{escrowed.map((w) => (
            <div key={w.publicId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="orz-money">{w.publicId}</span><span className="text-muted-foreground">{w.provider.name}</span><StateBadge state={w.state} /><Money minor={w.amount} asset={w.asset} />
            </div>))}</div>
        ) : <EmptyState title="No escrows funded" hint="Approve a work order, then Fund escrow." />}
      </CardContent></Card>
    </div>
  );
}

export function SimulatorView() {
  const [form, setForm] = useState({ agentId: "", mandateId: "", providerId: "", serviceId: "", amount: "10" });
  const [result, setResult] = useState<null | { decision: string; reasonCodes: string[]; checks: { code: string; passed: boolean; detail?: string }[]; projected?: Record<string, string> }>(null);
  const [error, setError] = useState<string | null>(null);
  const sim = useMutation({
    mutationFn: () => orzFetch<{ decision: string; reasonCodes: string[]; checks: { code: string; passed: boolean; detail?: string }[]; projected?: Record<string, string> }>("/api/simulator", { body: form }),
    onSuccess: (d) => { setResult(d); setError(null); },
    onError: (e) => setError(e instanceof OrzApiError ? e.message : "Simulation failed"),
  });
  return (
    <div>
      <SectionHeader title="Policy Simulator" desc="Test a purchase before activation. No budget is reserved by simulation." />
      <Card><CardContent className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label>Agent ID</Label><Input value={form.agentId} onChange={(e) => setForm({ ...form, agentId: e.target.value })} placeholder="agent id" /></div>
          <div><Label>Mandate ID</Label><Input value={form.mandateId} onChange={(e) => setForm({ ...form, mandateId: e.target.value })} placeholder="mandate id" /></div>
          <div><Label>Provider ID</Label><Input value={form.providerId} onChange={(e) => setForm({ ...form, providerId: e.target.value })} placeholder="provider id" /></div>
          <div><Label>Service ID</Label><Input value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })} placeholder="service id" /></div>
          <div><Label>Amount (USDC)</Label><Input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
        </div>
        {error ? <ErrorState error={new Error(error)} /> : null}
        <Button onClick={() => sim.mutate()} disabled={sim.isPending}>Run simulation</Button>
        {result ? (
          <div className="rounded-lg border border-border p-3 text-sm">
            <div className="mb-2 flex items-center gap-2">Decision <StateBadge state={result.decision === "DENY" ? "DISPUTED" : result.decision === "APPROVE" ? "COMPLETED" : "UNDER_REVIEW"} /> <span className="text-muted-foreground">{result.reasonCodes.join(", ")}</span></div>
            <ul className="space-y-1">{result.checks.map((c) => <li key={c.code} className="flex justify-between"><span>{c.code}</span><span>{c.passed ? "pass" : "fail"}</span></li>)}</ul>
            {result.projected ? <pre className="mt-2 text-xs">{JSON.stringify(result.projected, null, 2)}</pre> : null}
          </div>
        ) : null}
      </CardContent></Card>
    </div>
  );
}

export function ReconciliationView() {
  const r = useQuery({ queryKey: ["reconciliation"], queryFn: () => orzFetch<{ checked: number; mismatches: number; discrepancies: { kind: string; detail: string }[] }>("/api/reconciliation") });
  return (
    <div>
      <SectionHeader title="Reconciliation Workbench" desc="Ledger vs escrow vs settlement receipts. Unexplained discrepancies are never auto-balanced." />
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Checked" value={r.data?.checked ?? "..."} sub="work orders" />
        <StatCard label="Mismatches" value={r.data?.mismatches ?? "..."} sub="require investigation" accent={(r.data?.mismatches ?? 0) > 0} />
      </div>
      <Card className="mt-4"><CardContent className="p-4">
        {r.isLoading ? <LoadingState /> : r.data?.discrepancies?.length ? (
          <ul className="space-y-2 text-sm">{r.data.discrepancies.map((d, i) => <li key={i} className="rounded-lg border border-border px-3 py-2"><span className="orz-money">{d.kind}</span> - {d.detail}</li>)}</ul>
        ) : <EmptyState title="No discrepancies" hint="Ledger, escrow and receipts agree." />}
      </CardContent></Card>
    </div>
  );
}

export function TrustView() {
  const t = useQuery({ queryKey: ["trust"], queryFn: () => orzFetch<{ providers: { providerId: string; name: string; status: string; totalOrders: number; completed: number; onTimeRate: number; disputeRate: number; grossMinor: string; netMinor: string }[] }>("/api/trust") });
  return (
    <div>
      <SectionHeader title="Provider Trust Centre" desc="Verification history and delivery performance from settled events only." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(t.data?.providers ?? []).map((p) => (
          <Card key={p.providerId}><CardContent className="p-4">
            <div className="flex items-center justify-between"><span className="font-semibold">{p.name}</span><StateBadge state={p.status} /></div>
            <dl className="mt-2 space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Orders</dt><dd>{p.totalOrders} ({p.completed} completed)</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">On-time</dt><dd>{Math.round(p.onTimeRate * 100)}%</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Disputes</dt><dd>{Math.round(p.disputeRate * 100)}%</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Gross</dt><dd><Money minor={p.grossMinor} /></dd></div>
            </dl>
          </CardContent></Card>
        ))}
      </div>
      {!t.isLoading && !t.data?.providers?.length ? <EmptyState title="No providers yet" hint="Approve a provider to appear here." /> : null}
    </div>
  );
}

export function MilestonesPanel({ publicId }: { publicId: string }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const ms = useQuery({ queryKey: ["milestones", publicId], queryFn: () => orzFetch<{ milestones: { id: string; title: string; amount: string; status: string; sequence: number }[] }>(`/api/work-orders/${publicId}/milestones`), refetchInterval: 8000 });
  const create = useMutation({ mutationFn: () => orzFetch(`/api/work-orders/${publicId}/milestones`, { body: { title, amount, sequence: (ms.data?.milestones.length ?? 0) + 1 } }), onSuccess: () => { setTitle(""); setAmount(""); qc.invalidateQueries({ queryKey: ["milestones", publicId] }); } });
  const act = useMutation({ mutationFn: (b: { milestoneId: string; action: string }) => orzFetch(`/api/work-orders/${publicId}/milestones`, { body: { ...b, evidenceLink: b.action === "submit_evidence" ? "evidence://deliverable" : undefined } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["milestones", publicId] }) });
  return (
    <Card><CardContent className="p-4">
      <h3 className="mb-3 font-semibold">Milestones - staged releases</h3>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input placeholder="Milestone title" value={title} onChange={(e) => setTitle(e.target.value)} className="max-w-48" />
        <Input placeholder="Amount USDC" value={amount} onChange={(e) => setAmount(e.target.value)} className="max-w-32" />
        <Button size="sm" onClick={() => create.mutate()} disabled={!title || !amount}>Add</Button>
      </div>
      {ms.data?.milestones?.length ? (
        <div className="space-y-2">{ms.data.milestones.map((m) => (
          <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <span>{m.sequence}. {m.title}</span><Money minor={m.amount} /><StateBadge state={m.status} />
            <span className="flex gap-1">
              <Button size="sm" variant="outline" onClick={() => act.mutate({ milestoneId: m.id, action: "submit_evidence" })}>Evidence</Button>
              <Button size="sm" variant="outline" onClick={() => act.mutate({ milestoneId: m.id, action: "accept" })}>Accept</Button>
              <Button size="sm" onClick={() => act.mutate({ milestoneId: m.id, action: "release" })}>Release</Button>
            </span>
          </div>))}</div>
      ) : <EmptyState title="No milestones" hint="Whole-order settlement still applies until milestones are added." />}
    </CardContent></Card>
  );
}
