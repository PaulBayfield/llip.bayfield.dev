// Llip's rows in the shared settings pages (Profile, Preferences), and its Data page.

import { Download, PageHeader, Row, Select, Switch } from "@paulbayfield/ui";
import { useApp } from "../../lib/app";
import { useSettings } from "../../lib/settings";
import { CalendarFeed } from "./CalendarFeed";
import { ProfileStats } from "./ProfileStats";

/** On Profile: my places as the others see them, and my numbers. */
export function ProfileRows() {
  const { t } = useSettings();
  const { me, openProfile } = useApp();
  return (
    <>
      <section className="settings-rows">
        <Row label={t("yourPlaces")} hint={me.privateProfile ? t("yourProfilePrivate") : undefined}>
          <button className="text-button" onClick={() => openProfile(me.id)}>
            {t("seeMyPlaces")}
          </button>
        </Row>
      </section>
      <ProfileStats userId={me.id} />
    </>
  );
}

/** On Preferences: where a place opens, and the map's projection. */
export function LlipPreferences() {
  const { t, settings, update } = useSettings();
  return (
    <section className="settings-rows">
      <Row label={t("placeDetails")}>
        <Select
          label={t("placeDetails")}
          value={settings.placeDetails}
          onChange={(placeDetails) => update({ placeDetails })}
          options={[
            ["popover", t("popup")],
            ["panel", t("sidePanel")],
          ]}
        />
      </Row>
      <Row label={t("globe")} hint={t("globeHint")}>
        <Switch checked={settings.globe} onChange={(globe) => update({ globe })} label={t("globe")} />
      </Row>
    </section>
  );
}

export function DataPage() {
  const { t } = useSettings();
  return (
    <>
      <PageHeader title={t("data")} hint={t("dataHint")} />
      <CalendarFeed />
      <section className="settings-rows">
        <Row label={t("export")} hint={t("exportHint")}>
          <a className="text-button" href="/api/app/export" download>
            <Download size={14} />
            {t("download")}
          </a>
        </Row>
      </section>
    </>
  );
}
