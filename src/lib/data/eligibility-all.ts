import "server-only";

import { createServiceClient } from "@/lib/supabase/client";
import { requireHod } from "@/lib/data/hod";
import { allOk, ok } from "@/lib/supabase/result";

/**
 * Which eligibility lists are ready to be authorized together.
 *
 * Authorizing every course by hand is one dialog per course, which is a lot of
 * clicking at the one moment of the semester when the HOD has the least time.
 * This sorts the department's courses into four states so one action can
 * authorize everything that should be authorized and say plainly what it left
 * alone.
 *
 *   ready        not authorized, has students, and at least one lecture held
 *   authorized   already frozen; it is never touched
 *   no_lectures  nothing has been held, so authorizing would record every
 *                student as not eligible and freeze that
 *   no_students  nobody is enrolled, so there is no list to freeze
 *
 * "no_lectures" is the one that matters. A frozen list cannot be edited, so
 * the bulk action refuses to freeze a course whose only possible result is
 * "everyone ineligible" and leaves it for the HOD to authorize on its own, with
 * the per-course button, if that really is what they intend.
 */

export type CourseReadiness = {
  courseId: string;
  code: string;
  title: string;
  state: "ready" | "authorized" | "no_lectures" | "no_students";
  students: number;
  lectures: number;
};

export type AuthorizeAllPreview = {
  courses: CourseReadiness[];
  ready: number;
  authorized: number;
  notReady: number;
};

type Db = ReturnType<typeof createServiceClient>;

/** Shared by the screen and the API, so both agree on what "ready" means. */
export async function classifyCourses(db: Db): Promise<CourseReadiness[]> {
  const { data: session } = ok(
    await db
      .from("academic_sessions")
      .select("id")
      .eq("is_active", true)
      .single(),
    "session",
  );

  const { data: catalogue } = ok(
    await db
      .from("courses")
      .select("id, code, title")
      .eq("academic_session_id", session?.id ?? "")
      .order("code"),
    "catalogue",
  );

  const courses = catalogue ?? [];
  if (courses.length === 0) return [];

  const { data: lists } = ok(
    await db
      .from("eligibility_lists")
      .select("course_id, status")
      .in(
        "course_id",
        courses.map((course) => course.id),
      ),
    "lists",
  );

  const authorized = new Set(
    (lists ?? [])
      .filter((list) => list.status === "authorized")
      .map((list) => list.course_id),
  );

  // One count per course rather than one big select: a department's
  // enrolments can pass the row limit a single query is allowed to return, and
  // a silently truncated count is a wrong decision.
  const counts = allOk(
    await Promise.all(
      courses.map(async (course) => {
        const [students, lectures] = await Promise.all([
          db
            .from("enrolments")
            .select("id", { count: "exact", head: true })
            .eq("course_id", course.id)
            .is("dropped_at", null),
          db
            .from("session_instances")
            .select("id", { count: "exact", head: true })
            .eq("course_id", course.id)
            .eq("status", "closed"),
        ]);
        return {
          data: {
            courseId: course.id as string,
            students: students.count ?? 0,
            lectures: lectures.count ?? 0,
          },
          error: students.error ?? lectures.error,
        };
      }),
    ),
    "course counts",
  );

  const byCourse = new Map(counts.map((row) => [row.data.courseId, row.data]));

  return courses.map((course) => {
    const row = byCourse.get(course.id);
    const students = row?.students ?? 0;
    const lectures = row?.lectures ?? 0;

    let state: CourseReadiness["state"] = "ready";
    if (authorized.has(course.id)) state = "authorized";
    else if (students === 0) state = "no_students";
    else if (lectures === 0) state = "no_lectures";

    return {
      courseId: course.id,
      code: course.code,
      title: course.title,
      state,
      students,
      lectures,
    };
  });
}

export async function loadAuthorizeAllPreview(): Promise<AuthorizeAllPreview> {
  await requireHod();
  const courses = await classifyCourses(createServiceClient());

  return {
    courses,
    ready: courses.filter((course) => course.state === "ready").length,
    authorized: courses.filter((course) => course.state === "authorized")
      .length,
    notReady: courses.filter(
      (course) =>
        course.state === "no_lectures" || course.state === "no_students",
    ).length,
  };
}
