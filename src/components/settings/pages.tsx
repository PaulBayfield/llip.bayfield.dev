// Llip's settings: the shared pages from @paulbayfield/ui with Llip's rows in them, plus the assistant
// and Data, and for admins Users (the moderation page), the public page and public transport. And
// Llip's own shortcuts, listed with the shared ones.

import {
  AboutPage,
  Bus,
  Database,
  Globe,
  Info,
  Keyboard,
  PreferencesPage,
  ProfilePage,
  SecurityPage,
  ShortcutsPage,
  Shield,
  Sliders,
  Sparkles,
  UserIcon,
  Users,
  type AppShortcut,
  type SettingsGroup,
} from "@paulbayfield/ui";
import type { AppContextValue } from "../../lib/app";
import { useSettings } from "../../lib/settings";
import { DataPage, LlipPreferences, ProfileRows } from "./AccountPages";
import { AboutRows, PublicPageSettings, TransitSettings } from "./AdminPages";
import { AssistantPage } from "./AssistantPage";

export function useShortcuts(actions: { add?: () => void; save?: () => void; fit?: () => void }): AppShortcut[] {
  const { t } = useSettings();
  return [
    { keys: ["N"], label: t("scNewPlace"), key: "n", run: actions.add },
    { keys: ["S"], label: t("scSave"), key: "s", run: actions.save },
    { keys: ["F"], label: t("scFit"), key: "f", run: actions.fit },
  ];
}

export function useSettingsPages({ me, server, navigate }: AppContextValue, shortcuts: AppShortcut[]): SettingsGroup[] {
  const { t } = useSettings();
  const provider = server?.oidc?.name;
  return [
    {
      label: t("settings"),
      items: [
        {
          id: "profile",
          label: t("profile"),
          icon: <UserIcon />,
          render: () => (
            <ProfilePage provider={provider}>
              <ProfileRows />
            </ProfilePage>
          ),
        },
        {
          id: "preferences",
          label: t("preferences"),
          icon: <Sliders />,
          render: () => (
            <PreferencesPage appName={t("appName")}>
              <LlipPreferences />
            </PreferencesPage>
          ),
        },
        { id: "security", label: t("security"), icon: <Shield />, render: () => <SecurityPage provider={provider} /> },
        { id: "assistant", label: t("assistant"), icon: <Sparkles />, render: () => <AssistantPage /> },
        { id: "data", label: t("data"), icon: <Database />, render: () => <DataPage /> },
      ],
    },
    {
      label: t("appName"),
      items: [
        { id: "shortcuts", label: t("shortcuts"), icon: <Keyboard />, render: () => <ShortcutsPage shortcuts={shortcuts} panel /> },
        ...(me.role === "admin"
          ? [
              // Users are managed on the moderation page, with their places and reviews.
              { id: "users", label: t("users"), icon: <Users />, run: () => navigate({ name: "admin" }, { tab: "users" }) },
              { id: "public", label: t("publicPage"), icon: <Globe />, render: () => <PublicPageSettings /> },
              { id: "transit", label: t("transit"), icon: <Bus />, render: () => <TransitSettings /> },
            ]
          : []),
        {
          id: "about",
          label: t("about"),
          icon: <Info />,
          render: () => (
            <AboutPage appName={t("appName")} description={t("aboutText")} repo="PaulBayfield/llip.bayfield.dev">
              <AboutRows />
            </AboutPage>
          ),
        },
      ],
    },
  ];
}
