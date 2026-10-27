// Settings → Assistant: custom instructions for AI assistants, and the tokens MCP clients sign in with
// (see server/src/mcp.ts).

import { useState } from "react";
import { api, type ApiToken } from "../../lib/api";
import { useApp } from "../../lib/app";
import { invalidate, useApi } from "../../lib/hooks";
import { useSettings } from "../../lib/settings";
import { ConfirmDialog, CopyButton, useToast } from "../common";
import { Plus } from "../icons";
import { PageHeader, Row, useSaveProfile } from "./common";

export function AssistantPage() {
  const { t, f } = useSettings();
  const { me } = useApp();
  const { save, busy } = useSaveProfile();
  const toast = useToast();
  const tokens = useApi<ApiToken[]>("/app/tokens");
  const [instructions, setInstructions] = useState(me.instructions);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<ApiToken | null>(null);
  const [deleting, setDeleting] = useState<ApiToken | null>(null);
  const url = `${location.origin}/api/mcp`;
  const reload = () => {
    invalidate("/app/tokens");
    tokens.reload();
  };

  const token = created?.token ?? "<token>";
  const claudeCode = `claude mcp add --transport http llip ${url} --header "Authorization: Bearer ${token}"`;
  const json = JSON.stringify({ mcpServers: { llip: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);

  return (
    <>
      <PageHeader title={t("assistant")} hint={t("assistantHint")} />
      <section>
        <h3>{t("customInstructions")}</h3>
        <p className="settings-hint">{t("customInstructionsHint")}</p>
        <form
          className="instructions-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ instructions });
          }}
        >
          <textarea
            className="text-field"
            rows={6}
            maxLength={4000}
            value={instructions}
            placeholder={t("instructionsPlaceholder")}
            onChange={(e) => setInstructions(e.target.value)}
          />
          <div className="instructions-actions">
            <span className="small muted">{f.number(instructions.length)} / 4000</span>
            <button className="primary-button" disabled={busy || instructions.trim() === me.instructions}>
              {t("save")}
            </button>
          </div>
        </form>
      </section>

      <section className="settings-rows">
        <Row label={t("mcpUrl")} hint={t("mcpUrlHint")}>
          <span className="inline-form">
            <code className="small">{url}</code>
            <CopyButton text={url} />
          </span>
        </Row>
      </section>

      <section>
        <h3>{t("tokens")}</h3>
        <p className="settings-hint">{t("tokensHint")}</p>
        <form
          className="inline-form"
          style={{ margin: "10px 0" }}
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              setCreated(await api<ApiToken>("/app/tokens", { body: { name } }));
              setName("");
              reload();
            } catch (err) {
              toast((err as Error).message, "error");
            }
          }}
        >
          <input className="text-field" value={name} maxLength={60} placeholder={t("tokenNamePlaceholder")} onChange={(e) => setName(e.target.value)} />
          <button className="primary-button">
            <Plus size={14} />
            {t("newToken")}
          </button>
        </form>

        {created?.token && (
          <div className="token-created">
            <p className="small">{t("tokenCreated")}</p>
            <span className="inline-form">
              <code className="token-value">{created.token}</code>
              <CopyButton text={created.token} />
            </span>
          </div>
        )}

        {(tokens.data?.length ?? 0) === 0 ? (
          <p className="settings-empty">{t("noTokens")}</p>
        ) : (
          <div className="settings-list">
            {tokens.data!.map((tk) => (
              <div key={tk.id} className="settings-list-row">
                <div className="settings-list-main">
                  <span>{tk.name}</span>
                  <span className="small muted">
                    {t("createdAt", { when: f.relative(tk.createdAt, t) })} · {tk.lastUsedAt ? t("lastUsedAt", { when: f.relative(tk.lastUsedAt, t) }) : t("neverUsed")}
                  </span>
                </div>
                <button className="text-button danger" onClick={() => setDeleting(tk)}>
                  {t("delete")}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3>{t("connectClient")}</h3>
        <p className="settings-hint">{t("setupClaudeCode")}</p>
        <pre className="code-block">
          {claudeCode}
          <span className="copy-button">
            <CopyButton text={claudeCode} />
          </span>
        </pre>
        <p className="settings-hint" style={{ marginTop: 12 }}>
          {t("setupJson")}
        </p>
        <pre className="code-block">
          {json}
          <span className="copy-button">
            <CopyButton text={json} />
          </span>
        </pre>
      </section>

      {deleting && (
        <ConfirmDialog
          title={t("deleteToken")}
          text={t("deleteTokenConfirm", { name: deleting.name })}
          action={t("delete")}
          onConfirm={async () => {
            await api(`/app/tokens/${encodeURIComponent(deleting.id)}`, { method: "DELETE" });
            if (created?.id === deleting.id) setCreated(null);
            reload();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
