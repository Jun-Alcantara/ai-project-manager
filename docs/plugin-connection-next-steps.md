# Plugin connection: next steps

Companion to [plugin-connection-plan.md](./plugin-connection-plan.md), which
describes the design. This is the running checklist. Phase 1 is complete on
`main` as of 2026-07-30 and **not yet deployed**.

Ordering rationale: 0 is blocking and unblocks 1; 2 is small and makes phase 3
cheaper; 3 is the next big piece. Items marked **[claude]** are ones I can pick
up without you.

---

## 0. Deploy `main` — blocking

`cloud-context` is currently publishing plugin 0.9.0, which speaks only to
`/api/mcp/sse`. That endpoint exists on `main` and not in production, so **any
install or update today fails to connect** — including the second laptop. The
plugin and the backend have to move together.

- [ ] Deploy `main` to `thedevelofurr.online`
- [ ] Set `FRONTEND_URL` — `GET /api/config` falls back to `localhost:3000`, and
      that URL is what the plugin hands users for the web app
- [ ] Point `UPLOADS_DIR` at persistent storage — it defaults to
      `process.cwd()/uploads`, which most platforms wipe on redeploy, taking
      task attachments with it
- [ ] Expect `synchronize: true` to create `user_api_tokens` and
      `workspace_links` on first boot, against live data
- [ ] Smoke test: `curl https://thedevelofurr.online/api/config` and
      `curl -H "Authorization: Bearer <account-token>" …/api/mcp/whoami`
      → `scope: "user"`

## 1. Validate on the second laptop

The test that matters, because it exercises what could only be simulated
locally: the desktop token-file route (no `/plugin` dialog) and the picker in a
real session rather than a test harness.

- [ ] Settings → MCP → create an account token
- [ ] `~/.ai-project-manager/token`, `chmod 600` — no dialog involved
- [ ] `/plugin marketplace update junalcantara`, restart
- [ ] `/thedevelofurr:setup` in a real repo → the suggestion should fire off the
      git remote and need one word to confirm
- [ ] Create a task from the terminal, confirm it appears in the web app
- [ ] Settings → MCP → Connected directories shows that machine

If the suggestion fires and the confirmation is one word, phase 1 is proven.

## 2. Debt to clear before phase 2

Small, and each one makes the OAuth work smaller or safer.

- [ ] **Adopt migrations.** Two tables in via `synchronize`, and phase 2 adds
      OAuth clients, authorization codes, and refresh tokens. That is the wrong
      set of tables to auto-apply against production data. **[claude]**
- [ ] **Move MCP sessions out of the in-memory `Map`** in
      [mcp.controller.ts](../backend/src/ai/mcp/mcp.controller.ts) and
      [mcp-account.controller.ts](../backend/src/ai/mcp/mcp-account.controller.ts).
      It is the reason the 404-retry exists, and it breaks the moment a second
      instance runs. Phase 2's transport work touches this anyway. **[claude]**
- [ ] **Refresh [docs/plugin.md](./plugin.md)** — still describes project
      tokens, the UUID paste, and `setup_project`. Actively misleading now.
      **[claude]**
- [ ] **Decide what `/connect` is for.** It was the copy-a-UUID page; the picker
      replaced it. Either repurpose it as "how to connect your editor" or drop
      it. `diagnostics` still links there when unlinked.
- [ ] **Retire project-scoped tokens** one release after the account-token UI
      ships. Dual support is already in place and flagged deprecated in the UI.
- [ ] Optional: type the Express request in the MCP guard rather than `any` —
      16 of the repo's 107 `no-unsafe-*` lint errors are in the new code, all of
      that pattern. **[claude]**
- [ ] Delete the leftover test accounts `mcp-phase1@example.com`,
      `mcp-phase1-other@example.com`, `mcp-empty@example.com` from the dev DB —
      there is no user-delete endpoint, so this is a SQL job

## 3. Phase 2 — OAuth

Removes the token step for interactive users. **Decide the approach before
writing any of it** — it is the difference between roughly a week and roughly
three.

- [ ] **Decision: delegate to an IdP, or hand-roll the authorization server?**
      Hand-rolling means owning PKCE, refresh rotation, dynamic client
      registration, and a consent screen as security-critical code. Worth
      reviewing what the existing JWT auth can reuse before choosing.
- [ ] Protected-resource metadata (RFC 9728) + authorization-server metadata
- [ ] `/oauth/authorize` with PKCE, reusing the web session so an already
      signed-in user sees only a consent screen
- [ ] `/oauth/token` — code exchange, refresh, rotation
- [ ] `/oauth/register` — dynamic client registration
- [ ] `401` + `WWW-Authenticate` on the MCP endpoint to trigger discovery
- [ ] Streamable HTTP transport, replacing SSE
- [ ] Plugin ships a static `{"type": "http", "url": …}` and drops
      `mcp-server.js` entirely

**Keep the token path permanently.** Claude Code cannot run an OAuth flow in a
non-interactive session, so CI and SDK runs still need
`AIPM_API_TOKEN`/`~/.ai-project-manager/token`.

## 4. Phase 3 — teams

- [ ] `link_project` optionally writes a committed `.mcp.json` with the project
      in the URL, so a teammate who clones the repo only has to authenticate

---

## Suggested sequence

1. **You:** deploy (0), then validate on the laptop (1).
2. **Me, in parallel:** docs refresh, migrations, session store (2).
3. **Together:** the IdP decision, then phase 2.
