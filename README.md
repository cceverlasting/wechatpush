# Feishu AI Reader

Next.js App Router service for receiving Feishu bot message events, running a fast article preflight, and preparing jobs for async analysis.

## Implemented

- `GET /api/health`
- `POST /api/feishu/events`
- Feishu webhook challenge handling
- Feishu token validation
- Encrypted event envelope decryption
- Message normalization for `text` and `post`
- URL extraction and lightweight article preflight
- In-memory message dedupe
- In-memory job store
- Feishu reply/send helpers

## Environment Variables

Copy `.env.example` and fill in real values before calling the Feishu webhook route.

For local Cloudflare Worker testing, copy `.dev.vars.example` to `.dev.vars` and fill in your real Feishu values. Wrangler will load `.dev.vars` automatically during `npm run cf:dev`.

## Scripts

```bash
npm run dev
npm run build
npm run lint
npm run cf:dev
npm run cf:deploy
npm run preview
npm run deploy:cf
```

## Notes

- The current job store is in-memory only. It is suitable for local development and very light single-instance testing.
- Async worker execution is not implemented yet. The webhook currently performs fast preflight and enqueues an in-memory job record.
- `bootstrap-app/` is a temporary scaffold folder created during project setup and can be removed later.

## Cloudflare Workers

This branch now includes a dedicated Cloudflare Worker webhook entry at `src/worker.ts` for Feishu callback traffic.

1. Add the same Feishu environment variables to your Cloudflare Worker as secrets/vars.
2. Run `npm run cf:dev` to test `/api/health` and `/api/feishu/events` locally in Wrangler.
3. Run `npm run cf:deploy` to deploy the webhook worker to your `*.workers.dev` domain.
4. Keep the existing Next.js app for local UI or future web surfaces; it is no longer required to validate the Feishu webhook.

Recommended Cloudflare secrets/vars:

- Secret: `FEISHU_APP_ID`
- Secret: `FEISHU_APP_SECRET`
- Secret: `FEISHU_VERIFICATION_TOKEN`
- Secret: `FEISHU_ENCRYPT_KEY` only if Feishu encryption is enabled
- Var: `FEISHU_ENABLE_ENCRYPTION=false` unless Feishu Encrypt Key is enabled

The current business logic is still the same:

- `POST /api/feishu/events` handles Feishu challenge and message webhook traffic.
- The app still uses in-memory dedupe and in-memory job storage, so it is only appropriate for early testing on a single instance.
