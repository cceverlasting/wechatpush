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

## Scripts

```bash
npm run dev
npm run build
npm run lint
```

## Notes

- The current job store is in-memory only. It is suitable for local development and very light single-instance testing.
- Async worker execution is not implemented yet. The webhook currently performs fast preflight and enqueues an in-memory job record.
- `bootstrap-app/` is a temporary scaffold folder created during project setup and can be removed later.
