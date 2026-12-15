/**
 * Desk Pro seats (2026-12-07). The owner holds one seat; each teammate, invited or joined, holds another.
 * The database enforces the same rule (invite_teammate in migration 0032); this is for the screen.
 */
export interface SeatMember {
  status: "invited" | "active";
}

/** Seats still free for new invites. */
export function seatsLeft(seats: number, members: SeatMember[]): number {
  return Math.max(0, Math.max(1, Math.floor(seats || 1)) - 1 - members.length);
}

/** One line for the Team card. */
export function seatLine(seats: number, members: SeatMember[]): string {
  const total = Math.max(1, Math.floor(seats || 1));
  if (total <= 1) return "Your plan has one seat. Acq.Desk Pro adds 2 teammates (3 seats).";
  const used = Math.min(total, 1 + members.length);
  const left = seatsLeft(total, members);
  return `${used} of ${total} seats used${left ? ` · ${left} free` : ""}`;
}

/** A plausible email, trimmed and lower-cased, or null. */
export function inviteEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}
