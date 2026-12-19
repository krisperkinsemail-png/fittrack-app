# Private conversation notifications

Notifications are opt-in per browser installation. The lock-screen notification says “AI Fit: New update”; it does not include message text or the sender. Muting applies to the current device and leaves its subscription in place. Disabling removes the subscription. Push delivery is best effort; message storage does not depend on it.

On iOS/iPadOS, add AI Fit to the Home Screen, open it from there, unlock the conversation, and enable notifications. Permission and subscription each require a tap. On other supported browsers, use the same controls inside the conversation.

## Production configuration

Before deploying, create a persistent Web Push VAPID key pair (for example with `npx --yes web-push generate-vapid-keys --json`) and a separate random webhook secret. Treat the private VAPID key and webhook secret as sensitive; do not commit or paste them into chat. Keep the VAPID key pair stable: changing it invalidates existing subscriptions.

- Vercel production environment: `VITE_WEB_PUSH_PUBLIC_KEY` is the VAPID public key. It is embedded in client code and is public by design.
- Supabase Edge Function secrets: `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_VAPID_SUBJECT` (a valid `mailto:` contact or HTTPS URL), and `PUSH_WEBHOOK_SECRET`. Supabase supplies the project URL and service-role key to the function.
- Supabase Vault: `message_push_function_url` is the HTTPS URL of the deployed `message-push` function; `message_push_webhook_secret` must equal `PUSH_WEBHOOK_SECRET`.

Apply `20261219000300_message_push.sql`, deploy `message-push` with JWT verification disabled (the function checks its own webhook secret), then deploy the Vercel app after setting its public key. Configure Vault and the function secrets before relying on notifications. The trigger fails open so a missing secret or push delivery problem never prevents saving a message. Do not use a service-role key as the webhook secret: a database role that can inspect the pg_net queue can see the queued header until delivery.

The dispatcher only accepts known Apple, Google, Mozilla, and Windows push-service hosts; new push providers may require an explicit allowlist update. Supabase's pg_net queue is asynchronous and not a guaranteed delivery mechanism. Test with two actual subscribed devices after deployment, including mute, unmute, and a message edit (edits must not notify).
