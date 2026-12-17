// Planning a visit: which day, at what time, a note, the guests (and which place, when none is given).
// Also changes or removes one of my plans. Plans are private (see server/src/plans.ts).

import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog, Spinner, X, invalidate, normalize, useToast } from "@paulbayfield/ui";
import { api, type Place, type Plan } from "../lib/api";
import { useApp } from "../lib/app";
import { today } from "../lib/dates";
import { useSettings } from "../lib/settings";
import { CategoryBadge } from "./categories";

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export function PlanDialog({
  place,
  plan,
  onClose,
  onSaved,
}: {
  /** The place, when planning from its details. */
  place?: Pick<Place, "id" | "name">;
  /** One of my plans, to change it. */
  plan?: Plan;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useSettings();
  const { places } = useApp();
  const toast = useToast();
  const [placeId, setPlaceId] = useState(plan?.placeId ?? place?.id ?? "");
  const [search, setSearch] = useState("");
  const [day, setDay] = useState(plan?.day ?? today());
  const [time, setTime] = useState(plan?.time ?? "");
  const [note, setNote] = useState(plan?.note ?? "");
  const [guests, setGuests] = useState<string[]>(plan?.guests ?? []);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const choosing = !plan && !place;

  const found = useMemo(() => {
    const q = normalize(search.trim());
    return (places ?? []).filter((p) => !q || normalize(`${p.name} ${p.address}`).includes(q)).slice(0, 8);
  }, [places, search]);
  const chosen = choosing ? places?.find((p) => p.id === placeId) : undefined;

  /** The guests with what's typed (or pasted: several at once); null when one of them isn't an email. */
  const withTyped = (): string[] | null => {
    const added = typed
      .split(/[\s,;]+/)
      .map((s) => s.toLowerCase())
      .filter(Boolean);
    const wrong = added.find((e) => !isEmail(e));
    if (wrong) {
      setError(t("guestInvalid", { email: wrong }));
      emailInput.current?.focus();
      return null;
    }
    const all = [...new Set([...guests, ...added])];
    setGuests(all);
    setTyped("");
    setError(null);
    return all;
  };

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      invalidate("/app/plans");
      invalidate("/app/places/");
      toast(done);
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const save = () => {
    const all = withTyped();
    if (!all || !placeId || !day) return;
    const fields: Record<string, unknown> = { day, time: time || null, note, guests: all };
    // A time keeps the zone it was planned in, even when changed while travelling.
    if (time && !plan?.time) fields.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void run(() => (plan ? api(`/app/plans/${plan.id}`, { method: "PATCH", body: fields }) : api("/app/plans", { body: { ...fields, placeId } })), plan ? t("planChanged") : t("plannedToast"));
  };

  // On the page itself: the place's popup on the map would otherwise hold the dialog inside it.
  return createPortal(
    <Dialog title={plan ? plan.name : place ? t("planThis", { name: place.name }) : t("planVisit")} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {choosing && (
          <div className="plan-field">
            <span>{t("place")}</span>
            <input className="text-field" value={search} placeholder={t("findPlace")} aria-label={t("findPlace")} onChange={(e) => setSearch(e.target.value)} autoFocus />
            <div className="plan-places" role="listbox" aria-label={t("place")}>
              {found.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={p.id === placeId} className={`plan-place${p.id === placeId ? " active" : ""}`} onClick={() => setPlaceId(p.id)}>
                  <CategoryBadge category={p.category} size={22} />
                  <span>{p.name}</span>
                </button>
              ))}
              {found.length === 0 && <p className="muted small">{t("noPlacesHere")}</p>}
            </div>
            {chosen && !found.includes(chosen) && <span className="settings-hint">{t("chosenPlace", { name: chosen.name })}</span>}
          </div>
        )}

        <div className="field-row">
          <label className="field">
            <span>{t("day")}</span>
            <input type="date" className="text-field" value={day} onChange={(e) => setDay(e.target.value)} required />
          </label>
          <label className="field">
            <span>{t("timeOptional")}</span>
            <input type="time" className="text-field" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>{t("planNote")}</span>
          <input className="text-field" value={note} maxLength={300} placeholder={t("planNotePlaceholder")} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="plan-field">
          <span>{t("guests")}</span>
          {guests.length > 0 && (
            <ul className="plan-guests">
              {guests.map((email) => (
                <li key={email}>
                  <span>{email}</span>
                  <button type="button" aria-label={t("removeGuest", { email })} title={t("removeGuest", { email })} onClick={() => setGuests(guests.filter((g) => g !== email))}>
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="plan-guest-add">
            <input
              ref={emailInput}
              className="text-field"
              type="text"
              inputMode="email"
              autoComplete="off"
              value={typed}
              aria-label={t("guestEmail")}
              placeholder={t("guestPlaceholder")}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                // Enter adds the email; with nothing typed, it saves the plan as in the other fields.
                if ((e.key !== "Enter" && e.key !== ",") || !typed.trim()) return;
                e.preventDefault();
                withTyped();
              }}
            />
            <button type="button" className="text-button" disabled={!typed.trim()} onClick={withTyped}>
              {t("addGuest")}
            </button>
          </div>
          <span className="settings-hint">{t("guestsHint")}</span>
        </div>

        {error && <p className="error-text">{error}</p>}
        <div className="dialog-actions">
          {plan && (
            <button type="button" className="text-button danger" disabled={busy} onClick={() => void run(() => api(`/app/plans/${plan.id}`, { method: "DELETE" }), t("planRemoved"))}>
              {t("removePlan")}
            </button>
          )}
          <div className="toolbar-spacer" />
          <button type="button" className="text-button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="primary-button" disabled={busy || !placeId || !day}>
            {busy && <Spinner />}
            {plan ? t("save") : t("planIt")}
          </button>
        </div>
      </form>
    </Dialog>,
    document.body,
  );
}
