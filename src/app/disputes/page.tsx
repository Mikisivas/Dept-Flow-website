import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarCheck, Gavel } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { currentUser } from "@/lib/auth/current-user";
import { loadDisputePage, type StudentDispute } from "@/lib/data/disputes";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DisputeForm } from "./dispute-form";

export const metadata: Metadata = {
  title: "Disputes",
};

export const dynamic = "force-dynamic";

/**
 * The student's way of saying "the record is wrong".
 *
 * A student who was in the hall and was marked absent used to be told that a
 * dispute was the route, and then given nowhere to start one. This is where it
 * starts. The HOD sees it at /hod/disputes and either corrects the record or
 * lets it stand, and either way writes down why.
 */
export default async function DisputesPage() {
  const session = await currentUser();
  if (!session) redirect("/login");
  if (session.role !== "student") redirect("/dashboard");

  const { lectures, disputes } = await loadDisputePage();

  return (
    <AppShell role="student">
      <PageHeader
        title="Disputes"
        subtitle="If a lecture is recorded wrongly, tell the Head of Department here."
      />

      <section aria-labelledby="raise-heading" className="mt-6">
        <h2 id="raise-heading" className="text-[13px] font-semibold text-slate">
          Lectures you can dispute
        </h2>
        {lectures.length === 0 ? (
          <EmptyState
            className="mt-3"
            icon={CalendarCheck}
            headline="Nothing to dispute"
            body="Every lecture that has been held shows you as present, or already has a dispute with the HOD."
          />
        ) : (
          <ul className="mt-3 flex flex-col gap-3">
            {lectures.map((lecture) => (
              <li
                key={lecture.sessionId}
                className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
              >
                <div>
                  <p className="text-[15px] font-semibold text-ink">
                    <span translate="no">{lecture.courseCode}</span> · {lecture.courseTitle}
                  </p>
                  <p className="mt-0.5 text-[14px] text-slate">
                    {formatDate(lecture.heldOn)} ·{" "}
                    {lecture.score > 0 ? "recorded as partly present" : "recorded as absent"}
                  </p>
                </div>
                <DisputeForm sessionId={lecture.sessionId} label={formatDate(lecture.heldOn)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="mine-heading" className="mt-8">
        <h2 id="mine-heading" className="text-[13px] font-semibold text-slate">
          Your disputes
        </h2>
        {disputes.length === 0 ? (
          <EmptyState
            className="mt-3"
            icon={Gavel}
            headline="No disputes yet"
            body="When you send one, it appears here with the HOD's decision."
          />
        ) : (
          <ul className="mt-3 flex flex-col gap-3">
            {disputes.map((dispute) => (
              <DisputeCard key={dispute.id} dispute={dispute} />
            ))}
          </ul>
        )}
      </section>
    </AppShell>
  );
}

const OUTCOME: Record<StudentDispute["status"], { label: string; detail: string }> = {
  open: {
    label: "With the HOD",
    detail: "Waiting for a decision. Check back here for the outcome.",
  },
  corrected: {
    label: "Corrected",
    detail: "The HOD changed the record in your favour. Your attendance has been updated.",
  },
  upheld: {
    label: "Record stands",
    detail: "The HOD looked at it and the original record stays.",
  },
};

function DisputeCard({ dispute }: { dispute: StudentDispute }) {
  const outcome = OUTCOME[dispute.status];
  return (
    <li className="rounded-lg border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-semibold text-ink">
          <span translate="no">{dispute.courseCode}</span>
          {dispute.heldOn ? ` · ${formatDate(dispute.heldOn)}` : ""}
        </p>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-[13px] font-medium whitespace-nowrap",
            dispute.status === "open" && "border border-dashed border-line text-slate",
            dispute.status === "corrected" && "bg-ok text-white",
            dispute.status === "upheld" && "border border-line text-ink",
          )}
        >
          {outcome.label}
        </span>
      </div>
      <p className="mt-2 text-[14px] leading-relaxed text-slate">{outcome.detail}</p>
      <p className="mt-2 text-[14px] text-ink">
        <span className="text-muted">You wrote: </span>
        {dispute.note}
      </p>
      {dispute.resolutionReason ? (
        <p className="mt-2 text-[14px] text-ink">
          <span className="text-muted">The HOD wrote: </span>
          {dispute.resolutionReason}
        </p>
      ) : null}
      <p className="mt-2 text-[12px] text-muted tabular">
        Sent {formatDateTime(dispute.raisedAt)}
        {dispute.resolvedAt ? ` · decided ${formatDateTime(dispute.resolvedAt)}` : ""}
      </p>
    </li>
  );
}
