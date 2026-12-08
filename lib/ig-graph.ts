/**
 * Which Graph API host / account path to use for a connected account.
 *
 * The app supports two Meta login products:
 *
 *  1. "instagram" — Instagram API with Instagram Login (Business Login).
 *     Login via instagram.com/oauth/authorize, Instagram User token (starts
 *     with "IG"), calls go to graph.instagram.com and address the account as
 *     `/me`.
 *
 *  2. "unified" — Instagram API with Unified Login (Facebook Login for
 *     Business with a configuration id; the only option Meta offers to new
 *     apps). Login via facebook.com/dialog/oauth?config_id=..., the token is a
 *     Business Integration System User token (starts with "EAA"), and every call
 *     goes to graph.facebook.com addressing the Instagram account by its id —
 *     `/me` on that token is the system user, not the Instagram account.
 *
 * The mode is derived from the stored token itself, so accounts connected
 * before Unified Login was enabled keep working without a migration.
 */

export type IgLoginMode = "instagram" | "unified"

/** Graph version for graph.instagram.com (Instagram Login). Unchanged from before. */
export const IG_GRAPH_VERSION = "v24.0"

/**
 * Graph version for graph.facebook.com (Unified Login). Meta's Unified Login
 * docs use v27.0; override with META_GRAPH_API_VERSION (e.g. "v27.0").
 */
export function fbGraphVersion(): string {
  const v = process.env.META_GRAPH_API_VERSION?.trim()
  return v && /^v\d+\.\d+$/.test(v) ? v : "v27.0"
}

export function fbGraphBase(): string {
  return `https://graph.facebook.com/${fbGraphVersion()}`
}

export const IG_GRAPH_BASE = `https://graph.instagram.com/${IG_GRAPH_VERSION}`

export interface IgAuth {
  token: string
  mode: IgLoginMode
  /** Instagram professional account id. Required for unified mode. */
  accountId: string | null
}

/** Either a resolved IgAuth or a bare Instagram Login token (legacy callers). */
export type IgAuthLike = string | IgAuth

/** Facebook-issued tokens (user, page, system user) start with "EAA". */
export function tokenLoginMode(token: string | null | undefined): IgLoginMode {
  return typeof token === "string" && token.startsWith("EAA") ? "unified" : "instagram"
}

/** Build the auth context for a `users` row. */
export function igAuth(user: {
  access_token: string
  business_account_id?: string | number | null
  page_id?: string | number | null
  id?: string | number | null
}): IgAuth {
  const mode = tokenLoginMode(user.access_token)
  const raw = user.business_account_id ?? user.page_id ?? user.id ?? null
  return { token: user.access_token, mode, accountId: raw === null || raw === undefined ? null : String(raw) }
}

export function resolveIgAuth(auth: IgAuthLike): IgAuth {
  if (typeof auth !== "string") return auth
  return { token: auth, mode: tokenLoginMode(auth), accountId: null }
}

/** Base URL (host + version) for this account's Graph calls. */
export function graphBase(auth: IgAuthLike): string {
  return resolveIgAuth(auth).mode === "unified" ? fbGraphBase() : IG_GRAPH_BASE
}

/**
 * Path segment that addresses the connected Instagram account: `me` for
 * Instagram Login, the account id for Unified Login.
 */
export function accountNode(auth: IgAuthLike): string {
  const a = resolveIgAuth(auth)
  if (a.mode === "instagram") return "me"
  if (!a.accountId) {
    // Never throw from a path builder (callers sit outside try/catch); Meta
    // will reject `me` with a clear error that the send path logs.
    console.error("[ig-graph] Unified Login account is missing its Instagram account id")
    return "me"
  }
  return encodeURIComponent(a.accountId)
}

/** True when this deployment is configured to log in with Unified Login. */
export function unifiedLoginConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_META_CONFIG_ID?.trim())
}
