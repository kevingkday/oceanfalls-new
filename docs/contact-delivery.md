# Contact and assessment lead delivery

Website inquiries from `/#contact` (`POST /api/contact`) and site-assessment follow-up leads (`POST /api/lead`) are saved in D1 (`oceanfalls-db`) and emailed to `kevin@oceanfalls.com` through the Cloudflare Email Service `EMAIL` binding.

GoHighLevel forwarding is optional. If `GOHIGHLEVEL_WEBHOOK_URL` is set, the Worker also posts to that webhook. Delivery does not depend on GoHighLevel.

## Local checks

```bash
npm test
npx wrangler dev
```

`wrangler dev` simulates the `EMAIL` binding locally and does not send real mail. Submit a valid contact payload:

```bash
curl -sS -X POST http://localhost:8787/api/contact \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Local Test",
    "email": "ada@example.com",
    "company": "Example Co",
    "interest": "micronode-inquiry",
    "message": "Local delivery check",
    "form_elapsed_ms": 4000
  }'
```

A successful local response is HTTP 200 with `"success": true`. Missing fields, a missing `EMAIL` binding, or a failed send return a non-2xx status.

## Cloudflare configuration Kevin must complete

Do these in the Cloudflare dashboard. Do not rely on this repository to change DNS.

1. Onboard `oceanfalls.com` to Email Service > Email Sending so the Worker can send from `noreply@oceanfalls.com`.
2. If the account is on the Workers Free plan, add and verify `kevin@oceanfalls.com` as a destination address.
3. Deploy the Worker so the `EMAIL` `send_email` binding and existing `DB` D1 binding are attached.
4. Optionally set `GOHIGHLEVEL_WEBHOOK_URL` if GoHighLevel should still receive a copy.

The Worker creates the `contact_inquiries` table automatically on API requests. No separate D1 migration command is required.
