import Link from "next/link";
import { ClipboardCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StudentRegistration } from "@/lib/data/courses";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Which semester, if any, the dashboard should ask about.
 *
 * "The current semester" is worked out from where today falls in the session,
 * and the department's registration window is set by hand, so the two can
 * disagree — a first-semester window can be open while the dates say it is the
 * second half of the session. Asking about only one semester then prompts for
 * the wrong one, or for a semester that has no courses at all. So both are
 * looked at, and the card asks about the one that needs the student:
 *
 *   1. a semester whose deadline has passed unconfirmed — the costly one
 *   2. a semester whose window is open
 *   3. any other unconfirmed semester that has courses in it
 *
 * A semester with no courses is never asked about: there is nothing to confirm.
 */
export function registrationToConfirm(
  registrations: StudentRegistration[],
): StudentRegistration | null {
  const pending = registrations.filter(
    (registration) =>
      registration.confirmation.status !== "confirmed" &&
      registration.registered.length > 0,
  );

  return (
    pending.find(
      (registration) =>
        registration.confirmation.deadline !== null &&
        !registration.confirmation.open,
    ) ??
    pending.find(
      (registration) => registration.confirmation.deadline !== null,
    ) ??
    pending[0] ??
    null
  );
}

/**
 * Where a student stands on course registration, on the first screen they see.
 *
 * Registration is the gate to attendance. Compulsory courses are added for the
 * student, but nothing is final until they confirm, and once the deadline has
 * passed an unconfirmed student cannot record attendance at all. A rule that
 * heavy cannot live on a screen the student has to go looking for, so the
 * dashboard says where they stand while there is something to do about it:
 *
 *   * unconfirmed, open a prompt, with the deadline and what is at stake
 *   * unconfirmed, late a warning, stating the cost of confirming now
 *   * confirmed         nothing at all — a finished task does not keep a card on
 *                       the screen. The student can still review their courses
 *                       from "Add or remove" and from their profile.
 *
 * Nothing here decides anything. The server enforces the deadline; this only
 * reports what it will do.
 */
export function RegistrationCard({
  registration,
  className,
}: {
  registration: StudentRegistration;
  className?: string;
}) {
  const { confirmation, registered, semester } = registration;
  const core = registered.filter((course) => course.source === "core").length;
  const chosen = registered.length - core;
  const confirmed = confirmation.status === "confirmed";
  const late = !confirmation.open && !confirmed;
  const href = `/courses/register?semester=${semester}`;
  const semesterLabel = semester === 1 ? "First semester" : "Second semester";

  // Done is done: once confirmed there is nothing left to ask of the student.
  if (confirmed) return null;

  const deadline =
    confirmation.deadline === null
      ? null
      : confirmation.daysLeft === 0
        ? `Closes today (${formatDate(confirmation.deadline)})`
        : `Closes ${formatDate(confirmation.deadline)} · ${confirmation.daysLeft} ${
            confirmation.daysLeft === 1 ? "day" : "days"
          } left`;

  return (
    <section
      aria-label="Course registration"
      className={cn(
        "rounded-lg border p-4",
        late ? "border-danger bg-danger-tint" : "border-brand bg-brand-tint",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        {late ? (
          <TriangleAlert
            className="mt-0.5 h-5 w-5 shrink-0 text-danger"
            aria-hidden="true"
          />
        ) : (
          <ClipboardCheck
            className="mt-0.5 h-5 w-5 shrink-0 text-ink"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold text-ink">
            {late
              ? "Registration closed without your confirmation"
              : `Confirm your ${semesterLabel.toLowerCase()} registration`}
          </h2>

          {late ? (
            <p className="mt-1 text-[14px] leading-relaxed text-slate">
              You cannot record attendance until you confirm. Once you do, every
              lecture already held is counted as an absence, so confirm today.
            </p>
          ) : (
            <p className="mt-1 text-[14px] leading-relaxed text-slate">
              <span className="tabular">
                {core} compulsory {core === 1 ? "course was" : "courses were"}{" "}
                added for you
                {chosen > 0 ? `, and you have chosen ${chosen} more` : ""}.
              </span>{" "}
              Add any electives or courses you are repeating, then confirm.
              After the deadline an unconfirmed student cannot record
              attendance.
            </p>
          )}

          {!late && deadline ? (
            <p className="mt-1.5 text-[13px] font-medium text-ink tabular">
              {deadline}
            </p>
          ) : null}

          <Button asChild className="mt-3">
            <Link href={href}>
              {late ? "Confirm now" : "Review and confirm"}
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
