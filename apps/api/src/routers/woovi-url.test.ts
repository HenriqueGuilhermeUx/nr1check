import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  buildWooviPaymentLink,
  normalizeWooviApiBaseUrl,
  normalizeWooviPaymentLink,
} from "./woovi-url.js";

const BASE = "https://api.woovi.com/api/v1";

test("WOOVI_API_URL ausente/vazia usa o padrao atual", () => {
  assert.equal(normalizeWooviApiBaseUrl(undefined), BASE);
  assert.equal(normalizeWooviApiBaseUrl(null), BASE);
  assert.equal(normalizeWooviApiBaseUrl(""), BASE);
  assert.equal(normalizeWooviApiBaseUrl("   "), BASE);
});

test("valor canonico do painel (sem /v1) ganha /api/v1", () => {
  assert.equal(normalizeWooviApiBaseUrl("https://api.woovi.com"), BASE);
  assert.equal(normalizeWooviApiBaseUrl("https://api.woovi.com/"), BASE);
});

test("sufixos ja presentes nao duplicam", () => {
  assert.equal(normalizeWooviApiBaseUrl("https://api.woovi.com/api/v1"), BASE);
  assert.equal(normalizeWooviApiBaseUrl("https://api.woovi.com/api/v1/"), BASE);
  assert.equal(normalizeWooviApiBaseUrl("https://api.woovi.com/v1"), BASE);
  assert.equal(normalizeWooviApiBaseUrl("https://api.woovi.com/api"), BASE);
});

test("dominio e caminho legados OpenPix viram Woovi", () => {
  assert.equal(normalizeWooviApiBaseUrl("https://api.openpix.com.br"), BASE);
  assert.equal(normalizeWooviApiBaseUrl("https://api.openpix.com"), BASE);
  assert.equal(
    normalizeWooviApiBaseUrl("https://api.openpix.com.br/api/openpix/v1"),
    BASE,
  );
  assert.equal(
    normalizeWooviApiBaseUrl("https://api.openpix.com/api/v1/"),
    BASE,
  );
  assert.equal(
    normalizeWooviApiBaseUrl("https://api.woovi.com/api/openpix/v1"),
    BASE,
  );
});

test("http no host conhecido sobe para https e query/hash caem", () => {
  assert.equal(
    normalizeWooviApiBaseUrl("http://api.openpix.com.br/api/v1?x=1#y"),
    BASE,
  );
});

test("sandbox e host desconhecido sao preservados", () => {
  assert.equal(
    normalizeWooviApiBaseUrl("https://api.woovi-sandbox.com"),
    "https://api.woovi-sandbox.com/api/v1",
  );
  assert.equal(
    normalizeWooviApiBaseUrl("https://proxy.example.com/api/v1"),
    "https://proxy.example.com/api/v1",
  );
});

test("URL invalida lanca em vez de cair na producao", () => {
  assert.throws(() => normalizeWooviApiBaseUrl("nao-e-url"), /WOOVI_API_URL invalida/);
});

test("link /pay legado vira woovi.com/pay", () => {
  assert.equal(
    normalizeWooviPaymentLink("https://openpix.com.br/pay/abc-123"),
    "https://woovi.com/pay/abc-123",
  );
  assert.equal(
    normalizeWooviPaymentLink("https://openpix.com/pay/abc-123"),
    "https://woovi.com/pay/abc-123",
  );
  assert.equal(
    normalizeWooviPaymentLink("https://woovi.com/pay/abc-123"),
    "https://woovi.com/pay/abc-123",
  );
  assert.equal(normalizeWooviPaymentLink(""), null);
  assert.equal(normalizeWooviPaymentLink(undefined), null);
});

test("buildWooviPaymentLink prefere a API e monta fallback atual", () => {
  assert.equal(
    buildWooviPaymentLink({ paymentLinkUrl: "https://openpix.com.br/pay/id1" }),
    "https://woovi.com/pay/id1",
  );
  assert.equal(
    buildWooviPaymentLink({ paymentLinkID: "id2" }),
    "https://woovi.com/pay/id2",
  );
  assert.equal(buildWooviPaymentLink({}), null);
});
