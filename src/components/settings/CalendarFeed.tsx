// Settings → Data → Calendar, as in Cooking: the planned visits go to Google Calendar (or Apple
// Calendar, Outlook), through a private address the calendar app follows or as a file imported once.

import { CopyButton, Download, Globe, Row, Spinner, invalidate, useApi, useToast } from "@paulbayfield/ui";
import { useState } from "react";
import { api } from "../../lib/api";
import { useSettings } from "../../lib/settings";

export function CalendarFeed() {
  const { t, lang } = useSettings();
  const toast = useToast();
  const req = useApi<{ token: string | null }>("/app/calendar-feed");
  const [busy, setBusy] = useState(false);
  const token = req.data?.token;
  const url = token ? `${location.origin}/api/public/calendar/${token}.ics?lang=${lang}` : null;

  const call = async (method: "POST" | "DELETE") => {
    setBusy(true);
    try {
      await api("/app/calendar-feed", { method });
      invalidate("/app/calendar-feed");
      req.reload();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-rows">
      <h3>{t("calendar")}</h3>
      <Row label={t("subscribeCalendar")} hint={t("feedHint")} stack>
        {url ? (
          <div className="feed-controls">
            <span className="inline-form">
              <code className="feed-url">{url}</code>
              <CopyButton text={url} />
            </span>
            <span className="inline-form">
              <button className="text-button" disabled={busy} title={t("feedRenewHint")} onClick={() => void call("POST")}>
                {t("feedRenew")}
              </button>
              <button className="text-button danger" disabled={busy} onClick={() => void call("DELETE")}>
                {t("feedOff")}
              </button>
            </span>
          </div>
        ) : (
          <button className="primary-button" disabled={busy || !req.data} onClick={() => void call("POST")}>
            {busy ? <Spinner /> : <Globe size={14} />}
            {t("feedCreate")}
          </button>
        )}
      </Row>
      <Row label={t("downloadIcs")} hint={t("downloadIcsHint")}>
        <a className="text-button" href={`/api/app/plans.ics?lang=${lang}`} download>
          <Download size={14} />
          .ics
        </a>
      </Row>
    </section>
  );
}
