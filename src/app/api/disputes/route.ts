import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/current-user";
import { createServiceClient } from "@/lib/supabase/client";

/**
 * A student raising an attendance dispute.
 *
 * The HOD resolves these at /hod/disputes; this is the half that was missing.
 * It writes with the service role because students have a read policy on
 * `attendance_disputes` and no insert policy, so every rule that a policy
 * would have carried is checked here instead, against what the database says:
 *
 *   - the lecture is closed and belongs to a course the student is enrolled in
 *   - it was held after they joined the course
 *   - the record does not already show them fully present
 *   - there is not already an open dispute for it
 *
 * Whose dispute it is comes from the session cookie, never from the body.
 */
export async function POST(request: Request) {
  const session = await currentUser();
  if (!session || session.role !== "student") {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  let body: { sessionId?: string; note?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Malformed request." }, { status: 400 });
  }

  const sessionId = String(body.sessionId ?? "");
  const note = String(body.note ?? "").trim();

  if (!sessionId) {
    return NextResponse.json({ error: "Which lecture?" }, { status: 400 });
  }
  if (note.length < 10) {
    return NextResponse.json(
      { error: "Say what happened in a sentence or two, so the HOD can decide." },
      { status: 400 },
    );
  }
  if (note.length > 500) {
    return NextResponse.json({ error: "Keep it under 500 characters." }, { status: 400 });
  }

  const db = createServiceClient();

  const { data: instance } = await db
    .from("session_instances")
    .select("id, course_id, held_on, status")
    .eq("id", sessionId)
    .maybeSingle();

  if (!instance || instance.status !== "closed") {
    return NextResponse.json({ error: "That lecture can't be disputed." }, { status: 404 });
  }

  const { data: enrolment } = await db
    .from("enrolments")
    .select("enrolled_on")
    .eq("student_id", session.profileId)
    .eq("course_id", instance.course_id)
    .is("dropped_at", null)
    .maybeSingle();

  if (!enrolment || instance.held_on < enrolment.enrolled_on) {
    return NextResponse.json(
      { error: "You weren't registered for that course on that day." },
      { status: 400 },
    );
  }

  const { data: scoreRow } = await db
    .from("session_scores")
    .select("score")
    .eq("student_id", session.profileId)
    .eq("session_instance_id", instance.id)
    .maybeSingle();

  if (scoreRow && Number(scoreRow.score) >= 1) {
    return NextResponse.json(
      { error: "That lecture already counts as attended." },
      { status: 400 },
    );
  }

  const { data: existing } = await db
    .from("attendance_disputes")
    .select("id")
    .eq("student_id", session.profileId)
    .eq("session_instance_id", instance.id)
    .eq("status", "open")
    .maybeSingle();

  if (existing) {
    return NextResponse.json(
      { error: "You've already disputed that lecture. The HOD hasn't decided yet." },
      { status: 409 },
    );
  }

  const { error } = await db.from("attendance_disputes").insert({
    student_id: session.profileId,
    session_instance_id: instance.id,
    student_note: note,
  });

  if (error) {
    return NextResponse.json({ error: "We couldn't send that. Try again." }, { status: 503 });
  }

  return NextResponse.json({ ok: true });
}
