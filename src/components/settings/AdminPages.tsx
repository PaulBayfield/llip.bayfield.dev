import { useEffect, useRef, useState } from "react";
import { ROLES, api, type AdminUser, type Role, type TransitCatalogueEntry, type TransitNetwork } from "../../lib/api";
import { useApp } from "../../lib/app";
import { invalidate, useApi } from "../../lib/hooks";
import { useSettings } from "../../lib/settings";
import type { UpdateCheck } from "../../lib/updates";
import { ConfirmDialog, CopyButton, Dialog, Dropdown, Spinner, useToast } from "../common";
import { Ban, Check, Clock, ExternalLink, Eye, EyeOff, Lock, MoreHorizontal, Plus, Search, Star } from "../icons";
import { PageHeader, Row, Switch } from "./common";

/** The anonymous public page (/public): ratings without comments or names, for anyone. */
export function PublicPageSettings() {
  const { t } = useSettings();
  const { server } = useApp();
  const toast = useToast();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [mcpEnabled, setMcpEnabled] = useState<boolean | null>(null);
  const on = enabled ?? server?.publicPage ?? false;
  const mcpOn = mcpEnabled ?? server?.publicMcp ?? false;
  const url = `${location.origin}/public`;
  const mcpUrl = `${location.origin}/api/public/mcp`;
  const save = async (path: string, value: boolean, done: (v: boolean) => void) => {
    try {
      await api(path, { method: "PUT", body: { enabled: value } });
      done(value);
      invalidate("/app/server");
      toast(t("saved"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const toggle = (value: boolean) => save("/app/admin/public-page", value, setEnabled);
  return (
    <>
      <PageHeader title={t("publicPage")} hint={t("publicPageHint")} />
      <section className="settings-rows">
        <Row label={t("publicPageEnable")} hint={t("publicPageEnableHint")}>
          <Switch checked={on} onChange={(v) => void toggle(v)} label={t("publicPageEnable")} />
        </Row>
        <Row label={t("publicPageLink")} hint={url} disabled={!on}>
          <CopyButton text={url} />
          <a className="icon-button small" href="/public" target="_blank" rel="noreferrer noopener" aria-label={t("publicPage")}>
            <ExternalLink size={14} />
          </a>
        </Row>
        <Row label={t("publicMcpEnable")} hint={t("publicMcpEnableHint")} disabled={!on}>
          <Switch checked={mcpOn} disabled={!on} onChange={(v) => void save("/app/admin/public-mcp", v, setMcpEnabled)} label={t("publicMcpEnable")} />
        </Row>
        <Row label={t("publicMcpLink")} hint={mcpUrl} disabled={!on || !mcpOn}>
          <CopyButton text={mcpUrl} />
        </Row>
      </section>
    </>
  );
}

/** Asks why before a moderation action; the reason goes in the activity log. */
export function ReasonDialog({
  title,
  text,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  action: string;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useSettings();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="dialog-text">{text}</p>
      <form
        className="dialog-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onConfirm(reason.trim());
            onClose();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label className="field">
          {t("reason")}
          <textarea className="text-field" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("reasonPlaceholder")} autoFocus />
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="primary-button danger" disabled={busy}>
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Everyone's account. On the moderation page, `onReviews` and `onHistory` jump to their reviews and their entries in the log. */
export function UsersPage({ onReviews, onHistory }: { onReviews?: (id: string) => void; onHistory?: (id: string) => void } = {}) {
  const { t, f } = useSettings();
  const { me, server } = useApp();
  const toast = useToast();
  /** Admin rights follow the provider's groups: the page can't grant or remove them. */
  const groupAdmins = !!server?.oidc?.adminGroups;
  const users = useApi<AdminUser[]>("/app/admin/users");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const [suspending, setSuspending] = useState<AdminUser | null>(null);
  const reload = () => {
    invalidate("/app/admin/users");
    users.reload();
  };
  const patch = async (id: string, body: Record<string, unknown>) => {
    try {
      await api(`/app/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body });
      reload();
      toast(t("saved"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <>
      <PageHeader title={t("users")} hint={groupAdmins ? `${t("usersHint")} ${t("adminsFromGroups", { name: server!.oidc!.name })}` : t("usersHint")} />
      <section>
        <div className="settings-list">
          {(users.data ?? []).map((u) => (
            <div key={u.id} className="settings-list-row">
              <div className="settings-list-main">
                <span>
                  {u.name || u.id} <span className="muted small">@{u.id}</span>
                  {u.id === me.id && <span className="badge">{t("you")}</span>}
                  {u.role !== "collaborator" && (
                    <span className={`badge${u.role === "admin" ? " good" : ""}`} title={t(`roleHint_${u.role}`)}>
                      {t(`role_${u.role}`)}
                    </span>
                  )}
                  {!u.ssoLinked && <span className="badge" title={t("pendingHint")}>{t("pending")}</span>}
                  {u.privateProfile && (
                    <span className="badge" title={t("privateProfileHint")}>
                      <Lock size={11} /> {t("privateProfile")}
                    </span>
                  )}
                  {u.suspendedAt && (
                    <span className="badge bad" title={t("suspendedHint")}>
                      <Ban size={11} /> {t("suspended")}
                    </span>
                  )}
                </span>
                <span className="small muted">
                  {u.email ?? "—"} · {u.lastSeenAt ? t("lastSeen", { when: f.relative(u.lastSeenAt, t) }) : t("neverSeen")} · {t("userStats", { places: u.places, reviews: u.reviews })}
                </span>
                {u.suspendedAt && (
                  <span className="small muted">
                    {t("suspendedSince", { when: f.relative(u.suspendedAt, t) })}
                    {u.suspendedReason && <> · {u.suspendedReason}</>}
                  </span>
                )}
              </div>
              <Dropdown button={(_, toggle) => <button className="icon-button small" aria-label="More" onClick={toggle}><MoreHorizontal size={14} /></button>}>
                {(close) => (
                  <>
                    {onReviews && u.reviews > 0 && (
                      <button
                        onClick={() => {
                          close();
                          onReviews(u.id);
                        }}
                      >
                        {t("seeReviews")}
                        <Star size={14} />
                      </button>
                    )}
                    {onHistory && (
                      <button
                        onClick={() => {
                          close();
                          onHistory(u.id);
                        }}
                      >
                        {t("seeHistory")}
                        <Clock size={14} />
                      </button>
                    )}
                    {(onReviews || onHistory) && <div className="menu-separator" />}
                    <button
                      title={t("privateProfileHint")}
                      onClick={() => {
                        close();
                        void patch(u.id, { privateProfile: !u.privateProfile });
                      }}
                    >
                      {u.privateProfile ? t("makeVisible") : t("makePrivate")}
                      {u.privateProfile ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                    {u.id !== me.id && (
                    <>
                      <div className="menu-separator" />
                      <div className="menu-label">{t("role")}</div>
                      {ROLES.map((role) => (
                        <button
                          key={role}
                          className={u.role === role ? "active" : ""}
                          title={t(`roleHint_${role}`)}
                          disabled={groupAdmins && u.role !== role && (role === "admin" || u.role === "admin")}
                          onClick={() => {
                            close();
                            if (u.role !== role) void patch(u.id, { role });
                          }}
                        >
                          {t(`role_${role}`)}
                          {u.role === role && <Check size={14} />}
                        </button>
                      ))}
                      <div className="menu-separator" />
                      <button
                        onClick={() => {
                          close();
                          void patch(u.id, { signOut: true });
                        }}
                      >
                        {t("signOutEverywhere")}
                      </button>
                      {u.suspendedAt ? (
                        <button
                          onClick={() => {
                            close();
                            void patch(u.id, { suspended: false });
                          }}
                        >
                          {t("unsuspend")}
                        </button>
                      ) : (
                        <button
                          className="danger"
                          title={t("suspendedHint")}
                          onClick={() => {
                            close();
                            setSuspending(u);
                          }}
                        >
                          {t("suspend")}
                          <Ban size={14} />
                        </button>
                      )}
                      <div className="menu-separator" />
                      <button
                        className="danger"
                        onClick={() => {
                          close();
                          setDeleting(u);
                        }}
                      >
                        {t("deleteUser")}
                      </button>
                    </>
                    )}
                  </>
                )}
              </Dropdown>
            </div>
          ))}
        </div>
        <button className="text-button" style={{ marginTop: 10 }} onClick={() => setCreating(true)}>
          <Plus size={14} />
          {t("newUser")}
        </button>
      </section>
      {suspending && (
        <ReasonDialog
          title={t("suspendUser", { name: suspending.name || suspending.id })}
          text={t("suspendConfirm")}
          action={t("suspend")}
          onConfirm={async (reason) => {
            await api(`/app/admin/users/${encodeURIComponent(suspending.id)}`, { method: "PATCH", body: { suspended: true, reason } });
            reload();
            toast(t("userSuspended"));
          }}
          onClose={() => setSuspending(null)}
        />
      )}
      {creating && <NewUserDialog onClose={() => setCreating(false)} onCreated={reload} />}
      {deleting && (
        <ConfirmDialog
          title={t("deleteUser")}
          text={t("deleteUserConfirm", { name: deleting.name || deleting.id })}
          word={deleting.id}
          action={t("delete")}
          onConfirm={async () => {
            await api(`/app/admin/users/${encodeURIComponent(deleting.id)}`, { method: "DELETE" });
            reload();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}

function NewUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useSettings();
  const { server } = useApp();
  const toast = useToast();
  const [form, setForm] = useState<{ username: string; name: string; email: string; role: Role }>({ username: "", name: "", email: "", role: "collaborator" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <Dialog title={t("newUser")} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api("/app/admin/users", { body: form });
            onCreated();
            toast(t("userCreated"));
            onClose();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label className="field">
          {t("username")}
          <input className="text-field" value={form.username} onChange={(e) => set({ username: e.target.value })} autoFocus required />
        </label>
        <label className="field">
          {t("displayName")}
          <input className="text-field" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          {t("emailLabel")}
          <input className="text-field" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
        </label>
        <p className="dialog-text">{t("newUserHint", { name: server?.oidc?.name ?? "SSO" })}</p>
        <label className="field">
          {t("role")}
          <select value={form.role} onChange={(e) => set({ role: e.target.value as Role })}>
            {ROLES.filter((role) => role !== "admin" || !server?.oidc?.adminGroups).map((role) => (
              <option key={role} value={role}>
                {t(`role_${role}`)}
              </option>
            ))}
          </select>
          <span className="small muted">{t(`roleHint_${form.role}`)}</span>
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="primary-button" disabled={busy}>
            {t("create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Public transport networks: which ones this server imports from transport.data.gouv.fr, and how their last import went. */
export function TransitSettings() {
  const { t, f } = useSettings();
  const toast = useToast();
  const networks = useApi<TransitNetwork[]>("/app/admin/transit");
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [removing, setRemoving] = useState<TransitNetwork | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const results = useApi<TransitCatalogueEntry[]>(q.length >= 2 ? `/app/admin/transit/catalogue?q=${encodeURIComponent(q)}` : null);
  const reload = () => {
    invalidate("/app/admin/transit");
    networks.reload();
  };

  // While an import runs, the list refreshes; when one finishes, the map learns there are lines.
  const busy = (networks.data ?? []).some((n) => n.status === "importing" || n.status === "pending");
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) invalidate("/app/server");
    wasBusy.current = busy;
    if (!busy) return;
    const timer = window.setInterval(reload, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  const act = async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      reload();
      toast(message);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const on = new Set((networks.data ?? []).map((n) => n.id));

  return (
    <>
      <PageHeader title={t("transit")} hint={t("transitSettingsHint")} />
      <section>
        <div className="settings-list">
          {(networks.data ?? []).length === 0 && <div className="settings-list-row muted small">{t("transitNoNetworks")}</div>}
          {(networks.data ?? []).map((n) => (
            <div key={n.id} className="settings-list-row">
              <div className="settings-list-main">
                <span>
                  {n.title}
                  {n.status === "ready" && <span className="badge good">{t("transitReady")}</span>}
                  {(n.status === "importing" || n.status === "pending") && (
                    <span className="badge">
                      <Spinner /> {t("transitImporting")}
                    </span>
                  )}
                  {n.status === "failed" && (
                    <span className="badge bad" title={n.error}>
                      {t("transitFailed")}
                    </span>
                  )}
                </span>
                <span className="small muted">
                  {n.importedAt
                    ? t("transitStats", { routes: n.stats.routes ?? 0, stations: n.stats.stations ?? 0, when: f.relative(n.importedAt, t) })
                    : t("transitNeverImported")}
                  {n.stats.to && <> · {t("transitUntil", { date: f.mediumDate(n.stats.to) })}</>}
                </span>
                {n.status === "failed" && n.error && <span className="small error-text">{n.error}</span>}
              </div>
              <Dropdown button={(_, toggle) => <button className="icon-button small" aria-label="More" onClick={toggle}><MoreHorizontal size={14} /></button>}>
                {(close) => (
                  <>
                    <button
                      disabled={n.status === "importing"}
                      onClick={() => {
                        close();
                        void act(() => api(`/app/admin/transit/${encodeURIComponent(n.id)}/refresh`, { method: "POST" }), t("transitUpdating"));
                      }}
                    >
                      {t("transitUpdateNow")}
                    </button>
                    <a href={n.url} target="_blank" rel="noreferrer noopener">
                      {t("transitFeed")}
                      <ExternalLink size={14} />
                    </a>
                    <div className="menu-separator" />
                    <button
                      className="danger"
                      onClick={() => {
                        close();
                        setRemoving(n);
                      }}
                    >
                      {t("transitRemove")}
                    </button>
                  </>
                )}
              </Dropdown>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>{t("transitAdd")}</h3>
        <div className="search-field small">
          <Search size={14} />
          <input className="text-field" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("transitSearchPlaceholder")} />
        </div>
        {results.error && <p className="error-text small">{results.error}</p>}
        {q.length >= 2 && results.data && (
          <div className="settings-list" style={{ marginTop: 8 }}>
            {results.data.length === 0 && <div className="settings-list-row muted small">{t("noResults")}</div>}
            {results.data.map((e) => (
              <div key={e.id} className="settings-list-row">
                <div className="settings-list-main">
                  <span>{e.title}</span>
                  {e.area && <span className="small muted">{e.area}</span>}
                </div>
                {on.has(e.id) ? (
                  <span className="badge">{t("transitAdded")}</span>
                ) : (
                  <button className="text-button" onClick={() => void act(() => api("/app/admin/transit", { body: { id: e.id } }), t("transitAddedToast"))}>
                    <Plus size={14} />
                    {t("transitAddButton")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="small muted" style={{ marginTop: 8 }}>
          {t("transitSource")}{" "}
          <a href="https://transport.data.gouv.fr" target="_blank" rel="noreferrer noopener">
            transport.data.gouv.fr
          </a>
        </p>
      </section>
      {removing && (
        <ConfirmDialog
          title={t("transitRemove")}
          text={t("transitRemoveConfirm", { name: removing.title })}
          action={t("remove")}
          onConfirm={async () => {
            await api(`/app/admin/transit/${encodeURIComponent(removing.id)}`, { method: "DELETE" });
            reload();
            invalidate("/app/server");
            invalidate("/app/transit/map");
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

/** The version, whether a newer one is out, and where to find the source. */
export function AboutPage({ updates }: { updates: UpdateCheck }) {
  const { t, f } = useSettings();
  const { server } = useApp();
  const { status, checking, error, check } = updates;
  const version = status?.current ?? (server?.version && server.version !== "dev" ? server.version : __APP_VERSION__);
  const latest = status?.available ? status.latest : null;

  const hint = status?.disabled
    ? t("updateCheckOff")
    : checking
      ? t("checkingUpdates")
      : latest
        ? t("updateAvailable", { version: latest.version })
        : error
          ? t("updateCheckFailed")
          : status?.latest
            ? t("upToDate")
            : t("noReleases");

  return (
    <>
      <PageHeader title={t("about")} />
      <section className="settings-rows">
        <Row label={t("appName")} hint={t("aboutText")}>
          <span className="muted small tabular">{t("version", { version })}</span>
        </Row>
        <Row
          label={t("updates")}
          hint={
            <>
              {hint}
              {latest && <> {t("updateHowTo")}</>}
              {!latest && status?.checkedAt && !checking && !status.disabled && <> · {t("lastChecked", { when: f.relative(status.checkedAt, t) })}</>}
            </>
          }
        >
          {latest ? (
            <a className="primary-button" href={latest.url} target="_blank" rel="noreferrer">
              {t("whatsNew")}
            </a>
          ) : (
            !status?.disabled && (
              <button className="text-button" disabled={checking} onClick={() => void check()}>
                {t("checkForUpdates")}
              </button>
            )
          )}
        </Row>
        <Row label={t("allVersions")}>
          <a className="text-button" href={status?.releasesUrl ?? "https://github.com/PaulBayfield/llip.bayfield.dev/releases"} target="_blank" rel="noreferrer">
            <ExternalLink size={14} />
            {t("releaseNotes")}
          </a>
        </Row>
        <Row label={t("mapData")} hint={t("mapDataText")} />
        <Row label={t("sourceCode")}>
          <a className="text-button" href="https://github.com/PaulBayfield/llip.bayfield.dev" target="_blank" rel="noreferrer">
            <ExternalLink size={14} />
            GitHub
          </a>
        </Row>
      </section>
    </>
  );
}
