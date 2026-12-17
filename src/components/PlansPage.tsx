// Planned visits (/plans): mine and those I'm a guest of, from today on, day by day. They also go to
// my calendar app (Settings → Data). PlaceDetails lists a place's own.

import { Calendar, MapPin, Pencil, Plus, useApi, useShell } from "@paulbayfield/ui";
import { useState } from "react";
import type { Plan } from "../lib/api";
import { useApp } from "../lib/app";
import { fromDay, today } from "../lib/dates";
import { useSettings } from "../lib/settings";
import { CategoryBadge } from "./categories";
import { PlanDialog } from "./PlanDialog";

/** "Thursday 24 December", with the year when it isn't this one. */
function useDayLabel() {
  const { f, t } = useSettings();
  return (day: string) => {
    if (day === today()) return t("today");
    if (day === today(1)) return t("tomorrow");
    const date = fromDay(day);
    const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
    return new Intl.DateTimeFormat(f.locale, { weekday: "long", day: "numeric", month: "long", year }).format(date);
  };
}

/** Who's behind a plan: its organiser when I'm a guest, else its guests. */
function usePlanPeople() {
  const { t, f } = useSettings();
  return (p: Plan) => (p.mine ? (p.guests.length ? t("withGuests", { names: f.list(p.guests) }) : null) : p.organizer ? t("plannedBy", { name: p.organizer }) : t("youreGuest"));
}

export function PlansPage() {
  const { t } = useSettings();
  const { openPlace, map } = useApp();
  const { openSettings } = useShell();
  const dayLabel = useDayLabel();
  const people = usePlanPeople();
  const req = useApi<Plan[]>(`/app/plans?from=${today()}&to=${today(365)}`, true);
  const [planning, setPlanning] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  const plans = req.data ?? [];
  const days = [...new Set(plans.map((p) => p.day))];
  const open = (p: Plan) => {
    openPlace(p.placeId);
    map?.flyTo(p.lng, p.lat);
  };

  return (
    <div className="saved-overlay">
      <div className="page saved-page">
        <div className="saved-head">
          <button className="primary-button" onClick={() => setPlanning(true)}>
            <Plus size={14} />
            {t("planVisit")}
          </button>
          <button className="text-button" onClick={() => openSettings("data")}>
            <Calendar size={14} />
            {t("subscribeCalendar")}
          </button>
        </div>

        {req.error && !req.data ? (
          <p className="error-text">{req.error}</p>
        ) : !req.data ? (
          <div className="skeleton" style={{ height: 240 }} />
        ) : plans.length === 0 ? (
          <div className="panel-empty">
            <Calendar size={28} />
            <strong>{t("noPlans")}</strong>
            <span className="muted small">{t("noPlansHint")}</span>
          </div>
        ) : (
          days.map((day) => (
            <section key={day} className="saved-group">
              <h2 className="saved-group-title plan-day">{dayLabel(day)}</h2>
              <div className="saved-grid">
                {plans
                  .filter((p) => p.day === day)
                  .map((p) => (
                    <div key={p.id} className="saved-card">
                      <CategoryBadge category={p.category} size={36} />
                      <div className="saved-card-text">
                        <button className="saved-card-name" onClick={() => open(p)}>
                          {p.name}
                        </button>
                        <span className="place-row-meta">{p.time ?? t("allDay")}</span>
                        {p.address && <span className="saved-card-address">{p.address}</span>}
                        {p.note && <span className="plan-note">{p.note}</span>}
                        {people(p) && <span className="saved-card-who plan-people">{people(p)}</span>}
                      </div>
                      <div className="saved-card-actions">
                        <button className="icon-button" title={t("showOnMap")} aria-label={t("showOnMap")} onClick={() => open(p)}>
                          <MapPin />
                        </button>
                        {p.mine && (
                          <button className="icon-button" title={t("changePlan")} aria-label={t("changePlan")} onClick={() => setEditing(p)}>
                            <Pencil />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </section>
          ))
        )}
      </div>
      {planning && <PlanDialog onClose={() => setPlanning(false)} onSaved={req.reload} />}
      {editing && <PlanDialog plan={editing} onClose={() => setEditing(null)} onSaved={req.reload} />}
    </div>
  );
}

/** A place's upcoming plans, in its details. */
export function PlacePlans({ plans, onEdit }: { plans: Plan[]; onEdit: (plan: Plan) => void }) {
  const { t } = useSettings();
  const dayLabel = useDayLabel();
  const people = usePlanPeople();
  return plans.map((p) => {
    const label = [dayLabel(p.day), p.time].filter(Boolean).join(" · ");
    return (
      <div key={p.id} className="place-line">
        <Calendar size={14} />
        <span className="place-plan">
          {p.mine ? (
            <button className="link-button" title={t("changePlan")} onClick={() => onEdit(p)}>
              {label}
            </button>
          ) : (
            <span>{label}</span>
          )}
          {p.note && <span className="plan-note">{p.note}</span>}
          {people(p) && <span className="small plan-people">{people(p)}</span>}
        </span>
      </div>
    );
  });
}
