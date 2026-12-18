import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/current-user";
import { createServiceClient } from "@/lib/supabase/client";
import { classifyCourses } from "@/lib/data/eligibility-all";

/**
 * Authorizing every ready eligibility list in one action.
 *
 * Each list is still frozen by `authorize_eligibility_list`, one at a time, so
 * each one is its own atomic snapshot with its own audit-log entry carrying the
 * HOD's note. What this adds is only the loop, and the rules about what it
 * leaves alone:
 *
 *   - lists already authorized are never touched
 *   - a course with no lectures held is skipped, because freezing it could only
 *     record every student as not eligible and a frozen list cannot be edited
 *   - a course with no students is skipped
 *
 * Which courses are ready is decided here, from the database, at the moment of
 * the request. The client's idea of what was on screen is never trusted: the
 * HOD may have opened the page an hour ago.
 *
 * If one course fails, the rest still go through, and the response says which
 * failed and why. Nothing is rolled back, because every list that did freeze is
 * a legitimate, audited decision.
 */
export async function POST(request: Request) {
  const session = await currentUser();
  if (!session || session.role !== "hod") {
    return NextResponse.json(
      { error: "Only the head of department can authorize eligibility lists." },
      { status: 403 },
    );
  }

  let body: { note?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Malformed request." }, { status: 400 });
  }

  const note = String(body.note ?? "").trim();
  if (note.length < 10) {
    return NextResponse.json(
      { error: "Write a note of at least ten characters for the audit log." },
      { status: 400 },
    );
  }

  const db = createServiceClient();

  let courses;
  try {
    courses = await classifyCourses(db);
  } catch {
    return NextResponse.json(
      { error: "Could not read the courses. Try again." },
      { status: 503 },
    );
  }

  const ready = courses.filter((course) => course.state === "ready");
  if (ready.length === 0) {
    return NextResponse.json(
      {
        error:
          "There is nothing ready to authorize. Every list is either already authorized or has no lectures held yet.",
      },
      { status: 409 },
    );
  }

  const authorized: Array<{
    code: string;
    eligible: number;
    notEligible: number;
  }> = [];
  const failed: Array<{ code: string; error: string }> = [];

  for (const course of ready) {
    const { data, error } = await db.rpc("authorize_eligibility_list", {
      p_course_id: course.courseId,
      p_actor_id: session.profileId,
      p_note: note,
    });

    if (error) {
      const cleaned = error.message.replace(/^.*?:\s*/, "").trim();
      failed.push({
        code: course.code,
        error: cleaned.charAt(0).toUpperCase() + cleaned.slice(1),
      });
      continue;
    }

    const result = Array.isArray(data) ? data[0] : data;
    authorized.push({
      code: course.code,
      eligible: result?.eligible ?? 0,
      notEligible: result?.not_eligible ?? 0,
    });
  }

  const skipped = courses
    .filter(
      (course) =>
        course.state === "no_lectures" || course.state === "no_students",
    )
    .map((course) => ({
      code: course.code,
      reason:
        course.state === "no_lectures"
          ? "No lectures held yet"
          : "No students enrolled",
    }));

  return NextResponse.json({
    ok: failed.length === 0,
    authorized,
    failed,
    skipped,
    alreadyAuthorized: courses
      .filter((course) => course.state === "authorized")
      .map((course) => course.code),
  });
}
