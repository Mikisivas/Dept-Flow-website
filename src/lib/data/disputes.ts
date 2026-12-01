import "server-only";

import { createUserClient } from "@/lib/supabase/client";
import { currentAccessToken, currentUser } from "@/lib/auth/current-user";
import { ok } from "@/lib/supabase/result";

/**
 * The student's side of an attendance dispute.
 *
 * The HOD could always resolve a dispute; there was just no way for a student
 * to raise one. Everything here reads under the student's own token, so the
 * row-level policies are what scope it to this student.
 */

export type DisputableLecture = {
  sessionId: string;
  courseCode: string;
  courseTitle: string;
  heldOn: string;
  /** What the record says: 0 for absent, or a partial score. */
  score: number;
};

export type StudentDispute = {
  id: string;
  courseCode: string;
  heldOn: string;
  note: string;
  status: "open" | "upheld" | "corrected";
  raisedAt: string;
  resolutionReason: string | null;
  resolvedAt: string | null;
};

export type DisputePageData = {
  lectures: DisputableLecture[];
  disputes: StudentDispute[];
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export async function loadDisputePage(): Promise<DisputePageData> {
  const session = await currentUser();
  if (!session) throw new Error("Not signed in");

  const db = createUserClient(await currentAccessToken());

  const { data: enrolments } = ok(
    await db
      .from("enrolments")
      .select("course_id, enrolled_on, courses(code, title)")
      .eq("student_id", session.profileId)
      .is("dropped_at", null),
    "the student's enrolments",
  );

  const enrolled = new Map(
    (enrolments ?? []).map((row) => [
      row.course_id as string,
      {
        enrolledOn: row.enrolled_on as string,
        course: one(row.courses as unknown as { code: string; title: string }),
      },
    ]),
  );

  const courseIds = [...enrolled.keys()];

  const [{ data: instances }, { data: scores }, { data: disputeRows }] = await Promise.all([
    courseIds.length
      ? db
          .from("session_instances")
          .select("id, course_id, held_on")
          .in("course_id", courseIds)
          .eq("status", "closed")
          .order("held_on", { ascending: false })
          .then((result) => ok(result, "closed lectures"))
      : Promise.resolve({ data: [] as Array<{ id: string; course_id: string; held_on: string }> }),
    db
      .from("session_scores")
      .select("session_instance_id, score")
      .eq("student_id", session.profileId)
      .then((result) => ok(result, "the student's scores")),
    db
      .from("attendance_disputes")
      .select(
        "id, session_instance_id, student_note, status, raised_at, resolution_reason, resolved_at, session_instances(held_on, courses(code))",
      )
      .eq("student_id", session.profileId)
      .order("raised_at", { ascending: false })
      .then((result) => ok(result, "the student's disputes")),
  ]);

  const scoreBySession = new Map(
    (scores ?? []).map((row) => [row.session_instance_id as string, Number(row.score)]),
  );

  const openOn = new Set(
    (disputeRows ?? [])
      .filter((row) => row.status === "open")
      .map((row) => row.session_instance_id as string),
  );

  const lectures: DisputableLecture[] = [];
  for (const instance of instances ?? []) {
    const info = enrolled.get(instance.course_id);
    if (!info?.course) continue;
    // Lectures held before the student joined the course never counted
    // against them, so there is nothing to dispute.
    if (instance.held_on < info.enrolledOn) continue;
    const score = scoreBySession.get(instance.id) ?? 0;
    if (score >= 1) continue;
    if (openOn.has(instance.id)) continue;
    lectures.push({
      sessionId: instance.id,
      courseCode: info.course.code,
      courseTitle: info.course.title,
      heldOn: instance.held_on,
      score,
    });
  }

  const disputes: StudentDispute[] = (disputeRows ?? []).map((row) => {
    const instance = one(
      row.session_instances as unknown as {
        held_on: string;
        courses: { code: string } | { code: string }[] | null;
      },
    );
    return {
      id: row.id as string,
      courseCode: one(instance?.courses)?.code ?? "",
      heldOn: instance?.held_on ?? "",
      note: row.student_note as string,
      status: row.status as StudentDispute["status"],
      raisedAt: row.raised_at as string,
      resolutionReason: (row.resolution_reason as string | null) ?? null,
      resolvedAt: (row.resolved_at as string | null) ?? null,
    };
  });

  return { lectures, disputes };
}
