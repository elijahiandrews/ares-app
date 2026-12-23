// Who the eight agents are: a mark, a color, one line of character (redesign, Dec 22, Elijah: "Each agent should
// have their own personality"). Pure data, no React: the command center drawing uses the same marks, and that
// drawing is also built for the homepage.

export type AgentKey = "scout" | "pricer" | "offer" | "matchmaker" | "envoy" | "logger" | "auditor" | "closer";

/** One mark on a 24-unit grid: path data, [cx, cy, r] for a ring, [cx, cy, r, 1] for a filled dot. */
export type MarkPart = string | number[];

export interface AgentIdentity {
  /** The name people see. The agent stored as "pricer" is shown as Analyst. */
  name: string;
  /** Who they are, in a few words. */
  tagline: string;
  /** What they say before they have done anything, in their own voice. */
  idle: string;
  /** Their color on a light page and on a dark one. */
  color: { light: string; dark: string };
  mark: MarkPart[];
  /** The closest ready-made icon, where the drawn mark can't be used (phones). */
  feather: "eye" | "bar-chart-2" | "tag" | "users" | "send" | "book-open" | "search" | "key";
}

export const AGENT_ORDER: AgentKey[] = ["scout", "pricer", "offer", "matchmaker", "envoy", "logger", "auditor", "closer"];

export const AGENT: Record<AgentKey, AgentIdentity> = {
  scout: {
    name: "Scout", tagline: "Always looking.", idle: "I read the county records for your ZIPs every day.",
    color: { light: "#2F7D4E", dark: "#6FD39A" }, feather: "eye",
    mark: [[7, 15.5, 4], [17, 15.5, 4], "M5.5 11.8V6.8a1.8 1.8 0 0 1 3.6 0v4.7M18.5 11.8V6.8a1.8 1.8 0 0 0-3.6 0v4.7M9.1 9h5.8M11 15.5h2", [7, 15.5, 1, 1], [17, 15.5, 1, 1]],
  },
  pricer: {
    name: "Analyst", tagline: "Shows the math.", idle: "I value each house from dated county sales.",
    color: { light: "#3E6C8F", dark: "#8DB8DA" }, feather: "bar-chart-2",
    mark: ["M3.5 3.5v17h17", "M7 16.5l3.5-4.5 3.2 2.6 5-6.8", [18.7, 7.8, 1.7, 1], [10.5, 12, 1.3, 1]],
  },
  offer: {
    name: "Offer", tagline: "Holds the line.", idle: "I work out your max offer. Nothing goes out until you say yes.",
    color: { light: "#9A6A12", dark: "#E8B654" }, feather: "tag",
    mark: ["M3.5 12.3V5.2a1.7 1.7 0 0 1 1.7-1.7h7.1l8 8a1.7 1.7 0 0 1 0 2.4l-6.4 6.4a1.7 1.7 0 0 1-2.4 0l-8-8z", [8, 8, 1.7, 1], "M11 13.5l3 3M13.5 11l3 3"],
  },
  matchmaker: {
    name: "Matchmaker", tagline: "Knows who is buying.", idle: "I show who bought nearby. I never contact them.",
    color: { light: "#7A5C9A", dark: "#C0A3DE" }, feather: "users",
    mark: [[8, 7.5, 3.2], [16, 7.5, 3.2], "M2.5 20.5c0-3.6 2.4-5.8 5.5-5.8 1.6 0 3 .6 4 1.7 1-1.1 2.4-1.7 4-1.7 3.1 0 5.5 2.2 5.5 5.8z", "M12 16.4v4.1"],
  },
  envoy: {
    name: "Envoy", tagline: "Drafts. Never sends.", idle: "I draft your replies. You send them.",
    color: { light: "#2A7F86", dark: "#6FCBD2" }, feather: "send",
    mark: ["M21 3L2.8 10.3l6.9 2.9 2.9 6.9L21 3z", "M9.7 13.2L15 8.5", "M4 18.5l2.5-2.5M7.5 21l1.5-1.5"],
  },
  logger: {
    name: "Logger", tagline: "Writes it all down.", idle: "I write your morning brief.",
    color: { light: "#6B6F3A", dark: "#BFC389" }, feather: "book-open",
    mark: ["M6 3.5h10.5A1.5 1.5 0 0 1 18 5v14a1.5 1.5 0 0 1-1.5 1.5H6z", "M6 3.5v17M9.5 8h5M9.5 11.5h5M9.5 15h3", "M3.5 7h3.5M3.5 12h3.5M3.5 17h3.5"],
  },
  auditor: {
    name: "Auditor", tagline: "Catches what slipped.", idle: "I check your deals for anything that slipped.",
    color: { light: "#A14B3B", dark: "#F0958A" }, feather: "search",
    mark: [[10.5, 10.5, 6.8], "M15.5 15.5L21 21", "M7.3 10.7l2.3 2.3 4-4.5"],
  },
  closer: {
    name: "Closer", tagline: "Checklists, never contracts.", idle: "I build your closing checklist once an offer is accepted.",
    color: { light: "#5A6068", dark: "#B4BAC2" }, feather: "key",
    mark: [[8, 16, 4.5], [8, 16, 1.3, 1], "M11.3 12.7L20.5 3.5M16.5 7.5l3 3M13.8 10.2l2.5 2.5"],
  },
};

/** The agent an activity line belongs to; anything unknown is filed under Logger, as the command center does. */
export const agentKey = (a: string | null | undefined): AgentKey => (a && a in AGENT ? (a as AgentKey) : "logger");
