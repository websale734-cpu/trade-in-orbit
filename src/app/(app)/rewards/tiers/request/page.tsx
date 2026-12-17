import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader, PageStack, Panel } from "@/components/app/ui";
import { requireUser } from "@/server/auth/dal";
import { tierStatus } from "@/server/tiers";
import { db } from "@/server/db";
import { PLATINUM } from "@/lib/tiers";
import { RequestForm } from "./request-form";

export const metadata: Metadata = { title: "Request membership" };

export default async function RequestPlatinumPage() {
  const { user } = await requireUser("/rewards/tiers/request");
  const [status, open] = await Promise.all([
    tierStatus(user.id),
    db.tierRequest.findFirst({ where: { userId: user.id, status: "PENDING" }, select: { id: true } }),
  ]);
  const name = status.levels[PLATINUM].name;
  return (
    <PageStack>
      <Link href="/rewards/tiers" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" /> Tiers &amp; benefits
      </Link>
      <PageHeader title={`Request ${name} membership`} subtitle="Sent to our support team. We'll reply by email." />
      <Panel className="max-w-2xl">
        {status.level >= PLATINUM ? (
          <p className="text-sm text-muted">You&apos;re already {name}.</p>
        ) : open ? (
          <div className="space-y-1" role="status" data-testid="request-pending">
            <p className="font-semibold">Request sent</p>
            <p className="text-sm text-muted">
              Your request is waiting for review by our team. We&apos;ll email you at {user.email} when it&apos;s
              decided.
            </p>
          </div>
        ) : (
          <RequestForm name={user.name} email={user.email} accountId={user.id} tierName={name} />
        )}
      </Panel>
    </PageStack>
  );
}
