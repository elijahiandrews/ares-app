import { Text, View } from "react-native";
import type { Profile } from "../supabase";
import { C } from "../theme";

/**
 * One thin bar for a Viewer on an Acq.Desk Pro team (migration 0046): they see the whole desk and change nothing.
 * The database and the server refuse their changes too; this tells them why before they try.
 */
export default function ViewOnlyBanner({ profile }: { profile: Profile }) {
  if (profile.team?.my_role !== "viewer") return null;
  return (
    <View accessibilityRole="alert" style={{ paddingVertical: 8, paddingHorizontal: 16, backgroundColor: C.tint, borderBottomColor: C.line, borderBottomWidth: 1 }}>
      <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600", textAlign: "center" }}>
        View only: you can see {profile.team.owner_email ?? "the owner"}'s desk but not change it. Ask the owner to make you Acquisitions.
      </Text>
    </View>
  );
}
