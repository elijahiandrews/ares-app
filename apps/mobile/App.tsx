import { useEffect, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, KeyboardAvoidingView, Platform, SafeAreaView, ScrollView, Text, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { supabase, type Profile } from "./src/supabase";
import { C, ui } from "./src/theme";
import Auth from "./src/screens/Auth";
import Onboarding from "./src/screens/Onboarding";
import Search from "./src/screens/Search";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setProfile(session === null ? null : undefined);
      return;
    }
    setProfile(undefined);
    supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setLoadError("Couldn't load your account. Pull to retry or reopen the app.");
        setProfile((data as Profile | null) ?? null);
      });
  }, [session?.user.id]);

  let body;
  if (session === undefined || (session && profile === undefined)) {
    body = <ActivityIndicator color={C.gold} style={{ marginTop: 80 }} />;
  } else if (!session) {
    body = <Auth />;
  } else if (!profile?.onboarded_at) {
    body = <Onboarding userId={session.user.id} email={session.user.email ?? ""} onDone={setProfile} />;
  } else {
    body = <Search profile={profile} />;
  }

  return (
    <SafeAreaView style={ui.screen}>
      <StatusBar style="light" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={ui.wrap} keyboardShouldPersistTaps="handled">
          {loadError && <Text style={ui.error}>{loadError}</Text>}
          <View style={{ flex: 1 }}>{body}</View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
