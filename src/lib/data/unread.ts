import "server-only";

import { createUserClient } from "@/lib/supabase/client";
import { currentAccessToken, currentUser } from "@/lib/auth/current-user";
import { ok } from "@/lib/supabase/result";

export type UnreadSummary = {
  /** How many notifications the student has not opened. */
  unread: number;
  /** The newest unread one, or null when there is none. */
  latest: { id: string; title: string; body: string; createdAt: string } | null;
};

/**
 * What the shell needs to put an alert in front of the student on every
 * screen: the count, and the newest unread message.
 *
 * Same rule as `loadNotifications` in student.ts: no `recipient_id` filter,
 * because the policy is what scopes it. Kept in its own file so the alerts can
 * be added without touching student.ts.
 */
export async function loadUnreadSummary(): Promise<UnreadSummary> {
  const session = await currentUser();
  if (!session) throw new Error("Not signed in");

  const db = createUserClient(await currentAccessToken());

  const { data, count } = ok(
    await db
      .from("notifications")
      .select("id, title, body, created_at", { count: "exact" })
      .is("read_at", null)
      .order("created_at", { ascending: false })
      .limit(1),
    "the student's unread notifications",
  );

  const newest = data?.[0];
  return {
    unread: count ?? (newest ? 1 : 0),
    latest: newest
      ? {
          id: newest.id,
          title: newest.title,
          body: newest.body,
          createdAt: newest.created_at,
        }
      : null,
  };
}
