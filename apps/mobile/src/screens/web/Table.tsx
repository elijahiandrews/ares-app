import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { C } from "../../theme";

export interface Column<T> {
  key: string;
  label: string;
  flex?: number;
  align?: "left" | "right";
  render: (row: T) => React.ReactNode;
  /** value to sort by; leave out for unsortable columns */
  sort?: (row: T) => string | number | null;
}

/** Dashboard table: sortable headers, hover rows, click to open. Web only. */
export default function Table<T>({ rows, columns, rowKey, onRow, empty, initialSort, limit, bare, onSort }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  onRow?: (r: T) => void;
  empty?: string;
  initialSort?: { key: string; dir: 1 | -1 };
  /** show only the first N rows after sorting (the screen offers "Show more") */
  limit?: number;
  /** The rows come already in this order (a long list sorted by the server); called when a header is pressed. */
  onSort?: (s: { key: string; dir: 1 | -1 }) => void;
  /** no card of its own, for a table inside a tile */
  bare?: boolean;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const col = sort && columns.find((c) => c.key === sort.key);
  const sorted = col?.sort && !onSort
    ? [...rows].sort((a, b) => {
        const x = col.sort!(a), y = col.sort!(b);
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : x > y ? 1 : 0) * sort!.dir;
      })
    : rows;

  return (
    <View style={bare ? { marginHorizontal: -14 } : { borderColor: C.line, borderWidth: 1, borderRadius: 22, overflow: "hidden", backgroundColor: C.card, paddingHorizontal: 8, paddingVertical: 4 }}>
      <View style={{ flexDirection: "row", borderBottomColor: C.line, borderBottomWidth: 1, paddingVertical: 12, paddingHorizontal: 14 }}>
        {columns.map((c) => (
          <Pressable accessibilityRole="button"
            key={c.key}
            disabled={!c.sort}
            onPress={() => {
              const next = { key: c.key, dir: (sort?.key === c.key && sort.dir === -1 ? 1 : -1) as 1 | -1 };
              setSort(next);
              onSort?.(next);
            }}
            style={{ flex: c.flex ?? 1, flexDirection: "row", alignItems: "center", gap: 4, paddingRight: 8, justifyContent: c.align === "right" ? "flex-end" : "flex-start" }}
          >
            <Text style={{ color: sort?.key === c.key ? C.gold : C.muted, fontSize: 12, fontWeight: "600" }}>{c.label}</Text>
            {sort?.key === c.key && <Feather name={sort.dir === 1 ? "chevron-up" : "chevron-down"} size={12} color={C.gold} />}
          </Pressable>
        ))}
      </View>
      {sorted.length === 0 && <Text style={{ color: C.muted, padding: 16 }}>{empty ?? "Nothing here yet."}</Text>}
      {(limit ? sorted.slice(0, limit) : sorted).map((r) => (
        <Pressable
          key={rowKey(r)}
          onPress={onRow ? () => onRow(r) : undefined}
          style={(s) => {
            const hovered = (s as { hovered?: boolean }).hovered;
            return { flexDirection: "row", alignItems: "center", paddingVertical: 14, paddingHorizontal: 14, borderTopColor: C.line, borderTopWidth: 1, borderRadius: hovered && onRow ? 12 : 0, backgroundColor: hovered && onRow ? C.sunk : "transparent" };
          }}
        >
          {columns.map((c) => (
            <View key={c.key} style={{ flex: c.flex ?? 1, minWidth: 0, alignItems: c.align === "right" ? "flex-end" : "flex-start", paddingRight: 8 }}>
              {c.render(r)}
            </View>
          ))}
        </Pressable>
      ))}
    </View>
  );
}

export const Cell = ({ children, strong, color }: { children: React.ReactNode; strong?: boolean; color?: string }) => (
  <Text style={{ color: color ?? C.ink, fontWeight: strong ? "700" : "500", fontSize: 14 }} numberOfLines={2}>
    {children}
  </Text>
);
