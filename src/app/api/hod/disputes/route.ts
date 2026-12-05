import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/current-user";
import { createServiceClient } from "@/lib/supabase/client";
import { dispatchQueuedNotifications } from "@/lib/data/notifications";
import { formatDate } from "@/lib/format";
import { ok } from "@/lib/supabase/result";

/**
 * Resolving an attendance dispute.
 *
 * Correcting one changes an attendance percentage after the fact — the most
 * consequential write in the system that is not a payment. `resolve_dispute`
 * accepts the marks, re-scores through the same function the lecturer's close
 * uses, and writes both the before and after score to the audit row.
 *
 * The student is told the outcome, and told it comes from the HOD. Before
 * this, the decision showed up only if they happened to open /disputes, which
 * is the wrong way round for a system whose whole job is to tell students
 * things in time to act on them.
 */
export async function POST(request: Request) {
  const session = await currentUser();
  if (!session || session.role !== "hod") {
    return NextResponse.json(
      { error: "Only the HOD can resolve a dispute." },
      { status: 403 },
    );
  }

  let body: { disputeId?: string; uphold?: boolean; reason?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Malformed request." }, { status: 400 });
  }

  const disputeId = String(body.disputeId ?? "");
  const reason = String(body.reason ?? "").trim();

  const db = createServiceClient();
  const { data, error } = await db.rpc("resolve_dispute", {
    p_dispute_id: disputeId,
    p_actor_id: session.profileId,
    p_uphold: body.uphold === true,
    p_reason: reason,
  });

  if (error) {
    const cleaned = error.message.replace(/^.*?:\s*/, "").trim();
    return NextResponse.json(
      { error: cleaned.charAt(0).toUpperCase() + cleaned.slice(1) },
      { status: 400 },
    );
  }

  if (data === "already_resolved") {
    return NextResponse.json(
      { error: "That dispute has already been resolved." },
      { status: 409 },
    );
  }
  if (data === "not_found") {
    return NextResponse.json(
      { error: "That dispute no longer exists." },
      { status: 404 },
    );
  }

  // The decision is made and audited by now. Telling the student must not turn
  // a successful resolution into an error, so a failure here is logged and the
  // scheduled queue (and /api/health) is where it would show.
  try {
    await tellTheStudent(db, disputeId, data === "upheld", reason);
  } catch (notifyError) {
    console.error(
      "dispute resolved but the student was not notified",
      notifyError,
    );
  }

  return NextResponse.json({ ok: true, outcome: data });
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

async function tellTheStudent(
  db: ReturnType<typeof createServiceClient>,
  disputeId: string,
  upheld: boolean,
  reason: string,
): Promise<void> {
  const { data: dispute } = ok(
    await db
      .from("attendance_disputes")
      .select("student_id, session_instances(held_on, courses(code))")
      .eq("id", disputeId)
      .maybeSingle(),
    "the resolved dispute",
  );

  if (!dispute) return;

  const instance = one(
    dispute.session_instances as unknown as {
      held_on: string;
      courses: { code: string } | { code: string }[] | null;
    } | null,
  );
  const code = one(instance?.courses)?.code ?? "your course";
  const when = instance?.held_on ? formatDate(instance.held_on) : "that day";

  const title = upheld
    ? `From the HOD: your dispute on ${code} was reviewed`
    : `From the HOD: your dispute on ${code} was corrected`;

  const text = upheld
    ? `The Head of Department reviewed your dispute for ${code} on ${when}, and the record stands. Their note: ${reason}`
    : `The Head of Department corrected your attendance for ${code} on ${when}. Their note: ${reason}`;

  ok(
    await db.rpc("queue_notification", {
      p_recipient_id: dispute.student_id,
      p_kind: "hod_message",
      p_title: title,
      p_body: text,
      p_link: "/disputes",
    }),
    "the dispute outcome notice",
  );

  // Sent now rather than on the next scheduled tick, the same as an HOD message.
  await dispatchQueuedNotifications(25);
}
