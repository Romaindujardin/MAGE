// Client HTTP privé des sidecars bancaires conteneurisés.
// Quand <BANQUE>_SIDECAR_URL est défini, le service correspondant délègue les
// opérations au conteneur sidecar via son API HTTP et sa clé dédiée. Sans URL,
// le mode CLI local reste utilisé sans changement.

import { redactSecrets } from "./sidecarProcess.js";

const SIDECARS = {
  bnp: {
    prefix: "BNP",
    label: "BNP",
    errorCode: "BNP_SIDECAR_ERROR",
  },
  fortuneo: {
    prefix: "FORTUNEO",
    label: "Fortuneo",
    errorCode: "FORTUNEO_SIDECAR_ERROR",
  },
  bourso: {
    prefix: "BOURSO",
    label: "BoursoBank",
    errorCode: "BOURSO_SIDECAR_ERROR",
  },
};

const REQUEST_TIMEOUT_MS = 15_000;

const sidecarHttpError = (
  message,
  { status = 502, code = "SIDECAR_HTTP_ERROR", details = null } = {},
) => {
  const error = new Error(message);
  error.name = "SidecarHttpError";
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  return error;
};

const metaFor = (bank) => {
  const meta = SIDECARS[bank];
  if (!meta) {
    throw sidecarHttpError(`Sidecar bancaire inconnu (${bank}).`, {
      status: 500,
      code: "SIDECAR_UNKNOWN",
    });
  }
  return meta;
};

export const isSidecarHttpConfigured = (bank) => {
  const meta = SIDECARS[bank];
  if (!meta) return false;
  return Boolean(String(process.env[`${meta.prefix}_SIDECAR_URL`] || "").trim());
};

/**
 * Retourne la configuration HTTP du sidecar ou null si le mode CLI local est
 * actif. Une URL définie sans clé API est une erreur de configuration : on
 * échoue explicitement plutôt que d'envoyer une requête non authentifiée.
 */
export const getSidecarHttpConfig = (bank) => {
  const meta = metaFor(bank);
  const rawUrl = String(process.env[`${meta.prefix}_SIDECAR_URL`] || "").trim();
  if (!rawUrl) return null;
  const apiKey = String(
    process.env[`${meta.prefix}_SIDECAR_API_KEY`] || "",
  ).trim();
  if (!apiKey) {
    throw sidecarHttpError(
      `Clé API du sidecar ${meta.label} manquante (${meta.prefix}_SIDECAR_API_KEY).`,
      { status: 502, code: `${meta.prefix}_SIDECAR_CONFIG` },
    );
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw sidecarHttpError(
      `URL du sidecar ${meta.label} invalide (${meta.prefix}_SIDECAR_URL).`,
      { status: 502, code: `${meta.prefix}_SIDECAR_CONFIG` },
    );
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw sidecarHttpError(
      `URL du sidecar ${meta.label} invalide (${meta.prefix}_SIDECAR_URL).`,
      { status: 502, code: `${meta.prefix}_SIDECAR_CONFIG` },
    );
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  return {
    bank,
    prefix: meta.prefix,
    label: meta.label,
    url: `${parsed.origin}${basePath}`,
    apiKey,
  };
};

export const sidecarRequest = async (
  bank,
  method,
  path,
  {
    body = undefined,
    timeoutMs = REQUEST_TIMEOUT_MS,
    signal = null,
    redact = [],
  } = {},
) => {
  const config = getSidecarHttpConfig(bank);
  if (!config) {
    throw sidecarHttpError(
      `Sidecar ${metaFor(bank).label} non configuré.`,
      { status: 502, code: `${metaFor(bank).prefix}_SIDECAR_UNAVAILABLE` },
    );
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${config.apiKey}`,
  };
  let requestBody;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    requestBody = JSON.stringify(body);
  }

  try {
    let response;
    try {
      response = await fetch(`${config.url}${path}`, {
        method,
        headers,
        body: requestBody,
        signal: controller.signal,
        redirect: "error",
      });
    } catch (error) {
      if (signal?.aborted) {
        throw sidecarHttpError("Opération annulée.", {
          status: 409,
          code: "CANCELLED",
        });
      }
      if (
        timedOut ||
        error?.name === "TimeoutError" ||
        error?.name === "AbortError"
      ) {
        throw sidecarHttpError(
          `Le sidecar ${config.label} n'a pas répondu à temps.`,
          { status: 504, code: `${config.prefix}_SIDECAR_TIMEOUT` },
        );
      }
      throw sidecarHttpError(`Sidecar ${config.label} injoignable.`, {
        status: 502,
        code: `${config.prefix}_SIDECAR_UNAVAILABLE`,
      });
    }

    let raw = "";
    try {
      raw = await response.text();
    } catch {
      raw = "";
    }
    let parsed = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const apiError =
        parsed && typeof parsed === "object" && parsed.error
          ? parsed.error
          : null;
      if (response.status === 401 || response.status === 403) {
        throw sidecarHttpError(
          `Le sidecar ${config.label} a refusé la clé API.`,
          {
            status: 502,
            code: `${config.prefix}_SIDECAR_UNAUTHORIZED`,
          },
        );
      }
      const message = redactSecrets(
        String(
          apiError?.message ||
            `Sidecar ${config.label} a répondu HTTP ${response.status}.`,
        ),
        redact,
      );
      const status =
        response.status >= 400 && response.status < 500
          ? response.status
          : 502;
      throw sidecarHttpError(message, {
        status,
        code: apiError?.code || `${config.prefix}_SIDECAR_HTTP_ERROR`,
        details: apiError?.details || null,
      });
    }
    if (parsed === null) {
      throw sidecarHttpError(
        `Réponse invalide du sidecar ${config.label}.`,
        { status: 502, code: `${config.prefix}_SIDECAR_BAD_RESPONSE` },
      );
    }
    return parsed;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
};

export const createSidecarHttpJob = (bank, payload, options = {}) =>
  sidecarRequest(bank, "POST", "/v1/jobs", { ...options, body: payload });

export const getSidecarHttpJob = (bank, jobId, options = {}) =>
  sidecarRequest(
    bank,
    "GET",
    `/v1/jobs/${encodeURIComponent(String(jobId || ""))}`,
    options,
  );

export const postSidecarHttpJobInput = (bank, jobId, payload, options = {}) =>
  sidecarRequest(
    bank,
    "POST",
    `/v1/jobs/${encodeURIComponent(String(jobId || ""))}/input`,
    { ...options, body: payload },
  );

export const deleteSidecarHttpJob = (bank, jobId, options = {}) =>
  sidecarRequest(
    bank,
    "DELETE",
    `/v1/jobs/${encodeURIComponent(String(jobId || ""))}`,
    options,
  );

export const delay = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

export const delayWithSignal = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new Error("aborted"));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
