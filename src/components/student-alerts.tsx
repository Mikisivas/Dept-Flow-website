"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BellRing, Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Notifications used to live behind Profile, which meant a message from the
 * HOD reached a student's phone as a push and then waited, unseen, for them to
 * open a screen they had no reason to open. For an alert system that is the
 * wrong way round: the alert has to come to the student, on whatever screen
 * they are already on.
 *
 * One fetch feeds both the bell in the top bar and the banner above the page,
 * so the two can never disagree. It refreshes on every navigation, whenever the
 * tab regains focus, and once a minute while it stays open.
 */

type Latest = { id: string; title: string; body: string; createdAt: string };

type AlertsState = {
  unread: number;
  latest: Latest | null;
  markAllRead: () => Promise<void>;
};

const AlertsContext = createContext<AlertsState>({
  unread: 0,
  latest: null,
  markAllRead: async () => {},
});

const POLL_MS = 60_000;

export function StudentAlertsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const [latest, setLatest] = useState<Latest | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch("/api/notifications", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as {
        unread: number;
        latest: Latest | null;
      };
      setUnread(data.unread);
      setLatest(data.latest);
    } catch {
      // Offline or a dropped connection: keep what is on screen. A bell that
      // flickers to zero because the network blinked would be a false all-clear.
    } finally {
      inFlight.current = false;
    }
  }, []);

  // Every navigation, so opening or leaving /notifications is reflected at once.
  useEffect(() => {
    void refresh();
  }, [pathname, refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const timer = window.setInterval(onVisible, POLL_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(timer);
    };
  }, [refresh]);

  const markAllRead = useCallback(async () => {
    await fetch("/api/notifications", { method: "POST" });
    await refresh();
    router.refresh();
  }, [refresh, router]);

  const value = useMemo(
    () => ({ unread, latest, markAllRead }),
    [unread, latest, markAllRead],
  );

  return (
    <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>
  );
}

export function useStudentAlerts() {
  return useContext(AlertsContext);
}

/** The count, as the badge on a nav item or the bell. Hidden at zero. */
export function UnreadCount({ className }: { className?: string }) {
  const { unread } = useStudentAlerts();
  if (unread <= 0) return null;
  return (
    <span
      className={cn(
        // Brand fill carries black text, never white (2.64:1). The number is
        // the signal; the colour only helps.
        "inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[12px] leading-5 font-semibold text-on-brand tabular",
        className,
      )}
    >
      {unread > 99 ? "99+" : unread}
    </span>
  );
}

/** The bell in the top bar. A real link, so it works without scripts. */
export function AlertBell({ className }: { className?: string }) {
  const { unread } = useStudentAlerts();
  const label =
    unread > 0 ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <Link
      href="/notifications"
      aria-label={label}
      className={cn(
        "relative flex h-11 w-11 items-center justify-center rounded-md text-ink hover:bg-surface-sunken",
        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-text",
        className,
      )}
    >
      {unread > 0 ? (
        <BellRing className="h-5 w-5" aria-hidden="true" />
      ) : (
        <Bell className="h-5 w-5 text-muted" aria-hidden="true" />
      )}
      {unread > 0 ? (
        <UnreadCount className="pointer-events-none absolute top-0.5 right-0 ring-2 ring-surface" />
      ) : null}
    </Link>
  );
}

/**
 * The newest unread message, above the page, until the student acts on it.
 *
 * Not shown on /notifications itself, where the list is the page.
 */
export function AlertBanner() {
  const pathname = usePathname();
  const { unread, latest, markAllRead } = useStudentAlerts();
  const [working, setWorking] = useState(false);

  if (unread <= 0 || !latest || pathname === "/notifications") return null;

  const more = unread - 1;

  return (
    <section
      aria-live="polite"
      aria-label="Unread notification"
      className="mb-5 flex flex-col gap-3 rounded-lg border border-info bg-info-tint p-4 text-ink"
    >
      <div className="flex gap-3">
        <BellRing
          className="mt-0.5 h-5 w-5 shrink-0 text-info"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold text-slate">
            New message{unread > 1 ? "s" : ""} · {unread} unread
          </p>
          <h2 className="mt-0.5 text-[15px] leading-snug font-semibold">
            {latest.title}
          </h2>
          <p className="mt-1 line-clamp-3 text-[14px] leading-relaxed text-slate">
            {latest.body}
          </p>
          {more > 0 ? (
            <p className="mt-1.5 text-[13px] text-muted">
              and {more} more {more === 1 ? "message" : "messages"}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button asChild className="w-full sm:w-auto">
          <Link href="/notifications">Read {unread > 1 ? "them" : "it"}</Link>
        </Button>
        <Button
          variant="secondary"
          className="w-full sm:w-auto"
          aria-disabled={working}
          onClick={async () => {
            setWorking(true);
            try {
              await markAllRead();
            } finally {
              setWorking(false);
            }
          }}
        >
          {working ? "Working…" : "Mark read"}
        </Button>
      </div>
    </section>
  );
}
