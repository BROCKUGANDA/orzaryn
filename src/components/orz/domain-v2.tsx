"use client";
// ORZARYN — domain components v2 (Phase 6, spec §16.7 completion):
// MandateEditor, ApprovalQueue, EvidencePanel, ProviderCard, ServiceCard,
// LedgerGrid, SettlementReceipt (printable), ViewShell, OrderOrbit.
// These complement domain.tsx (which keeps Money/BudgetMeter/WorkOrderCard/
// StatusTimeline/FinancialTable/ReceiptPanel/MandateCard/AgentIdentity).
import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Money, StateBadge, HashChip, EmptyState } from "./primitives";
import { BudgetMeter } from "./domain";

const CATEGORIES = ["DATA", "DEVELOPMENT", "CONTENT", "RESEARCH", "INTEGRATION", "OPS"] as const;

/** Guided mandate form with a live authority summary (create + versioned amend). */
export function MandateEditor({
  initial,
  providers,
  busy,
  onSubmit,
}: {
  initial?: {
    perPurchaseLimit?: string; dailyLimit?: string; weeklyLimit?: string;
    monthlyLimit?: string; aggregateBudget?: string; approvalThreshold?: string | null;
    providerAllowlist?: string[]; serviceCategories?: string[];
    validDays?: number; maxConcurrent?: number; maxPerHour?: number;
    version?: number;
  };
  providers?: { id: string; name: string; status: string }[];
  busy?: boolean;
  onSubmit: (values: {
    perPurchaseLimit: string; dailyLimit: string; weeklyLimit: string;
    monthlyLimit: string; aggregateBudget: string; approvalThreshold?: string;
    providerAllowlist: string[]; serviceCategories: string[];
    validDays: number; maxConcurrent: number; maxPerHour: number;
  }) => void;
}) {
  const [perPurchase, setPerPurchase] = useState(initial?.perPurchaseLimit ?? "250");
  const [daily, setDaily] = useState(initial?.dailyLimit ?? "1000");
  const [weekly, setWeekly] = useState(initial?.weeklyLimit ?? "4000");
  const [monthly, setMonthly] = useState(initial?.monthlyLimit ?? "10000");
  const [aggregate, setAggregate] = useState(initial?.aggregateBudget ?? "20000");
  const [threshold, setThreshold] = useState(initial?.approvalThreshold ?? "");
  const [allowlist, setAllowlist] = useState<string[]>(initial?.providerAllowlist ?? []);
  const [cats, setCats] = useState<string[]>(initial?.serviceCategories ?? [...CATEGORIES]);
  const [validDays, setValidDays] = useState(initial?.validDays ?? 30);

  const num = (s: string) => Number.parseFloat(s || "0");
  const ordered = num(perPurchase) <= num(daily) && num(daily) <= num(weekly) && num(weekly) <= num(monthly) && num(monthly) <= num(aggregate);
  const toggle = (list: string[], setter: (v: string[]) => void, v: string) =>
    setter(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          perPurchaseLimit: perPurchase, dailyLimit: daily, weeklyLimit: weekly,
          monthlyLimit: monthly, aggregateBudget: aggregate,
          approvalThreshold: threshold || undefined,
          providerAllowlist: allowlist, serviceCategories: cats,
          validDays, maxConcurrent: 5, maxPerHour: 10,
        });
      }}
      className="grid gap-6 lg:grid-cols-[1fr_320px]"
    >
      <div className="space-y-4">
        {([
          ["Per-purchase limit", perPurchase, setPerPurchase],
          ["Daily limit", daily, setDaily],
          ["Weekly limit", weekly, setWeekly],
          ["Monthly limit", monthly, setMonthly],
          ["Aggregate budget", aggregate, setAggregate],
          ["Human approval at/above (optional)", threshold, setThreshold],
        ] as const).map(([label, value, setter]) => (
          <div key={label} className="space-y-1.5">
            <Label htmlFor={`m-${label}`}>{label}</Label>
            <Input id={`m-${label}`} inputMode="decimal" value={value} onChange={(e) => setter(e.target.value)} className="orz-money" />
          </div>
        ))}
        <div className="space-y-1.5">
          <Label htmlFor="m-valid">Validity (days)</Label>
          <Input id="m-valid" type="number" min={1} max={365} value={validDays} onChange={(e) => setValidDays(Number(e.target.value))} />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Permitted categories</legend>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" aria-pressed={cats.includes(c)} onClick={() => toggle(cats, setCats, c)}
                className={`min-h-11 rounded-full border px-3 text-xs ${cats.includes(c) ? "border-[var(--orz-accent)] text-[var(--orz-accent)]" : "border-border text-muted-foreground"}`}>
                {c}
              </button>
            ))}
          </div>
        </fieldset>
        {providers && providers.length > 0 ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Provider allowlist (empty = all approved)</legend>
            <div className="flex flex-wrap gap-2">
              {providers.filter((p) => p.status === "APPROVED").map((p) => (
                <button key={p.id} type="button" aria-pressed={allowlist.includes(p.id)} onClick={() => toggle(allowlist, setAllowlist, p.id)}
                  className={`min-h-11 rounded-full border px-3 text-xs ${allowlist.includes(p.id) ? "border-[var(--orz-accent)] text-[var(--orz-accent)]" : "border-border text-muted-foreground"}`}>
                  {p.name}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}
      </div>
      <aside className="space-y-3 rounded-xl border border-border bg-secondary/40 p-4 self-start" aria-label="Authority summary">
        <h3 className="text-sm font-semibold">Authority being issued{initial?.version ? ` (v${initial.version} → v${initial.version + 1})` : ""}</h3>
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Per purchase</dt><dd className="orz-money">{perPurchase}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Daily</dt><dd className="orz-money">{daily}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Weekly</dt><dd className="orz-money">{weekly}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Monthly</dt><dd className="orz-money">{monthly}</dd></div>
          <div className="flex justify-between border-t border-border pt-1.5 font-semibold"><dt>Aggregate</dt><dd className="orz-money">{aggregate}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Approval ≥</dt><dd className="orz-money">{threshold || "—"}</dd></div>
        </dl>
        {!ordered ? (
          <p role="alert" className="text-xs text-[var(--orz-red)]">Limits must satisfy per-purchase ≤ daily ≤ weekly ≤ monthly ≤ aggregate.</p>
        ) : (
          <p className="text-xs text-muted-foreground">Preview the exact authority before activating. Amendments create a new version; history is preserved.</p>
        )}
        <Button type="submit" className="w-full" disabled={busy || !ordered}>
          {busy ? "Submitting…" : initial?.version ? `Issue v${initial.version + 1}` : "Issue mandate"}
        </Button>
      </aside>
    </form>
  );
}

/** Human approval queue with exact-payload hash, expiry and keyboard decisions (j/k/a/r). */
export function ApprovalQueue({
  items,
  busyId,
  onDecide,
}: {
  items: {
    id: string; publicId: string; state: string; amount: string; asset: string;
    termsHash: string; deadline: string; createdAt: string;
    agent: { name: string }; provider: { name: string }; service: { title: string };
    approval?: { id: string; payloadHash: string; expiresAt: string; requestedBy: string } | null;
  }[];
  busyId?: string | null;
  onDecide: (opts: { workOrderPublicId: string; approvalId?: string; decision: "approve" | "reject"; reason?: string }) => void;
}) {
  const [selected, setSelected] = useState(0);
  const [reason, setReason] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setSelected(0); }, [items.length]);

  if (items.length === 0) return <EmptyState title="No approvals waiting" hint="Proposals above the mandate threshold appear here with their exact terms hash." />;

  const current = items[Math.min(selected, items.length - 1)]!;
  const decide = (decision: "approve" | "reject") => {
    if (decision === "reject" && !reason.trim()) return;
    onDecide({ workOrderPublicId: current.publicId, approvalId: current.approval?.id, decision, reason: reason || undefined });
    setReason("");
  };

  return (
    <div ref={rootRef} className="space-y-3">
      <p className="text-xs text-muted-foreground">Keyboard: <kbd>j</kbd>/<kbd>k</kbd> navigate, <kbd>a</kbd> approve, <kbd>r</kbd> reject (reason required).</p>
      <ol className="space-y-2" onKeyDown={(e) => {
        if (e.key === "j") setSelected((s) => Math.min(items.length - 1, s + 1));
        else if (e.key === "k") setSelected((s) => Math.max(0, s - 1));
        else if (e.key === "a") decide("approve");
        else if (e.key === "r") decide("reject");
      }} tabIndex={0} aria-label="Approval queue">
        {items.map((it, i) => (
          <li key={it.id}>
            <button type="button" onClick={() => setSelected(i)} aria-current={i === selected}
              className={`flex w-full min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-left ${i === selected ? "border-[var(--orz-accent)] bg-secondary/60" : "border-border"}`}>
              <span className="flex items-center gap-2">
                <span className="orz-money text-sm font-semibold">{it.publicId}</span>
                <StateBadge state={it.state} pulse />
                <span className="text-sm">{it.service.title}</span>
                <span className="text-xs text-muted-foreground">{it.provider.name} · {it.agent.name}</span>
              </span>
              <Money minor={it.amount} asset={it.asset} className="font-semibold" />
            </button>
          </li>
        ))}
      </ol>
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Exact payload for {current.publicId}</span>
            <span className="text-xs text-muted-foreground">expires {current.approval ? new Date(current.approval.expiresAt).toLocaleString() : "—"}</span>
          </div>
          <dl className="grid gap-1.5 text-sm sm:grid-cols-2">
            <div className="flex justify-between"><dt className="text-muted-foreground">Terms hash</dt><dd><HashChip hash={current.termsHash} /></dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">Approval hash</dt><dd>{current.approval ? <HashChip hash={current.approval.payloadHash} /> : "—"}</dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">Amount</dt><dd><Money minor={current.amount} asset={current.asset} /></dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">Requested by</dt><dd className="orz-money text-xs">{current.approval?.requestedBy ?? "system (legacy)"}</dd></div>
          </dl>
          <div className="space-y-1.5">
            <Label htmlFor="approval-reason">Reason (required to reject)</Label>
            <Input id="approval-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you rejecting?" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busyId === current.id} onClick={() => decide("approve")}>Approve exact payload</Button>
            <Button disabled={busyId === current.id || !reason.trim()} variant="outline" className="text-[var(--orz-red)]" onClick={() => decide("reject")}>Reject with reason</Button>
          </div>
          <p className="text-xs text-muted-foreground">Approval is bound to this exact hash. Any change to amount, provider or terms requires a fresh decision. You cannot approve your own request.</p>
        </CardContent>
      </Card>
    </div>
  );
}

/** Evidence versions with hashes, scan status and authorised download. */
export function EvidencePanel({
  items,
  onDownload,
}: {
  items: {
    id: string; version: number; contentHash: string; fileName: string;
    mimeType: string; sizeBytes: number; status: string; scanStatus?: string;
    submittedBy: string; createdAt: string;
  }[];
  onDownload?: (evidenceId: string) => void;
}) {
  if (items.length === 0) return <EmptyState title="No evidence submitted" hint="The provider submits a versioned evidence bundle; its SHA-256 is recorded server-side." />;
  return (
    <div className="space-y-2">
      {items.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-sm">v{e.version} · {e.fileName}</span>
              <StateBadge state={e.status} />
              <StateBadge state={e.scanStatus ?? "UNSCANNED"} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <HashChip hash={e.contentHash} />
              <span>{e.mimeType} · {(e.sizeBytes / 1024).toFixed(1)} KB · {new Date(e.createdAt).toLocaleString()}</span>
            </div>
          </div>
          {onDownload && e.scanStatus !== "QUARANTINED" ? (
            <Button size="sm" variant="outline" onClick={() => onDownload(e.id)}>Download (verified)</Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ProviderCard({
  provider,
  onOpen,
}: {
  provider: { id: string; name: string; status: string; categories: string; walletVerifiedAt: string | null; _count?: { services: number } };
  onOpen?: () => void;
}) {
  let cats: string[] = [];
  try { cats = JSON.parse(provider.categories) as string[]; } catch { cats = []; }
  return (
    <Card className={onOpen ? "cursor-pointer transition-colors hover:border-[color-mix(in_srgb,var(--orz-accent)_45%,transparent)]" : ""}>
      <CardContent className="p-4" onClick={onOpen} role={onOpen ? "button" : undefined} tabIndex={onOpen ? 0 : undefined}
        onKeyDown={onOpen ? (e) => (e.key === "Enter" || e.key === " ") && onOpen() : undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{provider.name}</span>
          <StateBadge state={provider.status} />
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1 text-xs text-muted-foreground">
          {cats.map((c) => <span key={c} className="rounded-full border border-border px-2 py-0.5">{c}</span>)}
          {provider._count ? <span>{provider._count.services} services</span> : null}
          <span>{provider.walletVerifiedAt ? "wallet verified" : "wallet unverified"}</span>
        </div>
      </CardContent>
    </Card>
  );
}

export function ServiceCard({
  service,
  onOpen,
}: {
  service: {
    id: string; title: string; description: string; category: string; status: string;
    pricingModel: string; basePrice: string; asset: string; version: number;
    provider?: { name: string; status: string };
  };
  onOpen?: () => void;
}) {
  return (
    <Card className={onOpen ? "cursor-pointer transition-colors hover:border-[color-mix(in_srgb,var(--orz-accent)_45%,transparent)]" : ""}>
      <CardContent className="p-4" onClick={onOpen} role={onOpen ? "button" : undefined} tabIndex={onOpen ? 0 : undefined}
        onKeyDown={onOpen ? (e) => (e.key === "Enter" || e.key === " ") && onOpen() : undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{service.title}</span>
          <StateBadge state={service.status} />
        </div>
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{service.description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="rounded-full border border-border px-2 py-0.5">{service.category}</span>
          <span>v{service.version}</span>
          {service.provider ? <span>{service.provider.name}</span> : null}
          <span className="ml-auto"><Money minor={service.basePrice} asset={service.asset} muted /></span>
        </div>
      </CardContent>
    </Card>
  );
}

/** Ledger rows grouped by entry type with reconciliation markers. */
export function LedgerGrid({
  entries,
}: {
  entries: {
    id: string; entryType: string; direction: string; amount: string;
    asset: string; account: string; memo?: string | null; createdAt: string;
    workOrder?: { publicId: string } | null;
  }[];
}) {
  if (entries.length === 0) return <EmptyState title="No ledger entries" />;
  const groups = new Map<string, typeof entries>();
  for (const e of entries) {
    const list = groups.get(e.entryType) ?? [];
    list.push(e);
    groups.set(e.entryType, list);
  }
  return (
    <div className="space-y-4">
      {[...groups.entries()].map(([type, rows]) => (
        <section key={type} aria-label={`${type} entries`}>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{type.replaceAll("_", " ")}</h3>
          <div className="orz-scroll max-h-80 overflow-auto rounded-xl border border-border">
            <table className="orz-financial-table w-full text-sm">
              <caption className="sr-only">{type} ledger entries</caption>
              <thead className="sticky top-0 bg-card">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Account</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Direction</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="px-3 py-2"><span className="orz-money text-xs">{r.account}</span>{r.memo ? <span className="block text-xs text-muted-foreground">{r.memo}</span> : null}</td>
                    <td className="px-3 py-2">{r.direction === "CREDIT" ? <span className="text-[var(--orza-success)]">credit</span> : <span>debit</span>}</td>
                    <td className="px-3 py-2 text-right"><Money minor={r.amount} asset={r.asset} /></td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

/** Printable settlement receipt (spec §16.7 SettlementReceipt). */
export function SettlementReceipt({
  receipt,
}: {
  receipt: {
    publicId: string; kind: string; grossAmount: string; feeAmount: string;
    netAmount: string; asset: string; network?: string; chainRef: string | null;
    settlementMode?: string; createdAt: string; confirmedAt?: string | null;
  };
}) {
  const isDemo = receipt.chainRef?.startsWith("DEMO:");
  const isLedgerOnly = receipt.chainRef?.startsWith("LEDGER-ONLY:");
  return (
    <Card className="print:shadow-none">
      <CardContent className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="orz-money font-semibold">{receipt.publicId}</span>
            <StateBadge state={receipt.kind} />
            {isDemo ? <span className="rounded border border-[var(--orz-amber)] bg-[var(--orz-amber-bg)] px-1.5 py-0.5 text-xs text-[var(--orz-amber)]">DEMO</span> : null}
            {isLedgerOnly ? <span className="rounded border border-border bg-secondary px-1.5 py-0.5 text-xs">LEDGER-ONLY — no onchain transfer</span> : null}
          </div>
          <span className="text-xs text-muted-foreground">{new Date(receipt.createdAt).toLocaleString()}</span>
        </div>
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Gross</dt><dd><Money minor={receipt.grossAmount} asset={receipt.asset} /></dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Platform fee</dt><dd><Money minor={receipt.feeAmount} asset={receipt.asset} /></dd></div>
          <div className="flex justify-between border-t border-border pt-1.5 font-semibold"><dt>Net</dt><dd><Money minor={receipt.netAmount} asset={receipt.asset} /></dd></div>
          {receipt.network ? <div className="flex justify-between"><dt className="text-muted-foreground">Network</dt><dd className="orz-money text-xs">{receipt.network}</dd></div> : null}
          {receipt.settlementMode ? <div className="flex justify-between"><dt className="text-muted-foreground">Settlement mode</dt><dd className="orz-money text-xs">{receipt.settlementMode}</dd></div> : null}
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">chain ref</span>
          {receipt.chainRef ? <HashChip hash={receipt.chainRef} /> : <span className="text-muted-foreground">none</span>}
          {receipt.confirmedAt ? <span>finality {new Date(receipt.confirmedAt).toLocaleString()}</span> : null}
        </div>
        <Button size="sm" variant="outline" className="mt-4 print:hidden" onClick={() => window.print()}>Print receipt</Button>
      </CardContent>
    </Card>
  );
}

/** Consistent view shell (header + content) for workspace views. */
export function ViewShell({
  title, desc, children, actions,
}: {
  title: string; desc?: string; children: React.ReactNode; actions?: React.ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold" style={{ fontFamily: "var(--font-space-grotesk)" }} tabIndex={-1}>{title}</h2>
          {desc ? <p className="mt-0.5 text-sm text-muted-foreground">{desc}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

const ORBIT_STAGES = ["Identity", "Mandate", "Reserve", "Execute", "Verify", "Settle"] as const;

/**
 * Order Orbit (spec §16.6): the governed commerce circuit.
 * - Marketing variant is labelled illustrative (pass `illustrative`).
 * - Live variant binds a real work-order state via `activeState`.
 * - Static SVG first; reduced-motion users get the identical static render.
 */
export function OrderOrbit({
  activeState,
  illustrative = false,
}: {
  activeState?: string;
  illustrative?: boolean;
}) {
  const stateOrder = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "FUNDED", "ACCEPTED", "DELIVERED", "IN_REVIEW", "COMPLETED"];
  const activeIdx = activeState ? stateOrder.indexOf(activeState) : -1;
  const stageFor = (i: number) => {
    if (illustrative) return i;
    if (activeIdx < 0) return -1;
    if (i === 0) return 0;
    if (i === 1) return activeIdx >= 1 ? 1 : 0;
    if (i === 2) return activeIdx >= 3 ? 2 : activeIdx >= 1 ? 1 : -1;
    if (i === 3) return activeIdx >= 4 ? 3 : -1;
    if (i === 4) return activeIdx >= 6 ? 4 : activeIdx >= 5 ? 3 : -1;
    return activeIdx >= 7 ? 5 : -1;
  };
  const doneThrough = illustrative ? 5 : Math.max(-1, ...ORBIT_STAGES.map((_, i) => stageFor(i) >= i ? i : -1));

  return (
    <figure className="rounded-2xl border border-border bg-[var(--orza-obsidian)] p-5 text-[var(--orza-cloud)]">
      <svg viewBox="0 0 640 240" className="w-full" role="img" aria-label={`Order lifecycle: ${ORBIT_STAGES.join(", ")}`}>
        <title>Order Orbit — Identity, Mandate, Reserve, Execute, Verify, Settle</title>
        {ORBIT_STAGES.map((stage, i) => {
          const x = 60 + i * 104;
          const done = i <= doneThrough;
          const color = done ? "#13C8C3" : "#41506a";
          return (
            <g key={stage}>
              {i > 0 ? <line x1={x - 104} y1={96} x2={x - 22} y2={96} stroke="#33415c" strokeWidth="2" /> : null}
              {i > 0 && done ? <line x1={x - 104} y1={96} x2={x - 22} y2={96} stroke="#13C8C3" strokeWidth="2" /> : null}
              <circle cx={x} cy={96} r={i === doneThrough && !illustrative ? 16 : 13} fill={done ? "#13C8C3" : "none"} stroke={color} strokeWidth="2" className={!done && !illustrative ? "orz-breathe" : undefined} />
              <circle cx={x} cy={96} r={3.5} fill={done ? "#0B1320" : "#5b6b82"} />
              <text x={x} y={140} textAnchor="middle" fontSize="13" fill={done ? "#F7F8FA" : "#7E8A9A"} style={{ fontFamily: "var(--font-jetbrains), monospace" }}>{stage}</text>
              <text x={x} y={162} textAnchor="middle" fontSize="10" fill="#C88B5A">0{i + 1}</text>
            </g>
          );
        })}
        <text x={320} y={40} textAnchor="middle" fontSize="12" letterSpacing="3" fill="#7E8A9A">GOVERNED COMMERCE CIRCUIT</text>
      </svg>
      <figcaption className="mt-2 text-center text-xs text-[#7E8A9A]">
        {illustrative ? "Illustrative lifecycle — not a live transaction." : activeState ? `Live state: ${activeState.replaceAll("_", " ").toLowerCase()}` : "Awaiting a live work order."}
      </figcaption>
    </figure>
  );
}

export { BudgetMeter };
