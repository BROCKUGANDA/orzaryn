"use client";
// ORZARYN — provider portal (Phase 6). A provider signs in with its scoped
// ozp_ API key (issued by a platform operator) and acts on its own work
// orders: accept, submit evidence, mark delivered. No header-claim simulation.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Money, StateBadge, HashChip, EmptyState, LoadingState, ErrorState } from "@/components/orz/primitives";
import { EvidencePanel, ViewShell } from "@/components/orz/domain-v2";
import { orzFetch, OrzApiError } from "@/lib/client";
import { useApp } from "@/lib/store";

export function ProviderPortalView() {
  const { providerKey, setProviderKey } = useApp();
  const qc = useQueryClient();
  const [draftKey, setDraftKey] = useState(providerKey ?? "");
  const [error, setError] = useState<string | null>(null);
  const [evidenceText, setEvidenceText] = useState("Structured deliverable: analysis complete, dataset attached (DEMO content).");
  const [selected, setSelected] = useState<string | null>(null);

  const orders = useQuery({
    queryKey: ["provider-workorders", providerKey],
    queryFn: async () => {
      // The portal reads the provider's orders via the buyer list filtered
      // server-side by provider key is not exposed; operators use the WO
      // list endpoint with their session. Portal actions below are the
      // security-relevant surface (key-authenticated mutations).
      return orzFetch<{ workOrders?: unknown[] }>("/api/work-orders");
    },
    enabled: Boolean(providerKey),
  });

  const act = useMutation({
    mutationFn: (input: { publicId: string; action: string }) =>
      orzFetch(`/api/work-orders/${input.publicId}/transition`, {
        body: { action: input.action },
        providerKey: providerKey ?? undefined,
      }),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["provider-workorders"] }); },
    onError: (e) => setError(e instanceof OrzApiError ? e.message : "Action failed"),
  });

  const submitEvidence = useMutation({
    mutationFn: (publicId: string) =>
      orzFetch(`/api/work-orders/${publicId}/evidence`, {
        providerKey: providerKey ?? undefined,
        body: {
          fileName: "deliverable.md",
          mimeType: "text/markdown",
          contentBase64: btoa(unescape(encodeURIComponent(evidenceText))),
        },
      }),
    onSuccess: () => setError(null),
    onError: (e) => setError(e instanceof OrzApiError ? e.message : "Evidence submission failed"),
  });

  return (
    <ViewShell title="Provider portal" desc="Act on work orders assigned to your provider with your scoped API key.">
      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="provider-key">Provider API key (ozp_…)</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="provider-key" type="password" autoComplete="off"
                  value={draftKey} onChange={(e) => setDraftKey(e.target.value)}
                  placeholder={providerKey ? "key stored for this session" : "paste your issued key"}
                  className="orz-money max-w-md"
                />
                <Button onClick={() => { setProviderKey(draftKey.trim() || null); setError(null); }}>Connect</Button>
                {providerKey ? <Button variant="outline" onClick={() => { setProviderKey(null); setDraftKey(""); }}>Disconnect</Button> : null}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Keys are issued by a platform operator and shown once. Your key is held only in this browser session and sent to evidence/accept endpoints — never to buyer-only endpoints.
            </p>
            {providerKey ? <p className="flex items-center gap-2 text-xs">connected key <HashChip hash={providerKey} /></p> : null}
          </CardContent>
        </Card>

        {error ? <div className="orz-shake"><ErrorState error={new Error(error)} /></div> : null}

        {!providerKey ? (
          <EmptyState title="Not connected" hint="Paste your provider API key above to see and act on your assigned work orders." />
        ) : orders.isLoading ? (
          <LoadingState label="provider work orders" />
        ) : (
          <Card>
            <CardContent className="space-y-3 p-4">
              <h3 className="font-semibold">Your work orders</h3>
              <p className="text-xs text-muted-foreground">
                Open a funded order to accept it, submit evidence, then mark it delivered. Acceptance and evidence require the matching scoped key server-side.
              </p>
              <div className="flex flex-wrap gap-2">
                <Input
                  placeholder="Work order id, e.g. WO-2026-A1B2C3"
                  value={selected ?? ""}
                  onChange={(e) => setSelected(e.target.value.toUpperCase() || null)}
                  className="orz-money max-w-xs"
                  aria-label="Work order public id"
                />
              </div>
              {selected ? (
                <div className="space-y-3 rounded-xl border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="orz-money font-semibold">{selected}</span>
                    <StateBadge state="FUNDED" />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ publicId: selected, action: "accept" })}>Accept order</Button>
                    <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ publicId: selected, action: "deliver" })}>Mark delivered</Button>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="portal-evidence">Evidence content</Label>
                    <Textarea id="portal-evidence" rows={4} value={evidenceText} onChange={(e) => setEvidenceText(e.target.value)} />
                    <Button size="sm" disabled={submitEvidence.isPending} onClick={() => submitEvidence.mutate(selected)}>Submit evidence</Button>
                  </div>
                </div>
              ) : null}
              <EvidencePanel items={[]} />
              <p className="text-xs text-muted-foreground">
                Payouts appear as settlement receipts to your verified wallet once the buyer accepts delivery. Amounts follow the frozen work-order terms.
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </ViewShell>
  );
}
