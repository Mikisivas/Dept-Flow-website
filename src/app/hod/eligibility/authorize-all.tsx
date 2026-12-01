"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, ListChecks, Lock, TriangleAlert } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { AuthorizeAllPreview } from "@/lib/data/eligibility-all";
import { cn } from "@/lib/utils";

/**
 * The course row, with "Authorize all" at the end of it.
 *
 * At the end of a semester the HOD has a list per course and not much time, and
 * one dialog per course is the wrong shape for that. The button sits right
 * after the last course, so it reads as the action on the row above it, and it
 * counts only the lists that really are ready.
 *
 * Each course shows its own state, so the row doubles as an overview:
 *
 *   lock, green    authorized and frozen
 *   plain outline  ready
 *   dashed         nothing to freeze yet (no lectures held, or no students),
 *                  and left out of "Authorize all"
 *
 * Each list is still its own frozen snapshot with its own audit entry; the
 * per-course button further down the page remains for any single list.
 */

type Result = {
  ok: boolean;
  authorized: Array<{ code: string; eligible: number; notEligible: number }>;
  failed: Array<{ code: string; error: string }>;
  skipped: Array<{ code: string; reason: string }>;
  alreadyAuthorized: string[];
};

export function CourseBar({
  courses,
  activeId,
  preview,
}: {
  courses: Array<{ courseId: string; code: string; title: string }>;
  activeId: string;
  preview: AuthorizeAllPreview;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const stateOf = new Map(
    preview.courses.map((course) => [course.courseId, course.state]),
  );
  const ready = preview.courses.filter((course) => course.state === "ready");
  const waiting = preview.courses.filter(
    (course) =>
      course.state === "no_lectures" || course.state === "no_students",
  );

  async function authorizeAll(note: string) {
    setWorking(true);
    setError(null);

    try {
      const response = await fetch("/api/hod/eligibility/all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const data = await response.json();

      if (!response.ok) {
        setError(data.error ?? "That did not go through. Try again.");
        return;
      }

      setResult(data as Result);
      setConfirming(false);
      // Re-read, so the lock marks and the list below show what is now frozen.
      router.refresh();
    } catch {
      setError(
        "Could not reach the server. Check the connection and try again.",
      );
    } finally {
      setWorking(false);
    }
  }

  const label = `Authorize all ${ready.length}`;

  return (
    <>
      <nav
        aria-label="Course"
        className="mt-4 flex flex-wrap items-center gap-2"
      >
        {courses.map((course) => {
          const active = course.courseId === activeId;
          const state = stateOf.get(course.courseId);
          const frozen = state === "authorized";
          const idle = state === "no_lectures" || state === "no_students";

          return (
            <Link
              key={course.courseId}
              href={`/hod/eligibility?course=${course.courseId}`}
              aria-current={active ? "page" : undefined}
              translate="no"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-text)]",
                active
                  ? "border-brand bg-brand text-[var(--on-brand)]"
                  : frozen
                    ? "border-ok bg-ok-tint text-ink hover:bg-surface-sunken"
                    : idle
                      ? "border-dashed border-line text-muted hover:bg-surface-sunken"
                      : "border-line text-slate hover:bg-surface-sunken",
              )}
            >
              {frozen ? (
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : null}
              {course.code}
              {frozen ? <span className="sr-only"> (authorized)</span> : null}
              {idle ? <span className="sr-only"> (not ready)</span> : null}
            </Link>
          );
        })}

        {ready.length > 0 ? (
          <>
            <span
              aria-hidden="true"
              className="mx-1 hidden h-6 w-px bg-line sm:block"
            />
            <Button variant="secondary" onClick={() => setConfirming(true)}>
              <ListChecks className="h-4 w-4" aria-hidden="true" />
              {label}
            </Button>
          </>
        ) : null}
      </nav>

      {frozenLegend(preview, waiting.length)}

      {result ? (
        <section
          aria-labelledby="authorize-all-result"
          className="mt-4 rounded-lg border border-line bg-surface p-4"
        >
          <h2
            id="authorize-all-result"
            className="flex items-center gap-2 text-[15px] font-semibold text-ink"
          >
            {result.failed.length === 0 ? (
              <CircleCheck className="h-5 w-5 text-ok" aria-hidden="true" />
            ) : (
              <TriangleAlert
                className="h-5 w-5 text-danger"
                aria-hidden="true"
              />
            )}
            {result.authorized.length}{" "}
            {result.authorized.length === 1 ? "list" : "lists"} authorized
            {result.failed.length > 0 ? `, ${result.failed.length} failed` : ""}
          </h2>

          {result.authorized.length > 0 ? (
            <ul className="mt-3 flex flex-col gap-1">
              {result.authorized.map((item) => (
                <li key={item.code} className="text-[14px] text-ink">
                  <span className="font-semibold" translate="no">
                    {item.code}
                  </span>
                  {" — "}
                  <span className="tabular">
                    {item.eligible}
                  </span> eligible,{" "}
                  <span className="tabular">{item.notEligible}</span> not
                  eligible
                </li>
              ))}
            </ul>
          ) : null}

          {result.failed.length > 0 ? (
            <ul className="mt-3 flex flex-col gap-1">
              {result.failed.map((item) => (
                <li key={item.code} className="text-[14px] text-danger">
                  <span className="font-semibold" translate="no">
                    {item.code}
                  </span>{" "}
                  — {item.error}
                </li>
              ))}
            </ul>
          ) : null}

          {result.skipped.length > 0 ? (
            <p className="mt-3 text-[14px] leading-relaxed text-slate">
              Left alone:{" "}
              {result.skipped
                .map((item) => `${item.code} (${item.reason.toLowerCase()})`)
                .join(", ")}
              . Authorize these one at a time below if you do mean to freeze
              them.
            </p>
          ) : null}

          <div className="mt-4">
            <Button variant="secondary" onClick={() => setResult(null)}>
              Close
            </Button>
          </div>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setError(null);
        }}
        title={`Authorize ${ready.length} eligibility ${ready.length === 1 ? "list" : "lists"}?`}
        description={
          <>
            This freezes the eligibility list for{" "}
            <strong className="font-semibold text-ink" translate="no">
              {ready.map((course) => course.code).join(", ")}
            </strong>
            . Every percentage is{" "}
            <strong className="font-semibold text-ink">
              copied as it stands now
            </strong>
            , your name is attached to each list, and a correction afterwards
            means issuing a new one.
          </>
        }
        impact={[
          { label: "To authorize", value: String(ready.length) },
          { label: "Already frozen", value: String(preview.authorized) },
          { label: "Left out", value: String(waiting.length) },
        ]}
        error={error}
        working={working}
        reasonLabel="Note for the audit log"
        reasonHint="At least ten characters. Recorded against every list you authorize here."
        confirmLabel={`Authorize ${ready.length} ${ready.length === 1 ? "list" : "lists"}`}
        onConfirm={authorizeAll}
      />
    </>
  );
}

/** A one-line key, shown only when the row actually uses the marks. */
function frozenLegend(preview: AuthorizeAllPreview, waitingCount: number) {
  if (preview.authorized === 0 && waitingCount === 0) return null;

  return (
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
      {preview.authorized > 0 ? (
        <span className="inline-flex items-center gap-1">
          <Lock className="h-3 w-3" aria-hidden="true" /> Authorized and frozen
        </span>
      ) : null}
      {waitingCount > 0 ? (
        <span>
          Dashed: no lectures held yet, so Authorize all leaves it out
        </span>
      ) : null}
    </p>
  );
}
