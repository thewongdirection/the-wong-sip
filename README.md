# the-wong-sip

A personal, browser-based phone for calling landlines anywhere in the world over your internet connection, the way Skype Out used to work. It runs as a web page you open on any device, using the [Telnyx WebRTC SDK](https://developers.telnyx.com/docs/development/webrtc/js-sdk).

> **Status: dial pad and outbound calls.** Sign in, type a number with its country code and press Call. Contacts, history and the installable app come next.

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
  - `phone.ts` holds the calling logic (log in, one call at a time, mute, keypad tones) behind a small interface, so it is unit-tested without a browser.
  - `telnyxClient.ts` is the only file that touches the Telnyx SDK. Call-quality reports to Telnyx are turned off. Closing the tab hangs up on most browsers; iOS Safari doesn't always run that, so press Hang up there.
  - If the connection drops during a call (say, switching from Wi-Fi to mobile data), the page shows "Reconnecting…" and the SDK tries to carry the call over.
  - Answered calls are hung up after 60 minutes, with a warning on the page 2 minutes before. The page does this itself, so it only works while the page is running; keep the daily spend limit in Telnyx as the backstop. To change the limit, edit `MAX_CALL_MS` in `phone.ts`.
  - The page logs in to Telnyx on the first Call press and logs in again after 20 hours, before the 24-hour token runs out.
- **Token function** (`functions/api/token.ts` → `src/server/`): verifies the Cloudflare Access JWT on every request. This is defence in depth on top of the Access policy. It then mints a Telnyx WebRTC login token, which lasts 24 hours. The Telnyx API key never reaches the browser.
- **Security headers** (`public/_headers`): a strict CSP that allows connections only to this site and Telnyx (`wss://rtc.telnyx.com`) and, for translation, Gemini (`wss://generativelanguage.googleapis.com`), plus other headers. Only this site may use the microphone.

## Setup

Follow the [setup guide](docs/setup.md). In short, you need:

1. A Telnyx account that can call other numbers, with a SIP connection, a Telephony Credential, an API key and a caller ID.
2. A Cloudflare **Pages** project built from this repo (`npm run build`, output `dist`).
3. Cloudflare Access in front of it, allowing only your email.
4. The settings in the Pages project, for **Production** only. `TELNYX_API_KEY` and the optional `GEMINI_API_KEY` are secrets and must never be committed.

## Documentation

- [Setup guide](docs/setup.md): accounts, keys, every setting and how to check it works
- [How it works](docs/architecture.md): what happens during a call, the checks and the code map
- [Running and troubleshooting](docs/operations.md): common changes, replacing keys, errors and known limits

## Making a call

1. Open the site and sign in with Cloudflare Access.
2. Type or tap the number with its country code, e.g. `+81 3 1234 5678`. `00` works in place of `+`. Numbers without a country code are refused rather than guessed.
3. Press **Call** and allow the microphone when the browser asks. On a phone, the page must stay open during the call.
4. During the call, the keypad sends tones (for menus like "press 1"), and **Mute** and **Hang up** appear. Two moving waveforms show the sound from your microphone (**You**) and from the other side (**Them**). A flat line means silence, for example while you are muted.

### Live translation

Optional, and needs a [Gemini API key](docs/setup.md#9-live-translation-optional). Under **Live translation** you can turn on either side, before or during a call:

- **Translate my voice:** choose what you speak (or auto-detect) and what they hear. They hear only the translated voice, never your own.
- **Translate their voice:** choose what they speak (or auto-detect) and the language you want. You hear only the translated voice, or you can keep their own voice and read the translation.

Captions show what each side said and its translation. They stay on the page until the next call and are not saved. Translation runs a few seconds behind, so leave pauses. Translated voices are sent to Google, so tell the other person first.

### When a call fails

The page explains the failure and shows Telnyx's code in brackets, which you can look up in [Telnyx's list](https://support.telnyx.com/en/articles/4409457-telnyx-sip-response-codes) or give to their support.

- **Country not allowed (403 D13):** add the country to the Outbound Voice Profile in Telnyx.
- **Only verified numbers (403 D60):** Telnyx trial accounts can only call your own verified number.
- **No route (503):** usually the caller ID. Singapore blocks calls from overseas services that show a +65 number, so a verified Singapore mobile can't be used to call Singapore numbers.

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
- The Telnyx SDK is pinned to an exact version. `npm audit` reports a moderate advisory in the `uuid` copies it depends on (GHSA-w5hq-g745-h8pq). It affects only `v3`/`v5`/`v6` with a caller-supplied buffer, which the SDK doesn't use, and its shipped bundle includes its own copy, so it isn't exploitable here. It clears when Telnyx updates.

## Roadmap

1. ~~Scaffold, CI, security headers~~
2. ~~Token function~~
3. ~~Dial pad and first outbound call~~ (with in-call keypad and mute)
4. ~~Call-length limit~~, contacts, history, installable PWA
5. Incoming calls on your number (bonus)
