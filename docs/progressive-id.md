# Sign in with Progressive ID

Progressive ID authenticates people and controls admission to the CMS OIDC client. Progressive CMS keeps each user's UUID, roles and permissions locally. Existing users link their account to the verified issuer and subject. Service accounts and API tokens keep their existing authentication.

## Choose a sign-in mode

| Configuration | What editors see |
|---|---|
| No `auth.oidc` | The local sign-in form. |
| `hybrid` | The local sign-in form and a Progressive ID button. |
| `preferred` | Admin normally redirects to Progressive ID. Open `/admin/?direct=1` to sign in locally. |
| `oidc-only` | Progressive ID sign-in. The CMS rejects local password login, including from `/admin/?direct=1`. |

Start with `hybrid` and `allowJit: false`. Before switching to `preferred` or `oidc-only`, confirm that an existing owner can sign in and that the host operator can restore the previous configuration if the identity provider is unavailable.

The local [authenticator policy](configuration-reference.md#authenticator-policy) also applies to Progressive ID sign-in. When enrollment is required, a successful OIDC callback opens the same [authenticator setup flow](admin.md#set-up-your-authenticator) as local sign-in.

## Configure the OIDC client

Create a confidential CMS client in a trusted Keycloak realm. Enable Authorization Code with PKCE S256 and `client_secret_basic`. Use RS256 ID tokens. Disable direct grants and implicit flow for this client.

Register these exact URLs on the same public HTTPS origin. Replace `cms.example.test` with the configured CMS host.

| Purpose | URL |
|---|---|
| Sign-in callback | `https://cms.example.test/api/v1/auth/oidc/callback` |
| Backchannel logout | `https://cms.example.test/api/v1/auth/oidc/backchannel-logout` |
| Browser return after sign-out | `https://cms.example.test/admin/?oidc=signed-out` |

Create the `progressive-id-access` role on this client. Set `fullScopeAllowed` to `false` and grant the client scope access to that role. Configure the `oidc-usermodel-client-role-mapper` for the CMS client's roles. The signed ID token must carry `pid_assignment: ["progressive-id-access"]`. Keep the claim out of access tokens.

Merge this fragment into the existing configuration. Set the trusted proxy address for the actual deployment. Keep the callback's query string out of proxy logs and application traces.

```json
{
  "http": {
    "cookieSecure": true,
    "trustedProxies": ["127.0.0.1"]
  },
  "auth": {
    "oidc": {
      "issuer": "https://id.example.test/realms/progressive-id",
      "publicOrigin": "https://cms.example.test",
      "clientId": "progressive-cms",
      "clientSecretRef": "oidc.pcms",
      "mode": "hybrid",
      "allowJit": false
    }
  },
  "secrets": {
    "oidc.pcms": { "file": "/etc/progressive-cms/secrets/oidc-pcms" }
  }
}
```

Use the canonical HTTPS issuer, including the realm path. Set `publicOrigin` to the exact CMS origin without a path. The absolute OIDC session lifetime defaults to 900 seconds. `sessionLifetimeSeconds` accepts values from 60 to 86,400. Session rotation preserves the original deadline.

## Link an existing account

In `hybrid` or `preferred`, open `/admin/?direct=1#/oidc-link` and sign in with the existing local account. Start linking within five minutes of local authentication and confirm the sign-in in Progressive ID. The link preserves the local UUID, roles and current local session.

The host operator can inspect a link with `cms user identity show <id>`. To send an account owner a one-time link, use `cms user identity link <id> --reason <reason>`. The URL contains a short-lived credential. Share it privately with that user. The user completes both local authentication and Progressive ID sign-in.

With `allowJit: true`, an assigned user with a verified, unused email can create an account on first sign-in. The account starts with no CMS roles. If the email already belongs to a local account, link that account explicitly.

## Receive assignments and remove access

To enable Application Assignment delivery, add `assignmentApplicationId` and `assignmentConnectorSecretRef` under `auth.oidc`. Use the application's UUID from Progressive ID and a separate high-entropy connector secret. Configure the secret in the CMS secret store and the sender's approved secret channel.

Progressive ID sends `PUT /api/v1/integrations/progressive-id/assignments/{assignmentId}` with the connector bearer and `Idempotency-Key: {assignmentId}:{assignmentVersion}`. Use the `sub` issued to the CMS client. The `KEYCLOAK_CLAIM` and `APPLICATION_API` profile projects the Keycloak role and sends the assignment to the CMS. Set `existingAccountLink=true`, `deprovision=true` and `machineIdentity=false` for this Human profile.

| CMS receipt | Meaning |
|---|---|
| `PENDING` | The local link or account creation is still pending. |
| `LINKED` or `PROVISIONED` | The receipt includes the user's local UUID in `targetAccountRef`. |
| `NOT_REQUIRED` | The CMS recorded a suspension or revocation and revoked the matching OIDC sessions. |

An exact replay of the current assignment version returns the stored receipt. To observe a link completed after a `PENDING` receipt, use **Retry** in Progressive ID to send a new version. A stale version or a conflicting payload returns HTTP 409.

With the connector enabled, the CMS checks both an active assignment for its application UUID and the signed Keycloak claim. Suspension and revocation reject new OIDC sign-ins and revoke the matching CMS sessions while preserving local sessions and permissions. Removing only the Keycloak role leaves already issued CMS sessions active until expiry unless the CMS receives a connector revocation or a valid backchannel logout.

[Admin guide](admin.md) · [Security](security.md) · [Operations](operations.md)
