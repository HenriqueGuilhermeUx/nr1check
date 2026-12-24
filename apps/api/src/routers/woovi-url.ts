/**
 * Normalizacao defensiva das URLs da Woovi (ex-OpenPix).
 *
 * Contexto: a Woovi avisou que os dominios antigos
 * (api.openpix.com.br / api.openpix.com, caminho /api/openpix/v1)
 * serao descontinuados. O valor canonico de WOOVI_API_URL no painel
 * e `https://api.woovi.com` (sem `/v1`): este modulo acrescenta
 * `/api/v1` internamente. Valores legados ou com sufixo ja presente
 * sao aceitos e normalizados na leitura, para a troca de dominio
 * nao depender de o painel estar perfeito no dia do desligamento.
 */

const WOOVI_API_ORIGIN = "https://api.woovi.com";
const WOOVI_API_BASE_URL = `${WOOVI_API_ORIGIN}/api/v1`;
const WOOVI_PAY_ORIGIN = "https://woovi.com";

/** Hosts de API legados que devem virar api.woovi.com. */
const LEGACY_API_HOSTS = new Set([
  "api.openpix.com.br",
  "api.openpix.com",
  "api.woovi.com.br",
]);

/** Hosts de link de pagamento legados que devem virar woovi.com. */
const LEGACY_PAY_HOSTS = new Set([
  "openpix.com.br",
  "openpix.com",
  "www.openpix.com.br",
  "www.openpix.com",
  "woovi.com.br",
  "www.woovi.com.br",
]);

/** Sufixos de caminho conhecidos, removidos antes de acrescentar /api/v1. */
const KNOWN_API_PATH_SUFFIXES = [
  "/api/openpix/v1",
  "/api/v1",
  "/openpix/v1",
  "/api/openpix",
  "/v1",
  "/api",
];

/**
 * Normaliza WOOVI_API_URL para a base usada nas chamadas
 * (`<origem>/api/v1`, ex.: POST `${base}/charge`).
 *
 * Aceita, entre outros:
 * - vazio/ausente                    -> https://api.woovi.com/api/v1
 * - https://api.woovi.com            -> https://api.woovi.com/api/v1
 * - https://api.woovi.com/api/v1/    -> https://api.woovi.com/api/v1
 * - https://api.openpix.com.br       -> https://api.woovi.com/api/v1
 * - https://api.openpix.com/api/openpix/v1 -> https://api.woovi.com/api/v1
 *
 * Hosts desconhecidos (ex.: sandbox api.woovi-sandbox.com ou um proxy
 * proprio) sao preservados; so o sufixo de caminho conhecido e
 * normalizado. URL invalida lanca erro em vez de cair silenciosamente
 * na producao.
 */
export function normalizeWooviApiBaseUrl(raw?: string | null): string {
  const value = raw?.trim();
  if (!value) return WOOVI_API_BASE_URL;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`WOOVI_API_URL invalida: ${value}`);
  }

  if (LEGACY_API_HOSTS.has(url.hostname.toLowerCase())) {
    url.hostname = "api.woovi.com";
    url.protocol = "https:";
  } else if (url.hostname.toLowerCase() === "api.woovi.com") {
    url.protocol = "https:";
  }

  let path = url.pathname.replace(/\/+$/, "");
  for (const suffix of KNOWN_API_PATH_SUFFIXES) {
    if (path.toLowerCase().endsWith(suffix)) {
      path = path.slice(0, -suffix.length).replace(/\/+$/, "");
      break;
    }
  }

  url.pathname = `${path}/api/v1`;
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

/**
 * Reescreve um link de pagamento legado (openpix.com.br/pay/<id>)
 * para o dominio atual (woovi.com/pay/<id>), preservando caminho e
 * query. Links de outros dominios voltam como vieram.
 */
export function normalizeWooviPaymentLink(raw?: string | null): string | null {
  const value = raw?.trim();
  if (!value) return null;

  try {
    const url = new URL(value);
    if (LEGACY_PAY_HOSTS.has(url.hostname.toLowerCase())) {
      url.hostname = "woovi.com";
      url.protocol = "https:";
      return url.toString();
    }
  } catch {
    // Valor nao-URL: devolve como veio, sem inventar link.
  }
  return value;
}

export type WooviChargePaymentLink = {
  paymentLinkUrl?: string | null;
  paymentLink?: string | null;
  paymentLinkID?: string | null;
};

/**
 * Link de pagamento da cobranca: prefere o que a API retornou
 * (normalizado se vier no dominio legado) e, sem ele, monta
 * https://woovi.com/pay/<paymentLinkID>.
 */
export function buildWooviPaymentLink(
  charge: WooviChargePaymentLink,
): string | null {
  const fromApi =
    normalizeWooviPaymentLink(charge.paymentLinkUrl) ??
    normalizeWooviPaymentLink(charge.paymentLink);
  if (fromApi) return fromApi;
  if (charge.paymentLinkID) {
    return `${WOOVI_PAY_ORIGIN}/pay/${encodeURIComponent(charge.paymentLinkID)}`;
  }
  return null;
}
