import { useState } from "react";
import { ROLES, api, type AdminUser, type Role } from "../../lib/api";
import { useApp } from "../../lib/app";
import { invalidate, useApi } from "../../lib/hooks";
import { useSettings } from "../../lib/settings";
import type { UpdateCheck } from "../../lib/updates";
import { ConfirmDialog, CopyButton, Dialog, Dropdown, useToast } from "../common";
import { Check, ExternalLink, Eye, EyeOff, Lock, MoreHorizontal, Plus } from "../icons";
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

export function UsersPage() {
  const { t, f } = useSettings();
  const { me, server } = useApp();
  const toast = useToast();
  /** Admin rights follow the provider's groups: the page can't grant or remove them. */
  const groupAdmins = !!server?.oidc?.adminGroups;
  const users = useApi<AdminUser[]>("/app/admin/users");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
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
                </span>
                <span className="small muted">
                  {u.email ?? "—"} · {u.lastSeenAt ? t("lastSeen", { when: f.relative(u.lastSeenAt, t) }) : t("neverSeen")} · {t("userStats", { places: u.places, reviews: u.reviews })}
                </span>
              </div>
              <Dropdown button={(_, toggle) => <button className="icon-button small" aria-label="More" onClick={toggle}><MoreHorizontal size={14} /></button>}>
                {(close) => (
                  <>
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
