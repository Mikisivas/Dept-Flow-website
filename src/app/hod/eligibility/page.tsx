import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ListChecks } from "lucide-react";
import { loadEligibilityList } from "@/lib/data/hod";
import { loadAuthorizeAllPreview } from "@/lib/data/eligibility-all";
import { CourseBar } from "./authorize-all";
import { EligibilityList } from "./eligibility-list";

export const metadata: Metadata = {
  title: "Exam eligibility",
};

// The determination moves the instant a payment clears, so it is never cached.
export const dynamic = "force-dynamic";

export default async function EligibilityPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string }>;
}) {
  const params = await searchParams;
  const [list, preview] = await Promise.all([
    loadEligibilityList(params.course),
    loadAuthorizeAllPreview(),
  ]);

  if (!list.course) {
    return (
      <AppShell role="hod">
        <PageHeader title="Exam eligibility" />
        <EmptyState
          className="mt-6"
          icon={ListChecks}
          headline="No courses in the active session"
          body="Eligibility is per course. Once the admin has uploaded the course list, each one gets its own."
        />
      </AppShell>
    );
  }

  return (
    <AppShell role="hod">
      <PageHeader
        title={`${list.course.code} · exam eligibility`}
        subtitle="The department's formal record of who may sit the exam."
      />

      {/* One list per course, so the course is a choice rather than something
          the screen assumes. Real links: an authorized list is a document
          somebody will want to send. "Authorize all" sits at the end of the
          row, because it is an action on every course in it. */}
      <CourseBar
        courses={list.courses}
        activeId={list.course.courseId}
        preview={preview}
      />

      <div className="mt-6">
        <EligibilityList
          courseId={list.course.courseId}
          courseCode={list.course.code}
          entries={list.rows}
          thresholdPct={list.thresholdPct}
          status={list.authorizedAt ? "authorized" : "draft"}
          authorizedBy={list.authorizedBy}
          authorizedAt={list.authorizedAt}
        />
      </div>
    </AppShell>
  );
}
