import type { OidcConfig } from "@pcms/core";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import * as oidc from "openid-client";
import { AuthError } from "./errors.js";

export const OIDC_CALLBACK = "/api/v1/auth/oidc/callback";
export const OIDC_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
const TOKEN_FRESHNESS_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 5;

export interface OidcAttemptSecrets {
  state: string;
  nonce: string;
  verifier: string;
}

export interface VerifiedOidcLogin {
  issuer: string;
  clientId: string;
  subject: string;
  sid: string | null;
  issuedAt: number;
  verifiedEmail: string | null;
}

export interface VerifiedOidcLogout {
  issuer: string;
  clientId: string;
  jti: string;
  subject: string | null;
  sid: string | null;
  issuedAt: number;
}

export const oidcRejected = () => new AuthError("AUTH_OIDC_REJECTED", "OIDC request rejected", 401);

function identifier(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= 255 && value.trim() !== "" && !value.includes("\0")
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function secureUrl(value: string): URL {
  const url = URL.parse(value);
  if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("OIDC requires an HTTPS URL without credentials, query or fragment");
  }
  return url;
}

export function createOidcProvider(options: OidcConfig, secret: string) {
  const issuer = secureUrl(options.issuer);
  const origin = secureUrl(options.publicOrigin);
  if (
    origin.origin !== options.publicOrigin ||
    issuer.href.replace(/\/$/, "") !== options.issuer ||
    !identifier(options.clientId) ||
    !secret
  ) {
    throw new Error("Invalid OIDC issuer, origin or client configuration");
  }
  const callbackUrl = new URL(OIDC_CALLBACK, origin);
  const issuerPath = issuer.pathname.replace(/\/$/, "");

  function issuerEndpoint(target: string | URL | undefined): URL {
    const url = target === undefined ? null : URL.parse(target);
    if (
      !url ||
      url.origin !== issuer.origin ||
      !url.pathname.startsWith(`${issuerPath}/`) ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new Error("Invalid OIDC provider endpoint");
    }
    return url;
  }

  let discovery:
    | Promise<{ config: oidc.Configuration; keys: ReturnType<typeof createRemoteJWKSet> }>
    | undefined;
  function provider() {
    discovery ??= load().catch(() => {
      discovery = undefined;
      throw new AuthError("AUTH_OIDC_UNAVAILABLE", "OIDC provider unavailable", 503);
    });
    return discovery;
  }

  async function load() {
    const config = await oidc.discovery(
      issuer,
      options.clientId,
      { id_token_signed_response_alg: "RS256", response_types: ["code"] },
      oidc.ClientSecretBasic(secret),
      {
        execute: [oidc.enableNonRepudiationChecks],
        timeout: 5,
        [oidc.customFetch]: (url, init) => {
          const body = init.body instanceof Uint8Array ? Uint8Array.from(init.body) : init.body;
          return fetch(issuerEndpoint(url), { ...init, body: body ?? null, redirect: "error" });
        },
      },
    );
    const metadata = config.serverMetadata();
    if (metadata.issuer !== options.issuer) throw new Error("Unexpected OIDC issuer");
    issuerEndpoint(metadata.authorization_endpoint);
    issuerEndpoint(metadata.token_endpoint);
    if (metadata.end_session_endpoint) issuerEndpoint(metadata.end_session_endpoint);
    const keys = createRemoteJWKSet(issuerEndpoint(metadata.jwks_uri), {
      timeoutDuration: 5000,
      [customFetch]: (url, init) => fetch(issuerEndpoint(url), { ...init, redirect: "error" }),
    });
    return { config, keys };
  }

  return {
    async begin(): Promise<{ location: string; secrets: OidcAttemptSecrets }> {
      const { config } = await provider();
      const secrets = {
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        verifier: oidc.randomPKCECodeVerifier(),
      };
      const location = oidc.buildAuthorizationUrl(config, {
        redirect_uri: callbackUrl.href,
        scope: options.allowJit === true ? "openid email" : "openid",
        state: secrets.state,
        nonce: secrets.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(secrets.verifier),
        code_challenge_method: "S256",
      });
      return { location: location.href, secrets };
    },

    async finish(callback: URL, attempt: OidcAttemptSecrets): Promise<VerifiedOidcLogin> {
      const { config } = await provider();
      if (callback.origin !== callbackUrl.origin || callback.pathname !== callbackUrl.pathname) {
        throw oidcRejected();
      }
      try {
        const response = await oidc.authorizationCodeGrant(config, callback, {
          expectedState: attempt.state,
          expectedNonce: attempt.nonce,
          pkceCodeVerifier: attempt.verifier,
          idTokenExpected: true,
        });
        const claims = response.claims();
        const now = Math.floor(Date.now() / 1000);
        if (
          !claims ||
          claims.iss !== options.issuer ||
          !identifier(claims.sub) ||
          !Number.isSafeInteger(claims.iat) ||
          claims.iat > now + CLOCK_SKEW_SECONDS ||
          claims.iat < now - TOKEN_FRESHNESS_SECONDS ||
          (claims.azp !== undefined && claims.azp !== options.clientId) ||
          !(
            claims.aud === options.clientId ||
            (Array.isArray(claims.aud) &&
              claims.aud.length === 1 &&
              claims.aud[0] === options.clientId)
          ) ||
          (claims.sid !== undefined && !identifier(claims.sid))
        )
          throw oidcRejected();
        const assignment = claims.pid_assignment;
        if (
          !Array.isArray(assignment) ||
          assignment.length !== 1 ||
          assignment[0] !== "progressive-id-access"
        ) {
          throw oidcRejected();
        }
        return {
          issuer: claims.iss,
          clientId: options.clientId,
          subject: claims.sub,
          sid: typeof claims.sid === "string" ? claims.sid : null,
          issuedAt: claims.iat,
          verifiedEmail:
            claims.email_verified === true &&
            typeof claims.email === "string" &&
            claims.email.length <= 320
              ? claims.email
              : null,
        };
      } catch {
        throw oidcRejected();
      }
    },

    async verifyLogout(token: string): Promise<VerifiedOidcLogout> {
      const { keys } = await provider();
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer: options.issuer,
          audience: options.clientId,
          algorithms: ["RS256"],
          requiredClaims: ["iat", "jti", "events"],
          maxTokenAge: TOKEN_FRESHNESS_SECONDS,
          clockTolerance: CLOCK_SKEW_SECONDS,
        });
        if (
          !(
            payload.aud === options.clientId ||
            (Array.isArray(payload.aud) &&
              payload.aud.length === 1 &&
              payload.aud[0] === options.clientId)
          ) ||
          (payload.azp !== undefined && payload.azp !== options.clientId) ||
          !record(record(payload.events)?.[OIDC_LOGOUT_EVENT]) ||
          "nonce" in payload ||
          !identifier(payload.jti) ||
          typeof payload.iat !== "number" ||
          !Number.isSafeInteger(payload.iat) ||
          (payload.sub !== undefined && !identifier(payload.sub)) ||
          (payload.sid !== undefined && !identifier(payload.sid)) ||
          (payload.sub === undefined && payload.sid === undefined)
        )
          throw oidcRejected();
        return {
          issuer: options.issuer,
          clientId: options.clientId,
          subject: payload.sub ?? null,
          sid: typeof payload.sid === "string" ? payload.sid : null,
          issuedAt: payload.iat,
          jti: payload.jti,
        };
      } catch {
        throw oidcRejected();
      }
    },

    async endSession(): Promise<string | null> {
      const { config } = await provider();
      if (!config.serverMetadata().end_session_endpoint) return null;
      return oidc.buildEndSessionUrl(config, {
        client_id: options.clientId,
        post_logout_redirect_uri: new URL("/admin/?oidc=signed-out", origin).href,
      }).href;
    },
  };
}

export type OidcProvider = ReturnType<typeof createOidcProvider>;
