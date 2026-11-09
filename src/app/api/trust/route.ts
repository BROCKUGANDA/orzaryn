// ORZARYN — Provider trust metrics (P0 E2E)
// Org-scoped: on-time delivery, disputes, settlement counts per provider.
import { api } from "@/lib/api";
import { ok } from "@/lib/errors";
import { requireOrgUser } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = api(async () => {
  const p = await requireOrgUser();

  const providers = await db.provider.findMany({
    where: { workOrders: { some: { orgId: p.orgId } } },
    select: { id: true, name: true, status: true, walletAddress: true, createdAt: true },
    orderBy: { name: "asc" },
  });

  const metrics = await Promise.all(providers.map(async (prov) => {
    const wos = await db.workOrder.findMany({
      where: { providerId: prov.id, orgId: p.orgId },
      select: { state: true, fundingStatus: true, settlementState: true, deadline: true, createdAt: true, updatedAt: true },
    });
    const total = wos.length;
    const completed = wos.filter((w) => w.state === "COMPLETED").length;
    const settled = wos.filter((w) => w.settlementState === "SETTLED").length;
    const disputed = wos.filter((w) => w.state === "DISPUTED").length;
    const onTime = wos.filter((w) => w.state === "COMPLETED" && w.updatedAt.getTime() <= w.deadline.getTime()).length;
    const onTimeRate = completed > 0 ? Math.round((onTime / completed) * 10000) / 100 : 0;
    const disputeRate = total > 0 ? Math.round((disputed / total) * 10000) / 100 : 0;

    const receipts = await db.settlementReceipt.aggregate({
      _sum: { netAmount: true, grossAmount: true },
      _count: true,
      where: { workOrder: { providerId: prov.id, orgId: p.orgId } },
    });

    return {
      provider: prov,
      counts: { total, completed, settled, disputed, onTime },
      rates: { onTimeRatePct: onTimeRate, disputeRatePct: disputeRate },
      settlementVolume: {
        receiptCount: receipts._count,
        gross: (receipts._sum.grossAmount ?? 0n).toString(),
        net: (receipts._sum.netAmount ?? 0n).toString(),
      },
    };
  }));

  return ok({ providers: metrics });
});
