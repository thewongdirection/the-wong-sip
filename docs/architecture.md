# How it works

## The parts

| Part | Where | Job |
|------|-------|-----|
| Page | `index.html`, `src/web/` | Dial pad, call controls and audio |
| Token function | `functions/api/token.ts`, `src/server/` | Checks who you are and gets a Telnyx login token |
| Cloudflare Access | Cloudflare dashboard | Blocks everyone who isn't signed in |
| Telnyx | Telnyx portal | Carries the call to the phone network |

There is no database. The server stores nothing, and the page keeps nothing after it is closed.

## What happens when you press Call

1. The page checks the number. It must have a country code: `+` or `00`. Spaces, dashes, dots and brackets are ignored.
2. If it has no usable login, it sends `POST /api/token`. The Access sign-in cookie goes with the request.
3. Cloudflare Access checks the sign-in and adds a signed token (JWT) to the request.
4. The token function checks the request (see below) and asks Telnyx for a login token, using the API key and credential ID.
5. The page receives the login token and the caller number. The API key never leaves the server.
6. The page logs in to Telnyx over `wss://rtc.telnyx.com`, asks for the microphone and places the call.
7. Telnyx rings the number. Audio then flows between the browser and Telnyx using WebRTC.
8. When either side hangs up, the page shows why and returns to the dial pad.

Later calls reuse the login. It is renewed after 20 hours, because Telnyx tokens last 24.

## Token function checks

`POST /api/token` runs these in order and stops at the first failure:

| Check | Failure |
|-------|---------|
| The method is POST | 405 |
| The request came from our own page | 403 |
| All required settings are present and valid | 500 |
| An Access JWT is present | 401 |
| The JWT has the right issuer and audience, is in date, has an allowed email and is signed by your team's key | 403 |
| Cloudflare's signing keys could be loaded | 503 |
| Telnyx issued a token | 502 |

Success is `200` with `{ "token": "…", "callerNumber": "+…" }`. `callerNumber` is left out if it isn't set. Signing keys are cached for 10 minutes.

Access already blocks strangers before they reach the function. The function checks again so that a mistake in the Access policy doesn't open the phone to everyone.

## Code map

| File | Job |
|------|-----|
| `src/web/main.ts` | Connects the page's buttons to the phone logic |
| `src/web/phone.ts` | The call logic: login, one call at a time, mute, keypad tones, call limit. Tested without a browser. |
| `src/web/telnyxClient.ts` | The only file that uses the Telnyx SDK |
| `src/web/waveforms.ts` | Draws the in-call waveforms |
| `src/web/audioLevel.ts` | Measures how loud each side is. Audio is only measured in the page, never recorded or sent. |
| `src/web/callStatus.ts` | Turns Telnyx states and errors into messages |
| `src/web/connection.ts` | Calls `/api/token` and explains failures |
| `src/server/tokenHandler.ts` | Runs the checks above |
| `src/server/accessAuth.ts` | Verifies the Access JWT |
| `src/server/telnyx.ts` | Asks Telnyx for the login token |
| `src/server/config.ts` | Reads and validates the settings |
| `src/shared/e164.ts` | Phone number rules, used by the page and the server |
| `public/_headers` | Security headers, including the content security policy |
| `wrangler.toml` | Pages project name, output directory and compatibility date |

## Safeguards

- **Spending:** the Telnyx daily limit and prepaid balance cap the cost. The page also hangs up after 60 minutes (`MAX_CALL_MS` in `phone.ts`), but only while it is running.
- **Destinations:** Telnyx refuses countries not ticked in the outbound voice profile.
- **Access:** sign-in, then a second check of the email and signature in the function.
- **Previews:** preview deployments need sign-in and have no settings, so they can't place calls.
- **Browser:** the content security policy only lets the page connect to itself and Telnyx.
- **Logs:** they never contain the API key, the Access JWT or the Telnyx token.

## Deployment

Merging to `main` makes Cloudflare Pages build and publish the site. Other branches get preview addresses. GitHub runs type-checks, tests, a build, a dependency audit, a secret scan and CodeQL on each pull request. The Pages build runs separately and doesn't wait for them, so check they pass before merging.
