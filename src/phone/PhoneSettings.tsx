// Settings on the phone: your lessons, and where your progress is kept.
import { Card, Stack, Text, Title } from "@mantine/core";
import { useSyncExternalStore } from "react";
import { LessonSettingsCard } from "@/components/coach/CoachSettings";
import { PageHeader } from "@/components/coach/ui";
import { type SaveState, store } from "./store";

const TEXT: Record<SaveState, string> = {
  connecting: "Connecting to your account…",
  account:
    "Saved to your Claude account, so you can pick it up on any device you are signed in on.",
  phone: "Saved on this device only for now. It goes to your account when that can be reached.",
};

export default function PhoneSettings() {
  const state = useSyncExternalStore(store.subscribe, () => store.state);
  return (
    <Stack>
      <PageHeader title="Settings" />
      <LessonSettingsCard />
      <Card withBorder>
        <Title order={5}>Your progress</Title>
        <Text mt={6}>{TEXT[state]}</Text>
        <Text mt={6} c="dimmed">
          This is separate from Coach on your computer. What you do here does not show up there yet.
        </Text>
      </Card>
    </Stack>
  );
}
