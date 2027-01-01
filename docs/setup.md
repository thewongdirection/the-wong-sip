# Setup guide

How to go from nothing to a working phone. Allow about an hour, plus any wait for Telnyx to review a new payment card.

Costs and account rules below were checked in December 2026. Confirm them with the provider before paying.

## What you need

| Service | Used for | Cost |
|---------|----------|------|
| GitHub | Holds the code. Pushing to `main` deploys it. | Free |
| Cloudflare Pages | Hosts the page and the token function | Free plan |
| Cloudflare Zero Trust (Access) | Sign-in, so only you can open the page | Free plan, but it asks for a payment method |
| Telnyx | Connects calls to the phone network | Prepaid. See [Telnyx account level](#1-telnyx-account-level). |

## Settings at a glance

The app reads seven settings. All of them go in the Cloudflare Pages project, for **Production** only (step 7).

| Name | Required | Sensitive? | What it is | Where it comes from |
|------|----------|------------|------------|---------------------|
| `TELNYX_API_KEY` | Yes | **Yes, a real secret** | Lets the server ask Telnyx for login tokens. Anyone who has it can use your Telnyx account. | Telnyx portal → Account Settings → API Keys (step 3) |
| `TELNYX_CREDENTIAL_ID` | Yes | No, but keep it private | The identity the browser logs in to Telnyx as | Telnyx API (step 3) |
| `TELNYX_CALLER_NUMBER` | No | Personal | Caller ID, in `+E.164` form such as `+6531234567` | A Telnyx number or a verified number (step 4) |
| `CF_ACCESS_TEAM_DOMAIN` | Yes | No | Your Zero Trust domain, such as `yourteam.cloudflareaccess.com` | Zero Trust → Settings (step 6) |
| `CF_ACCESS_AUD` | Yes | No | Identifies the Access application. 64 hex characters. | The Access application's AUD tag (step 6) |
| `ALLOWED_EMAILS` | Yes | Personal | Comma-separated emails allowed to call | You choose |
| `GEMINI_API_KEY` | No | **Yes, a real secret** | Turns on live translation | Google AI Studio (step 9) |

`TELNYX_API_KEY` and `GEMINI_API_KEY` are secrets. Never put them in the code, a commit, an issue or a chat. The repo is public, so keep the other values out of it too.

## 1. Telnyx account level

Create an account at [portal.telnyx.com](https://portal.telnyx.com). New accounts start on **Trial**, which [can only call your own verified number](https://developers.telnyx.com/docs/account-setup/levels-and-capabilities/trial). To call anyone else you need **Paid**.

The portal lists the requirements under **Account Settings → Account Levels**:

- verified email
- initial account checks passed
- verified phone number on the account
- service address
- two-factor authentication
- a credit card payment

Telnyx's [minimum payment is US$10](https://support.telnyx.com/en/articles/4280500-billing-setup-billing-groups), and [cards add a 3% fee](https://support.telnyx.com/en/articles/1130650-what-payments-does-telnyx-accept). A new card can be held for review. Leave **auto-recharge off** so a problem can't keep charging the card.

## 2. Telnyx connection and spending limits

1. Under **Voice Suite → SIP Trunking**, create a **SIP Connection** of type **Credentials**, for example `the-wong-sip`. Note its **Connection ID**.
2. Under **Voice Suite → Outbound Voice**, open the outbound voice profile:
   - **Allowed Destinations:** tick only the countries you call.
   - **Daily spend limit:** turn it on and choose a low figure, such as US$5. This is the main protection against a runaway bill.
3. Check that the profile lists your connection under **Connections and applications**.

## 3. Telnyx API key and Telephony Credential

1. Create an API key under **Account Settings → API Keys**. Save it in a password manager.
2. Create one Telephony Credential on the connection. We didn't find this in the portal, so use the API. Replace `CONNECTION_ID` with yours. Both scripts prompt for the key, so it stays out of your command history, and print only the credential ID.

   PowerShell:

   ```powershell
   & {
     $s = Read-Host "Telnyx API key" -AsSecureString
     $h = @{ Authorization = "Bearer " + [Net.NetworkCredential]::new('', $s).Password }
     $b = '{"connection_id":"CONNECTION_ID","name":"the-wong-sip"}'
     (Invoke-RestMethod "https://api.telnyx.com/v2/telephony_credentials" -Method Post -Headers $h -ContentType "application/json" -Body $b).data.id
   }
   ```

   macOS or Linux (needs `jq`):

   ```bash
   printf 'Telnyx API key: '; read -rs KEY; echo
   printf 'Authorization: Bearer %s\n' "$KEY" | curl -sS -H @- -H 'Content-Type: application/json' \
     -d '{"connection_id":"CONNECTION_ID","name":"the-wong-sip"}' \
     https://api.telnyx.com/v2/telephony_credentials | jq -r .data.id
   unset KEY
   ```

3. Keep the printed ID for `TELNYX_CREDENTIAL_ID`.

Run the script once. Each run creates another credential.

## 4. Caller ID

Choose one:

- **Verify a number you already own**, under **Voice Suite → Verified Numbers**. Telnyx texts or calls you with a code and charges a small fee. This was enough to call Japan with a Singapore mobile as the caller ID.
- **Buy a Telnyx number.** This has a monthly cost, and some countries need identity documents.

**Singapore:** a +65 number that isn't from Telnyx can't be used to call Singapore numbers. Singapore blocks calls from overseas that show a +65 caller ID, and the call fails with `503 No Routes Found`. Telnyx's answer is [a local number with Local Calling](https://support.telnyx.com/en/articles/6622229-pstn-replacement-local-calling-with-telnyx).

## 5. Cloudflare Pages project

The app must be a **Pages** project, not a Worker. As a Worker, `/api/token` wouldn't exist and calls couldn't connect.

1. In GitHub, give the Cloudflare app access to this repo (**Settings → Applications → Installed GitHub Apps → Configure**).
2. In Cloudflare, go to **Workers & Pages → Create application** and choose the **Pages** option, then **Import an existing Git repository**.
3. Pick the repo and set:

   | Field | Value |
   |-------|-------|
   | Production branch | `main` |
   | Framework preset | None |
   | Build command | `npm run build` |
   | Build output directory | `dist` |

4. Select **Save and Deploy**. If you see a *deploy command* field, you're in the Workers flow.

The page is public until step 6 is done, but no one can call from it: without its settings, `/api/token` answers `500`.

## 6. Cloudflare Access sign-in

1. Open **Zero Trust** and choose the **Free** plan. Check that the total is $0 before confirming.
2. Note the **team domain** under **Zero Trust → Settings**. This is `CF_ACCESS_TEAM_DOMAIN`.
3. Go to **Access controls → Applications → Create new application → Self-hosted**. Use **Switch to custom input** to add both hostnames:
   - `<project>.pages.dev`
   - `*.<project>.pages.dev` (preview deployments)
4. Create a policy with action **Allow** and one **Include** rule: **Emails**, set to your address.
5. Create the application, reopen it, and copy the **AUD tag** from **Additional settings**. This is `CF_ACCESS_AUD`.
6. In a private window, open the site and a preview address. Both should show the Cloudflare sign-in page.

## 7. Enter the settings and redeploy

1. In the Pages project, go to **Settings**, select **Production**, and find **Variables and secrets**.
2. Add the settings from [the table above](#settings-at-a-glance). Cloudflare only offers the **Secret** type because `wrangler.toml` manages this project. The app reads secrets the same way as plain variables. Saved values can't be viewed again, only replaced.
3. Leave **Preview** empty, so preview deployments can't get calling tokens.
4. **Redeploy**: **Deployments → … → Retry deployment**. Settings only take effect in a new deployment.

## 8. Check it works

1. Open the site and sign in. The dial pad should say "Ready."
2. To check the settings without paying for a call, open the browser console on the page and run:

   ```js
   (await fetch('/api/token', { method: 'POST' })).status
   ```

   `200` means sign-in, the API key and the credential all work. For anything else, see [Troubleshooting](operations.md#troubleshooting). Don't print the response body, because it contains a login token.
3. Make a short call to a line that plays a recording, and hang up before you reach a person. Calls use your Telnyx credit.

## 9. Live translation (optional)

Calls work without this.

1. In [Google AI Studio](https://aistudio.google.com), create an API key in a project with **billing turned on**. On the free tier, Google uses what you send to improve its products, and that would include your calls.
2. Set a budget alert on the project. Translation costs about US$0.04 a minute for each side you translate, on top of the call.
3. Add the key as `GEMINI_API_KEY` in the Pages project, for **Production** only, then redeploy.
4. Turn on **Translate their voice**, call a line that plays a recording, and check that captions appear.

## Local development

See [Development](../README.md#development) in the README. For the token function, copy `.dev.vars.example` to `.dev.vars` and fill it in. That file is git-ignored; never commit it.
