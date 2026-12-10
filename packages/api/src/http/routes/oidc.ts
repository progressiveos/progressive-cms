import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  applyOidcAssignment,
  applyOidcLogout,
  AuthError,
  claimOidcAttempt,
  completeOidcLogin,
  type OidcAssignmentChange,
  oidcAssignmentModes,
  OIDC_CALLBACK,
  type OidcProvider,
  oidcRejected,
  parseSessionCookie,
  saveOidcAttempt,
  serializeClearedSessionCookie,
  serializeSessionCookie,
} from "@pcms/auth";
import { ASSIGNMENT_UUID_PATTERN, type OidcConfig } from "@pcms/core";
import type { FastifyRequest } from "fastify";
import type { ApplicationServices, OperationContext } from "../../context.js";
import { sessionCookieConfig } from "../auth.js";
import type { ApiRoute } from "../registry.js";

export interface OidcHttpOptions {
  config: OidcConfig;
  provider: OidcProvider;
  connectorSecret?: string;
}

const browserCookie = { name: "__Host-pcms_oidc", secure: true, sameSite: "Lax" } as const;
const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const subjectProperty = { type: "string", minLength: 1, maxLength: 255, pattern: "^[^\\u0000]+$" };
const uuidProperty = { type: "string", pattern: ASSIGNMENT_UUID_PATTERN };
const assignmentUuid = new RegExp(ASSIGNMENT_UUID_PATTERN);
const connectorBearer = /^[A-Za-z0-9._~+/-]{22,512}$/;
const versionProperty = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const FRESH_LOCAL_MS = 5 * 60 * 1000;

function localProof(ctx: OperationContext) {
  const { actor } = ctx;
  if (
    actor.type !== "USER" ||
    actor.sessionId === null ||
    !actor.strength.factors.includes("password") ||
    Date.now() - actor.strength.authenticatedAt.getTime() > FRESH_LOCAL_MS
  )
    throw oidcRejected();
  return { userId: actor.id, sessionId: actor.sessionId };
}

function requestOrigin(request: FastifyRequest, origin: string) {
  if (`${request.protocol}://${request.host}` !== origin) throw oidcRejected();
}

const digest = (value: string) => createHash("sha256").update(value).digest();

export function oidcAnonymousOperation(operationId: string | undefined): boolean {
  return (
    operationId === "auth_oidc_options" ||
    operationId === "auth_oidc_start" ||
    operationId === "auth_oidc_callback" ||
    operationId === "auth_oidc_backchannel" ||
    operationId === "auth_oidc_assignment_apply"
  );
}

export function makeOidcRoutes(cookieSecure: boolean, options?: OidcHttpOptions): ApiRoute[] {
  const routes: ApiRoute[] = [
    {
      spec: {
        method: "GET",
        url: "/auth/oidc/options",
        operationId: "auth_oidc_options",
        summary: "Public browser login mode",
        tag: "auth",
        auth: "public",
      },
      async handle() {
        return { status: 200, headers: noStore, body: { mode: options?.config.mode ?? "local" } };
      },
    },
  ];
  if (!options) return routes;
  if (!cookieSecure) throw new Error("OIDC requires secure session cookies");
  const { config, provider } = options;
  const applicationId = config.assignmentApplicationId;
  if (
    (applicationId === undefined) !== (options.connectorSecret === undefined) ||
    (applicationId !== undefined && !assignmentUuid.test(applicationId)) ||
    (options.connectorSecret !== undefined &&
      (!connectorBearer.test(options.connectorSecret) || options.connectorSecret.startsWith("pcms_")))
  ) {
    throw new Error("OIDC assignment connector requires an application UUID and dedicated high-entropy bearer");
  }
  const sessionCookie = sessionCookieConfig(cookieSecure);
  const returnUrl = new URL("/admin/", config.publicOrigin);
  const failureUrl = new URL("/admin/?oidc=failed", config.publicOrigin);
  const linkedUrl = new URL("/admin/?oidc=linked", config.publicOrigin);
  const connectorDigest =
    options.connectorSecret === undefined ? null : digest(options.connectorSecret);

  async function begin(
    app: ApplicationServices,
    request: FastifyRequest,
    link?: { userId: string; sessionId: string; operatorCode?: string },
  ) {
    requestOrigin(request, config.publicOrigin);
    const { location, secrets } = await provider.begin();
    const browser = randomBytes(32).toString("base64url");
    await saveOidcAttempt(app.pool, { ...secrets, browser, ...link });
    return { location, cookie: serializeSessionCookie(browserCookie, browser, 300) };
  }

  function requireConnector(request: FastifyRequest) {
    requestOrigin(request, config.publicOrigin);
    const authorization = request.headers.authorization;
    const match =
      typeof authorization === "string" ? /^Bearer ([^\s]+)$/i.exec(authorization) : null;
    if (!connectorDigest || !match?.[1] || !timingSafeEqual(connectorDigest, digest(match[1]))) {
      throw oidcRejected();
    }
  }

  routes.push(
    {
      spec: {
        method: "GET",
        url: "/auth/oidc/start",
        operationId: "auth_oidc_start",
        availability: "oidc",
        summary: "Start OIDC browser login",
        tag: "auth",
        auth: "public",
        successStatus: 303,
      },
      async handle(app, _ctx, request) {
        try {
          const { location, cookie } = await begin(app, request);
          return {
            status: 303,
            headers: { ...noStore, location, "set-cookie": cookie },
            body: null,
          };
        } catch {
          return { status: 303, headers: { ...noStore, location: failureUrl.href }, body: null };
        }
      },
    },
    {
      spec: {
        method: "POST",
        url: "/auth/oidc/link",
        operationId: "auth_oidc_link",
        availability: "oidc",
        sessionOnly: true,
        summary: "Start explicit linking from a freshly authenticated local account",
        tag: "auth",
        auth: "authenticated",
        bodySchema: {
          type: "object",
          additionalProperties: false,
          properties: { operator_code: { type: "string", pattern: "^[a-zA-Z0-9_-]{43}$" } },
        },
      },
      async handle(app, ctx, request) {
        const { operator_code } = request.body as { operator_code?: string };
        const { location, cookie } = await begin(app, request, {
          ...localProof(ctx),
          ...(operator_code === undefined ? {} : { operatorCode: operator_code }),
        });
        return { status: 200, headers: { ...noStore, "set-cookie": cookie }, body: { location } };
      },
    },
    {
      spec: {
        method: "GET",
        url: OIDC_CALLBACK.slice("/api/v1".length),
        operationId: "auth_oidc_callback",
        availability: "oidc",
        summary: "Resolve an OIDC authorization response",
        tag: "auth",
        auth: "public",
        successStatus: 303,
      },
      async handle(app, _ctx, request) {
        const headers = { ...noStore, "set-cookie": serializeClearedSessionCookie(browserCookie) };
        try {
          requestOrigin(request, config.publicOrigin);
          const callback = new URL(request.url, config.publicOrigin);
          const states = callback.searchParams.getAll("state");
          const browser = parseSessionCookie(request.headers.cookie, browserCookie);
          if (!browser || states.length !== 1 || !states[0] || states[0].length > 512) {
            throw oidcRejected();
          }
          const attempt = await claimOidcAttempt(app.pool, states[0], browser);
          if (attempt.userId !== null) {
            const raw = parseSessionCookie(request.headers.cookie, sessionCookie);
            const resolved = raw ? await app.sessions.resolveSession(raw) : null;
            if (!resolved) throw oidcRejected();
            const proof = localProof({
              ..._ctx,
              actor: await app.actorResolver.sessionActor(resolved),
            });
            if (proof.userId !== attempt.userId || proof.sessionId !== attempt.sessionId)
              throw oidcRejected();
          }
          const identity = await provider.finish(callback, attempt);
          const session = await completeOidcLogin(
            app.pool,
            identity,
            {
              allowJit: config.allowJit === true,
              ...(applicationId === undefined ? {} : { assignmentApplicationId: applicationId }),
              attemptState: attempt.state,
              isMfaRequired: app.isMfaRequired,
            },
            async (db, user) => {
              if (attempt.userId !== null) return null;
              return app.sessions.createSession(
                user.id,
                {
                  oidc: {
                    issuer: identity.issuer,
                    clientId: identity.clientId,
                    subject: identity.subject,
                    sid: identity.sid,
                  },
                  authenticatedAt: new Date(identity.issuedAt * 1000),
                  mfaPending: await app.isMfaRequired(user, db),
                  expiresAt: new Date(Date.now() + (config.sessionLifetimeSeconds ?? 900) * 1000),
                  metadata: { clientClass: "browser" },
                },
                db,
              );
            },
          );
          if (session === null) {
            return { status: 303, headers: { ...headers, location: linkedUrl.href }, body: null };
          }
          const maxAge = Math.ceil((session.expiresAt.getTime() - Date.now()) / 1000);
          return {
            status: 303,
            headers: {
              ...noStore,
              location: returnUrl.href,
              "set-cookie": serializeSessionCookie(sessionCookie, session.rawToken, maxAge),
            },
            body: null,
          };
        } catch {
          return { status: 303, headers: { ...headers, location: failureUrl.href }, body: null };
        }
      },
    },
    {
      spec: {
        method: "POST",
        url: "/auth/oidc/backchannel-logout",
        operationId: "auth_oidc_backchannel",
        availability: "oidc",
        summary: "Receive a signed OIDC logout event",
        tag: "auth",
        auth: "public",
        rawBody: true,
        bodyLimit: 16384,
      },
      async handle(app, _ctx, request) {
        requestOrigin(request, config.publicOrigin);
        if (
          !Buffer.isBuffer(request.body) ||
          request.headers["content-type"]?.split(";")[0]?.trim() !==
            "application/x-www-form-urlencoded"
        )
          throw oidcRejected();
        const tokens = new URLSearchParams(request.body.toString("utf8")).getAll("logout_token");
        if (tokens.length !== 1 || !tokens[0]) throw oidcRejected();
        await applyOidcLogout(app.pool, await provider.verifyLogout(tokens[0]));
        return { status: 200, headers: noStore, body: { ok: true } };
      },
    },
  );

  if (!connectorDigest || applicationId === undefined) return routes;
  routes.push(
    {
      spec: {
        method: "PUT",
        url: "/integrations/progressive-id/assignments/:assignmentId",
        operationId: "auth_oidc_assignment_apply",
        availability: "assignment-connector",
        summary: "Apply a Progressive ID Human assignment (wire v1)",
        tag: "integrations",
        auth: "public",
        assignmentConnector: true,
        bodyLimit: 4096,
        paramsSchema: {
          type: "object",
          required: ["assignmentId"],
          properties: { assignmentId: uuidProperty },
        },
        bodySchema: {
          type: "object",
          required: ["applicationId", "principalId", "kind", "issuer", "subject", "state", "mode", "assignmentVersion"],
          additionalProperties: false,
          properties: {
            applicationId: uuidProperty,
            principalId: uuidProperty,
            kind: { const: "HUMAN" },
            issuer: { type: "string", minLength: 1, maxLength: 1024 },
            subject: subjectProperty,
            state: { enum: ["ASSIGNED", "SUSPENDED", "REVOKED"] },
            mode: { enum: [...oidcAssignmentModes] },
            assignmentVersion: versionProperty,
          },
        },
        responseSchema: {
          type: "object",
          required: ["assignmentId", "assignmentVersion", "status"],
          additionalProperties: false,
          properties: {
            assignmentId: uuidProperty,
            assignmentVersion: versionProperty,
            status: { enum: ["LINKED", "PROVISIONED", "PENDING", "NOT_REQUIRED"] },
            targetAccountRef: { type: "string", minLength: 1, maxLength: 256, pattern: "^[A-Za-z0-9._~:@-]+$" },
          },
          oneOf: [
            { properties: { status: { enum: ["LINKED", "PROVISIONED"] } }, required: ["targetAccountRef"] },
            { properties: { status: { enum: ["PENDING", "NOT_REQUIRED"] } }, not: { required: ["targetAccountRef"] } },
          ],
        },
      },
      async handle(app, ctx, request) {
        requireConnector(request);
        const { assignmentId } = request.params as { assignmentId: string };
        const { state, kind, ...input } = request.body as Pick<OidcAssignmentChange,
          "applicationId" | "principalId" | "issuer" | "subject" | "mode" | "assignmentVersion"
        > & { state: OidcAssignmentChange["status"]; kind: "HUMAN" };
        if (kind !== "HUMAN" || input.applicationId !== applicationId || input.issuer !== config.issuer)
          throw oidcRejected();
        if (request.headers["idempotency-key"] !== `${assignmentId}:${input.assignmentVersion}`) {
          throw new AuthError("AUTH_VALIDATION", "invalid assignment Idempotency-Key", 400);
        }
        return {
          status: 200,
          headers: noStore,
          body: await applyOidcAssignment(app.pool, {
            ...input,
            assignmentId,
            clientId: config.clientId,
            status: state,
            requestId: ctx.requestId,
          }),
        };
      },
    },
  );
  return routes;
}

/** Build the offline inventory without contacting an issuer or using credentials. */
export function documentedOidcRoutes(): ApiRoute[] {
  const unavailable = async (): Promise<never> => {
    throw new Error("the OpenAPI inventory has no OIDC provider");
  };
  return makeOidcRoutes(true, {
    config: {
      issuer: "https://id.example.test/realms/progressive-id",
      publicOrigin: "https://cms.example.test",
      clientId: "pcms-documentation",
      clientSecretRef: "oidc.pcms",
      mode: "hybrid",
      assignmentApplicationId: "d4174767-a495-4861-a07d-fd2a1a94ef82",
    },
    provider: {
      begin: unavailable,
      finish: unavailable,
      verifyLogout: unavailable,
      endSession: unavailable,
    },
    connectorSecret: "documentation-only-placeholder",
  });
}
