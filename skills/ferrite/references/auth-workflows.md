# Auth workflows

The `auth` source package adds sign-in, sessions and access rules to an application. It's vendored into your crate, and accounts are stored in the application's own database. `ferrite add auth` replaces the older `ferrite auth` command.

Decide with the owner which routes ask for sign-in. A storefront keeps its catalogue public and signs people in for their account and checkout; an open poll can stay public throughout. Your request handler calls the package to check who is signed in, then applies the app's own roles, ownership and business rules. Run all commands from the directory holding `ferrite.json`.

## Private starters

The webapp, page-app, Alloy and Rsx starters come with Ferrite managed sign-in, so a new app is private to its owner from the first deploy. Run `ferrite check`, `ferrite test` and `ferrite deploy`. Claim a trial if needed, then sign in as the account owner. Configure group access in Dashboard settings. The CLI pins the Dashboard’s public signing keys and the app’s HTTPS origin. The app creates its session key on first use. You don't register any provider credentials.

## Accounts in an existing app

Run `ferrite add auth --for private`, `--for customers` or `--for players`, then `ferrite check`, `ferrite test` and `ferrite deploy`. The command installs the package, writes `src/app_auth.rs`, and edits `ferrite.json`. If your handler needs the call placed by hand, it prints the line to add. You have no OAuth client to register and no secret to set.

- `private` admits the owner, the people the owner adds in the Dashboard or at `/auth/access`, and holders of an invite.
- `customers` admits anyone who signs in with Google, GitHub or an email code.
- `players` also lets people start as guests. A guest who signs in for the first time keeps the same id.

Call `auth.answer(&request)` first and return an `Answer::Reply` as it is. Ask `visitor.require_user(&request)`, `require_account` (no guests) or `require_role`, and key stored data on `user.id`, which stays the same when someone changes their email address. Put `visitor.csrf_field()` in every form. Streams and WebSockets open with a ticket from `POST /auth/ticket` and `auth.redeem_ticket`. Delete what the app kept for `auth.deleted_users`, then call `auth.forget_user`. `/auth/admin` is the administration page. The [Accounts page](https://docs.ferrite.cloud/developers/accounts.md) has each call.

## Install and wire a direct provider

For a public site, start with `ferrite new webapp my-site --public`. To use your own GitHub or Google provider, change into `my-site` and add auth:

```sh
ferrite add auth --own-client
ferrite check
ferrite test
```

`ferrite add auth --own-client` vendors OAuth authorization-code login with PKCE, store-backed opaque sessions, a single session cookie (`__Host-ferrite_auth`), CSRF verification, and an access list under `src/auth/`, then prints the crate-root declaration to wire in. Then finish the three steps in `src/auth/SETUP.md`:

1. Update `ferrite.json`: every `api` route reaching the auth package or reading a session must forward `cookie`, `origin`, `sec-fetch-site`, `sec-fetch-user`, `sec-fetch-mode`, `sec-fetch-dest`, `x-csrf-token`, `accept`, and `content-type`. Bind a `store` handle and an `egress` handle named `auth-providers` declaring the configured providers' endpoints: GitHub (`https://github.com/login/oauth/access_token`, `https://api.github.com/user`, `https://api.github.com/user/emails`) and Google (`https://oauth2.googleapis.com/token`, `https://www.googleapis.com/oauth2/v3/certs`).
2. Set runtime secrets with `ferrite secrets set <NAME>` (value on stdin) or MCP `set_secret`, then deliver them via `ferrite deploy`: `auth_public_origin` (the exact lowercase origin printed by `ferrite host`, with no path or trailing slash), `auth_session_key` (at least 32 random bytes), `auth_allow` (the access list), and each enabled provider's client ID and secret (`auth_github_client_id`, `auth_github_client_secret`, `auth_google_client_id`, `auth_google_client_secret`). Setting a client ID activates that provider; configure at least one. `auth_dev_mode` is for plain-HTTP local fleets, so leave it unset on a public Ferrite host.
3. Register each OAuth client with its provider. On GitHub, create an OAuth app whose callback URL is `<auth_public_origin>/auth/callback/github`; the package requests the `user:email` scope. On Google, create a web OAuth client (`<number>-<hash>.apps.googleusercontent.com`) whose authorised redirect URI is `<auth_public_origin>/auth/callback/google`; the package requests `openid email profile` and accepts an address once Google marks `email_verified` true. Existing callbacks at custom paths can be preserved through `AuthOptions::callback_paths`.

Wiring auth takes one deploy. An app's address comes from `<account>/<name>`, so you know the public origin and OAuth callback URLs before the first build. After `ferrite add auth --own-client` (which prints the origin, callback URLs, and one `ferrite secrets set` command per missing secret once `ferrite login` has selected an account), run `ferrite host` (`--json` returns one object with `origin` and `callbacks`), register the callback URL with the provider, set every secret (`openssl rand -base64 48 | ferrite secrets set auth_session_key` generates a fresh session secret; include `auth_dev_mode` only on a plain-HTTP local fleet), and run `ferrite deploy` once. If the deploy reports `DEPLOY_AUTH_SECRETS_MISSING`, set the secrets it names and run it again, so that gated routes work from the first request. Over MCP without a CLI, call `app_host {app}` for the origin and callback URLs; `set_secret` works ahead of the first deploy. If `tools/list` omits `app_host`, derive the hostname as described in `mcp-operations.md`, or deploy once, read `host` from `build_status` or `list_apps`, set the secrets, and deploy again. Complete these steps as part of building the app, and keep every value in the secret store.

## Access list

Authentication proves who someone is, and the access list decides who may enter. `auth_allow` accepts comma- or whitespace-separated entries: `*` admits any user vouched for by a configured provider (the normal choice for customer-facing products), `@example.com` matches a verified email domain, `alice@example.com` matches a verified address, and `github:<id>` or `google:<sub>` pins a specific account by immutable provider ID for internal tools. `auth_admins` names administrators who can edit a store-backed extension of the list at `/auth/access` without redeploying. The stored extension takes specific entries; set `*` in `auth_allow` itself. Administrators are always admitted, and the list is checked on every request, so a change takes effect at once.

## Public pages and gated pages

The package checks every request inside your handler, so you control exactly what is public. Invoke `auth.handle` first for the package's own routes, then serve the public pages you list by name (calling `auth.session` if a public page displays signed-in state), and place `auth.gate` ahead of everything else, including unknown paths. Any route you add later then asks for sign-in by default. Return the reply `gate` produces unchanged:

- No session on browser navigation (`GET` with `accept` containing `text/html`): 303 redirect to `/auth/sign-in?return_to=<path>`.
- No session on any other request: 401 `{"error":"sign_in_required"}`.
- Signed in and outside the access list: 403 (HTML page for browser navigation, `{"error":"not_on_access_list"}` otherwise).
- State-changing request lacking the session CSRF token in `x-csrf-token` (returned by `GET /auth/session`) or the form-encoded `_csrf` field (`session.csrf_field()`), or originating from another origin: 403 whose body starts with `csrf:`.

Index application data by `session.subject().key()` (`github:<id>` or `google:<sub>`). It stays the same when someone changes their login name or email address.

## Verify

Fetch one public route and one gated route without cookies: the public route returns 200 and the gated route returns a 303 to sign-in. Sign in through the real provider on the deployed origin, inspect `GET /auth/session`, execute one state-changing action with the CSRF token, and sign out. Where you can, confirm that an identity outside `auth_allow` receives 403. Local tests check the wiring and code paths, and this pass on the live origin checks the provider registration and cookies.

## Password discovery

`ferrite add agent-ready` mounts `/.well-known/change-password`. If the app serves a password page, name it in `PageSource::change_password_url()`. Apps on the `auth` package sign in through OAuth, so they keep the default (`None`) and discovery returns 404. Password changes stay on the app's own page, outside MCP tools.

## When the person asks for SSO

The `auth` package supports GitHub and Google sign-in. To restrict an internal tool to a Google Workspace domain, configure Google as the provider and set `auth_allow` to `@yourcompany.com`: Google accounts pass a domain rule when Google's `hd` claim matches that domain, and GitHub accounts match on their verified primary email address.

Use the `auth` package directly for your app. Keep provider credentials and access rules scoped to that app.
