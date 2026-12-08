import { fbGraphBase } from "./ig-graph"
import { redactSecrets } from "./redact"

/**
 * Instagram API with Unified Login (Facebook Login for Business + config_id).
 *
 * Flow (Meta docs: instagram-api-with-unified-login/authentication):
 *   1. Browser -> https://www.facebook.com/dialog/oauth?client_id=<META_APP_ID>
 *        &config_id=<CONFIG_ID>&redirect_uri=...&response_type=code
 *        &override_default_response_type=true
 *   2. Server exchanges the code:
 *        GET graph.facebook.com/<v>/oauth/access_token
 *            ?client_id&client_secret&redirect_uri&code
 *      -> Business Integration System User access token ("EAA...").
 *   3. The Instagram account comes from /me/assigned_instagram_accounts
 *      (`/me` on this token is the system user, not the Instagram account).
 *   4. Subscribe the account to webhooks: POST /{ig-id}/subscribed_apps.
 */

export interface UnifiedLoginResult {
  accessToken: string
  /** Seconds until expiry, or null for a non-expiring system-user token. */
  expiresIn: number | null
  igAccountId: string
  username: string
  profilePic: string | null
  subscribed: boolean
}

export class UnifiedLoginError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

/** Fields this app's webhook processor handles. */
const WEBHOOK_FIELDS = ["comments", "messages", "messaging_postbacks"]

export function unifiedLoginEnv() {
  const appId = (process.env.META_APP_ID || process.env.NEXT_PUBLIC_META_APP_ID || "").trim()
  const appSecret = (process.env.META_APP_SECRET || "").trim()
  const redirectUri = (process.env.NEXT_PUBLIC_INSTAGRAM_REDIRECT_URI || "").trim()
  const missing = [
    !appId && "NEXT_PUBLIC_META_APP_ID",
    !appSecret && "META_APP_SECRET",
    !redirectUri && "NEXT_PUBLIC_INSTAGRAM_REDIRECT_URI",
  ].filter(Boolean) as string[]
  return { appId, appSecret, redirectUri, missing }
}

async function getJson(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(15000) })
  const data = await res.json().catch(() => null)
  return { ok: res.ok && !data?.error, status: res.status, data }
}

function metaMessage(data: any, fallback: string): string {
  const e = data?.error
  return (e?.error_user_msg || e?.message || fallback) as string
}

export async function completeUnifiedLogin(code: string): Promise<UnifiedLoginResult> {
  const { appId, appSecret, redirectUri, missing } = unifiedLoginEnv()
  if (missing.length) throw new UnifiedLoginError(`Missing env vars: ${missing.join(", ")}`, 500)

  const base = fbGraphBase()

  // 1. Code -> system-user token. redirect_uri must match the login link exactly.
  const tokenUrl =
    `${base}/oauth/access_token?` +
    new URLSearchParams({ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code }).toString()
  const tok = await getJson(tokenUrl)
  if (!tok.ok || !tok.data?.access_token) {
    console.error("[unified-login] token exchange failed:", tok.status, redactSecrets(tok.data?.error ?? tok.data))
    const msg = metaMessage(tok.data, "Token exchange failed")
    if (/already been used|has been used/i.test(msg)) throw new UnifiedLoginError("Code already used", 400)
    throw new UnifiedLoginError(msg, 400)
  }
  const accessToken: string = tok.data.access_token
  const rawExpiry = Number(tok.data.expires_in)
  const expiresIn = Number.isFinite(rawExpiry) && rawExpiry > 0 ? rawExpiry : null
  const auth = `access_token=${encodeURIComponent(accessToken)}`

  // 2. Which Instagram account was granted.
  let igAccountId: string | null = null
  let username: string | null = null
  const assigned = await getJson(`${base}/me/assigned_instagram_accounts?fields=id,username&${auth}`)
  if (assigned.ok && Array.isArray(assigned.data?.data) && assigned.data.data.length) {
    if (assigned.data.data.length > 1) {
      console.warn(
        `[unified-login] ${assigned.data.data.length} Instagram accounts assigned; using the first (${assigned.data.data[0].id})`,
      )
    }
    igAccountId = String(assigned.data.data[0].id)
    username = assigned.data.data[0].username ?? null
  } else {
    console.warn("[unified-login] /me/assigned_instagram_accounts gave no account:", redactSecrets(assigned.data?.error ?? assigned.data))
    // Fallback: the token's granular scopes name the Instagram account id.
    const dbg = await getJson(
      `${base}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`,
    )
    const scopes: any[] = dbg.data?.data?.granular_scopes ?? []
    for (const name of ["instagram_basic", "instagram_manage_messages", "instagram_manage_comments"]) {
      const hit = scopes.find((s) => s?.scope === name && Array.isArray(s.target_ids) && s.target_ids.length)
      if (hit) {
        igAccountId = String(hit.target_ids[0])
        break
      }
    }
  }
  if (!igAccountId) {
    throw new UnifiedLoginError(
      "No Instagram account was shared with the app. In the login configuration, make sure an Instagram account is selected as an asset, then log in again.",
      400,
    )
  }

  // 3. Profile details.
  let profilePic: string | null = null
  const profile = await getJson(`${base}/${encodeURIComponent(igAccountId)}?fields=id,username,profile_picture_url&${auth}`)
  if (profile.ok) {
    username = profile.data.username ?? username
    profilePic = profile.data.profile_picture_url ?? null
  } else {
    console.warn("[unified-login] profile lookup failed:", redactSecrets(profile.data?.error ?? profile.data))
  }

  // 4. Subscribe the account to webhooks. Non-fatal: login still succeeds and
  //    the failure is logged so it can be fixed from the dashboard.
  const sub = await getJson(`${base}/${encodeURIComponent(igAccountId)}/subscribed_apps`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ subscribed_fields: WEBHOOK_FIELDS.join(","), access_token: accessToken }).toString(),
  })
  if (!sub.ok) {
    console.error(
      "[unified-login] webhook subscription failed (automations will not fire until fixed):",
      sub.status,
      redactSecrets(sub.data?.error ?? sub.data),
    )
  }

  return {
    accessToken,
    expiresIn,
    igAccountId,
    username: username || `user_${igAccountId}`,
    profilePic,
    subscribed: sub.ok,
  }
}
