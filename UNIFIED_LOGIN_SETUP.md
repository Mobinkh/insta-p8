# Setup: Instagram API with Unified Login

New Meta apps no longer get "Instagram API with Instagram Login". They get
**Use cases → Instagram API → API setup with Unified login**, which is Facebook
Login for Business with a *configuration id*. This app supports both. Setting
`NEXT_PUBLIC_META_CONFIG_ID` switches it to Unified Login.

In this guide, `https://YOUR-APP.vercel.app` is your deployed domain (for
example `https://personal-insta-automations.vercel.app`).

---

## What is different from the old login

| | Instagram Login (old) | Unified Login (new) |
|---|---|---|
| Login page | `instagram.com/oauth/authorize` | `facebook.com/dialog/oauth?config_id=…` |
| App id used | Instagram app ID | Meta **App ID** (App settings → Basic) |
| Secret used | Instagram app secret | Meta **App secret** (App settings → Basic) |
| Token | Instagram User token, 60 days (`IG…`) | System-user token (`EAA…`), expiry set by the configuration |
| API host | `graph.instagram.com/…/me/…` | `graph.facebook.com/…/{ig-account-id}/…` |
| Permissions | `scope=` in the URL | Chosen in the configuration |

The app picks the API host for each account from its saved token. Accounts
connected with the old login keep working.

---

## Step 1: Environment variables

Set these in **Vercel → Project → Settings → Environment Variables**
(Production), and in `.env.local` for local development.

| Variable | Where to get it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API → `anon` `public` key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` key (keep secret) |
| `NEXT_PUBLIC_META_APP_ID` | Meta App Dashboard → App settings → Basic → **App ID**. It is also the `client_id=` value in the Login URL Meta shows you. |
| `NEXT_PUBLIC_META_CONFIG_ID` | The `config_id=` value in that Login URL (Facebook Login for Business → Configurations). |
| `META_APP_SECRET` | App settings → Basic → **App secret** → Show. It exchanges the login code and verifies webhook signatures. |
| `NEXT_PUBLIC_INSTAGRAM_REDIRECT_URI` | `https://YOUR-APP.vercel.app/api/instagram/callback`. It must match the redirect URI registered in Step 3 exactly. |
| `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` | A random string you make up. Paste the same value into the webhook form in Step 4. |
| `SESSION_SECRET` | A random string of at least 32 characters. **Required in production**; login fails without it. Generate one with the command below. |
| `GROQ_API_KEY` *(optional)* | https://console.groq.com, for AI auto-replies |

Leave `NEXT_PUBLIC_INSTAGRAM_APP_ID`, `INSTAGRAM_APP_ID` and
`INSTAGRAM_APP_SECRET` **empty**. They are only used by the old login.

Generate random values in PowerShell:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
```

Run it twice: once for `SESSION_SECRET` and once for
`INSTAGRAM_WEBHOOK_VERIFY_TOKEN`.

> `NEXT_PUBLIC_*` values are built into the page, so **redeploy after you
> change them**.

---

## Step 2: Supabase

Run `schema.sql` once in the Supabase SQL editor (see `SUPABASE_SETUP.md`).

---

## Step 3: Login configuration and redirect URL

1. App Dashboard → **Use cases → Instagram API → API setup with Unified login**.
2. **Create / choose a configuration.**
   - Token type: *System-user access token*. Set **expiry to Never** if it is
     offered. Otherwise the account has to reconnect when the token expires.
   - Assets: **Instagram account**. Your account must be selected here.
   - Permissions: `instagram_basic`, `instagram_manage_messages` and
     `instagram_manage_comments`. Add others only if you need them.
3. **"Select the registered URL where people are sent after they log in"**:
   choose or add
   `https://YOUR-APP.vercel.app/api/instagram/callback`.
   If it is not in the list, add it under **Facebook Login for Business →
   Settings → Valid OAuth Redirect URIs**, save, and come back. It must be
   identical to `NEXT_PUBLIC_INSTAGRAM_REDIRECT_URI`: `https`, no trailing
   slash, same path.
4. The **Login URL** Meta then shows is what the app's "Connect Instagram"
   button builds for you. You do not need to paste it anywhere. Just copy the
   `client_id` and `config_id` from it into the env vars.

---

## Step 4: Webhooks

Deploy with the env vars from Step 1 **before** this step. Meta calls your
server when you click *Verify and save*.

| Field | Value |
|---|---|
| **Callback URL** | `https://YOUR-APP.vercel.app/api/instagram/webhook` |
| **Verify token** | the exact value of `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` |

Then subscribe to these fields: **`comments`**, **`messages`**,
**`messaging_postbacks`**.

When you connect your account (Step 5), the app also subscribes it to webhooks
automatically (`POST /{ig-account-id}/subscribed_apps`). If that fails, the
Vercel logs show
`[unified-login] webhook subscription failed`.

---

## Step 5: Connect and test

1. Open `https://YOUR-APP.vercel.app` and click Connect. You will see a
   Facebook-hosted page that lets you log in with Instagram.
2. Approve the access request. You land on `/dashboard`.
3. Create an automation and comment or DM from **another** account.

### Notes

- While the app is in Development mode, only people with a role on the app
  (Admin, Developer or Tester) can connect. Webhooks for real comments need the
  app to be **Live**. Going Live requires a privacy policy URL (this app serves
  `/privacy`) and Advanced Access for the permissions.
- An Instagram account must be **professional** (Business or Creator), and
  **public** for comment webhooks.
- Only one private reply is allowed per comment. Turn off other comment
  auto-replies on the account, including Meta Business Suite's.
- If you see "No Instagram account was shared with the app", the configuration
  is missing the Instagram account as an asset.
- Switching an existing account from the old login to Unified Login reuses its
  database row, so its automations are kept.
