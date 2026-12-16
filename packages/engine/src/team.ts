/**
 * Acq.Desk Pro seats (2026-12-07; 5 seats and roles since 2026-12-16, migration 0046). The owner holds one seat;
 * each teammate, invited or joined, holds another. The database enforces the same rules (invite_teammate,
 * set_teammate_role, desk_can_write); this is for the screen.
 */
export interface SeatMember {
  status: "invited" | "active";
  role?: TeamRole;
}

/** A teammate's role. The owner isn't a role here: the owner always has the whole desk. */
export type TeamRole = "acquisitions" | "viewer";
export const TEAM_ROLES: TeamRole[] = ["acquisitions", "viewer"];

/** Seats on Acq.Desk Pro (the owner plus four teammates). */
export const PRO_SEATS = 5;

/** What each role can do, in one line for the Team card. */
export function roleLabel(role: TeamRole | "owner"): { name: string; line: string } {
  if (role === "owner") return { name: "Owner", line: "The whole desk: buy box, settings, billing, calls and the team." };
  if (role === "viewer") return { name: "Viewer", line: "Sees every lead, deal, note and conversation. Changes nothing." };
  return { name: "Acquisitions", line: "Works leads and deals, logs calls and texts, approves max offers, keeps follow-ups." };
}

/** May this person change the desk? Owners and Acquisitions can; Viewers can't. */
export function canWrite(role: TeamRole | "owner" | null | undefined): boolean {
  return role !== "viewer";
}

/** Seats still free for new invites. */
export function seatsLeft(seats: number, members: SeatMember[]): number {
  return Math.max(0, Math.max(1, Math.floor(seats || 1)) - 1 - members.length);
}

/** One line for the Team card. */
export function seatLine(seats: number, members: SeatMember[]): string {
  const total = Math.max(1, Math.floor(seats || 1));
  if (total <= 1) return `Your plan has one seat. Acq.Desk Pro adds ${PRO_SEATS - 1} teammates (${PRO_SEATS} seats).`;
  const used = Math.min(total, 1 + members.length);
  const left = seatsLeft(total, members);
  return `${used} of ${total} seats used${left ? ` · ${left} free` : ""}`;
}

/** A plausible email, trimmed and lower-cased, or null. */
export function inviteEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}
