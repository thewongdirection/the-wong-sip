# the-wong-sip

A personal, browser-based phone for calling landlines anywhere in the world over your internet connection, the way Skype Out used to work. It runs as a web page you open on any device, using the [Telnyx WebRTC SDK](https://developers.telnyx.com/docs/development/webrtc/js-sdk).

> **Status: step 1 of the build plan.** The page checks sign-in and the token service. Calling comes in step 3.

## How it works

```
Browser ──(Cloudflare Access sign-in)──► Cloudflare Pages
   │                                        │
   │ POST /api/token                        │ Pages Function
   │◄──── short-lived Telnyx login token ───┤  1. verifies the Access JWT
   │                                        │  2. checks the email allowlist
   │                                        │  3. asks Telnyx for a login token
   ▼                                           (API key stays server-side)
Telnyx WebRTC ──► phone network ──► landline
```

- **Front end** (`index.html`, `src/web/`): TypeScript + Vite, no framework.
- **Token function** (`functions/api/token.ts` → `src/server/`): verifies the Cloudflare Access JWT on every request. This is defence in depth on top of the Access policy. It then mints a Telnyx WebRTC login token, which lasts 24 hours. The Telnyx API key never reaches the browser.
- **Security headers** (`public/_headers`): a strict CSP and other headers. Later steps will widen `connect-src` and `media-src` for Telnyx.

## Setup (one-off)

1. **Telnyx**: create an account and top up a small balance. Then:
   - buy a number (it's your caller ID);
   - create a **SIP Credential Connection** and assign the number to it;
   - create one **Telephony Credential** on that connection and note its ID;
   - in the connection's **Outbound Voice Profile**, allow only the countries you call and set a daily spend limit.
2. **Cloudflare Pages**: create a project from this repo, with build command `npm run build` and output directory `dist`.
3. **Cloudflare Access** (Zero Trust): add a self-hosted application covering the Pages domain and its preview subdomains (`*.<project>.pages.dev`), with a policy allowing only your email. Note the team domain (`<team>.cloudflareaccess.com`) and the application's **AUD tag**.
4. **Environment variables** in the Pages project settings, for the **Production** environment only. Leave Preview empty, so preview deployments (`*.pages.dev` branch addresses) can't mint calling tokens. Set the API key as an encrypted secret:

   | Name | What |
   |------|------|
   | `TELNYX_API_KEY` | Telnyx API key (**secret**) |
   | `TELNYX_CREDENTIAL_ID` | Telephony credential ID |
   | `CF_ACCESS_TEAM_DOMAIN` | e.g. `yourteam.cloudflareaccess.com` |
   | `CF_ACCESS_AUD` | Access application AUD tag |
   | `ALLOWED_EMAILS` | Comma-separated emails allowed to call |

Never commit keys. `.dev.vars*` and `.env*` files are git-ignored (the `.example` files are templates with no values).

## Development

```sh
npm ci
npm run check      # type-check, tests, build
npm run dev        # front end only, on Vite's dev server
```

To run the token function locally, copy `.dev.vars.example` to `.dev.vars`, fill it in, and run `npm run build && npx wrangler pages dev dist`. The Access header isn't present locally, so `/api/token` answers 401 there, which is expected.

## Security

- `/api/token` accepts only `POST`. It requires a valid, unexpired Cloudflare Access JWT signed by your team's keys, with the right audience and an allowlisted email. It fails closed if the keys can't be fetched.
- Responses are `Cache-Control: no-store`. Error responses are generic. Logs never contain the API key, the Access JWT or the Telnyx token.
- CI runs type-checks, tests, a build, `npm audit`, a gitleaks secret scan and CodeQL.

## Roadmap

1. ~~Scaffold, CI, security headers~~
2. ~~Token function~~
3. Dial pad and first outbound call
4. In-call keypad, mute, contacts, history, installable PWA, call-length limit
5. Incoming calls on your number (bonus)
