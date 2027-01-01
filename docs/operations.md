# Running and troubleshooting

## Common changes

After changing any setting in Cloudflare, redeploy with **Deployments → … → Retry deployment**.

| To do this | Change |
|------------|--------|
| Call another country | Tick it in Telnyx under **Outbound Voice → Allowed Destinations**. No redeploy needed. Telnyx may limit which countries your account level can call. |
| Change the daily limit | Telnyx **Outbound Voice** profile. No redeploy needed. |
| Change the caller ID | Verify or buy the number in Telnyx, then update `TELNYX_CALLER_NUMBER` |
| Let someone else use it | Add their email to **both** the Access policy and `ALLOWED_EMAILS`. They will spend your credit and show your caller ID. |
| Remove someone | Remove the email from both places. A Telnyx login they already have can last up to 24 hours. To cut it off sooner, replace the Telephony Credential. |
| Rename the Zero Trust team | Update `CF_ACCESS_TEAM_DOMAIN` |
| Recreate the Access application | Update `CF_ACCESS_AUD`, because the tag changes |
| Change the 60-minute call limit | `MAX_CALL_MS` in `src/web/phone.ts` |

### Replace the Telnyx API key

Do this at once if the key may have leaked.

1. Create a new key in Telnyx. Trial accounts can only have one, so delete the old one first.
2. Replace `TELNYX_API_KEY` in the Pages project's Production settings.
3. Redeploy, then run the [free check](setup.md#8-check-it-works).
4. Delete the old key in Telnyx.

If a key was ever committed, deleting the commit isn't enough. Replace the key.

## Troubleshooting

### Before the call starts

| The page says | Status | Check |
|---------------|--------|-------|
| Not signed in. Reload the page… | 401 or redirect | Reload and sign in again |
| This account is not allowed to make calls. | 403 | `ALLOWED_EMAILS`, `CF_ACCESS_AUD` and `CF_ACCESS_TEAM_DOMAIN` |
| The server is missing its settings. | 500 | All required settings are in **Production**, you redeployed, and `TELNYX_CALLER_NUMBER` is a valid `+` number. The function's log names the setting at fault. |
| Telnyx did not issue a calling token… | 502 | `TELNYX_API_KEY` and `TELNYX_CREDENTIAL_ID`. The credential must still exist in Telnyx. |
| The sign-in check is unavailable… | 503 | `CF_ACCESS_TEAM_DOMAIN`, then try again in a minute |
| Microphone access was blocked… | – | Allow the microphone for the site in the browser |

### Live translation

| The page says | Check |
|---------------|-------|
| Translation isn’t set up… | `GEMINI_API_KEY` is in **Production** and you redeployed |
| Gemini did not start the translation… | The key is valid, and its project has billing and quota |
| The connection to the translator was lost. | Turn that side off and on again to retry |
| They can’t hear you… | Turn off **Translate my voice** to speak directly |

### When Telnyx ends the call

Telnyx sends a status and often its own code. [Its full list is here](https://support.telnyx.com/en/articles/4409457-telnyx-sip-response-codes).

| Code | Meaning | Fix |
|------|---------|-----|
| 503 No Routes Found | Telnyx can't route the call, often because of the caller ID | Calling a Singapore number? See [Calling Singapore numbers](#calling-singapore-numbers). Otherwise ask Telnyx support. |
| 403 D13 | Country not allowed | Tick it in the outbound voice profile |
| 403 D35 or D51 | Caller ID not accepted or not verified | Check the number in Telnyx and `TELNYX_CALLER_NUMBER` |
| 403 D39 | Daily international spend limit reached | Wait, or review the limit |
| 403 D60 or 486 D61 | Account can only call verified numbers | Upgrade from Trial |

Telnyx's own call-debugging tools need a Paid account.

### Connected, but no sound

1. Call a line that plays a recording. If you hear it, the first number was at fault. This has happened with a real call: one number connected but was silent, while the next worked.
2. Check the computer's sound output and volume.
3. If they can't hear you, check which microphone the browser is using. It may default to a webcam.
4. If every number is silent, send Telnyx support the call times and numbers.

Hang up while you investigate. A connected call costs money even when it's silent.

### Site problems

- **A bad deployment:** in **Deployments**, roll back to the previous one, then fix it on a branch.
- **`/api/token` answers 404:** the project was created as a Worker. See [setup step 5](setup.md#5-cloudflare-pages-project).

## Known limits

- No ringing sound. Expect silence for up to 30 seconds or so before a call connects.
- Outbound calls only. The number can't receive calls in the app.
- On a phone, the page must stay open during a call. On an iPhone, press **Hang up** before closing it.
- Translation is a few seconds behind, and can get names and numbers wrong. Confirm anything important.
- No emergency calls. Use a normal phone.
- A Singapore (+65) caller ID can't be used to call Singapore numbers from this app. See [Calling Singapore numbers](#calling-singapore-numbers).

### Calling Singapore numbers

Calls to Singapore (+65) numbers fail when the caller ID is itself a Singapore
number. This is a Singapore anti-scam rule, not a fault in this app or in Telnyx,
and it has been confirmed in testing (503 No Routes Found).

**Why.** The app places calls through Telnyx, which carries them into Singapore
over international routes. Under IMDA's anti-spoofing measures, Singapore's telcos
block incoming *international* calls that present a local Singapore caller ID
(the `+65 3/6/8/9` prefixes), because that is exactly how scam calls spoof local
numbers. A verified Singapore mobile used as caller ID looks like precisely that —
an overseas call presenting a `+65` number — so it is filtered before it reaches
the person you are calling.

**Changing which Singapore number you verify does not help.** The filter targets
*any* Singapore caller ID arriving on an international call, not one specific
number. Verifying a different `+65` number lands in the same place.

**Options:**

- **Call Singapore numbers with a non-Singapore caller ID.** Set
  `TELNYX_CALLER_NUMBER` to a number you own or have verified in another country
  (for example a Telnyx US `+1` number), then redeploy. The call arrives as an
  ordinary international call and is not caught by the filter. Trade-off: the
  person sees a foreign number, not a local Singapore one.
- **A Singapore caller ID needs genuine in-country origination.** To present a
  `+65` number that Singapore networks accept, the call generally has to originate
  inside Singapore's network — a real Singapore telephony service with origination
  rights, not a caller ID verified on top of an overseas provider. Whether Telnyx
  can offer a compliant Singapore number for outbound calls depends on Singapore's
  licensing rules; ask Telnyx. A Telnyx-owned `+65` number is not guaranteed to
  pass the filter if the call still originates overseas.
- **This only affects Singapore.** Calls to other countries (for example the US,
  Canada and Japan) work with the Singapore caller ID; only Singapore filters
  local-looking international calls this way.

Background: [IMDA anti-scam measures](https://www.imda.gov.sg/how-we-can-help/anti-scam-measures),
[MDDI on curbing scam calls spoofing +65 numbers](https://www.mddi.gov.sg/newsroom/mci-response-pq-curbing-scam-calls-65-numbers/).

## What has been tested

As of 27 December 2026, on a computer using Chrome:

| Test | Result |
|------|--------|
| Sign-in, and blocking visitors who aren't signed in | Works |
| Getting a Telnyx login token | Works |
| Calling a Japanese landline and hearing it, with a verified Singapore mobile as caller ID | Works |
| Calling Singapore with that caller ID | Blocked (503) |
| The other person hearing you | Not confirmed yet |
| Live translation with the real Gemini service | Not confirmed yet |
| Keypad tones, and calls from a phone or tablet | Not confirmed yet |
