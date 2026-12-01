"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * One lecture, one button. Opening it shows a box for what happened; sending it
 * hands the dispute to the HOD, and the page refreshes into "with the HOD".
 */
export function DisputeForm({ sessionId, label }: { sessionId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Dispute this lecture
      </Button>
    );
  }

  async function send() {
    setWorking(true);
    setError(null);
    try {
      const response = await fetch("/api/disputes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, note }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok) {
        setError(data.error ?? "We couldn't send that. Try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("You appear to be offline. Try again when you're connected.");
    } finally {
      setWorking(false);
    }
  }

  const id = `dispute-note-${sessionId}`;

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="text-[14px] font-medium text-ink">
        What happened on {label}?
      </label>
      <textarea
        id={id}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        rows={4}
        maxLength={500}
        placeholder="For example: I was in the hall the whole lecture, but my code was rejected."
        aria-invalid={error ? true : undefined}
        className={cn(
          "w-full rounded-md border border-line bg-surface px-3 py-2 text-base text-ink",
          "placeholder:text-muted",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-text)]",
          "aria-[invalid=true]:border-danger",
        )}
      />
      <div className="flex items-center justify-between text-[13px] text-muted">
        <span>The HOD reads this and decides.</span>
        <span className="tabular">{note.length}/500</span>
      </div>
      {error ? (
        <p role="alert" className="text-[14px] text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={send} aria-disabled={working} disabled={working || note.trim().length < 10}>
          {working ? "Sending…" : "Send to the HOD"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
