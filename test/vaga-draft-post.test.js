"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const handler = require("../api/vaga")
const { createSessionCookie } = require("../lib/admin-auth")
const { extractPage } = require("../api/vaga")
const { buildDraft } = require("../lib/vacancy-draft")

const password = "test-panel-password"
const host = "panel.example"
const pastedText = [
  "Cargo: Atendente de Loja",
  "Empresa: Loja Teste",
  "Cidade: Caxias do Sul - RS",
  "Salário: R$ 2.500,00",
  "Tipo de contratação: CLT",
  "Link: https://example.com/vagas/123"
].join("\n")

function sessionCookie () {
  return createSessionCookie({ headers: {} }, password).split(";")[0]
}

function createRequest (body, overrides = {}) {
  return {
    method: "POST",
    headers: {
      host,
      origin: "https://" + host,
      cookie: sessionCookie()
    },
    body,
    ...overrides
  }
}

function createResponse () {
  return {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader (name, value) {
      this.headers[name.toLowerCase()] = value
    },
    end (chunk) {
      this.body = chunk == null ? "" : String(chunk)
    }
  }
}

async function callHandler (request) {
  const response = createResponse()
  await handler(request, response)
  return {
    statusCode: response.statusCode,
    data: response.body ? JSON.parse(response.body) : null
  }
}

const originalPassword = process.env.GESTOR_PASSWORD
process.env.GESTOR_PASSWORD = password

test.after(() => {
  if (originalPassword === undefined) {
    delete process.env.GESTOR_PASSWORD
  } else {
    process.env.GESTOR_PASSWORD = originalPassword
  }
})

test("POST /api/vaga builds a draft from pasted text", async () => {
  const result = await callHandler(createRequest({ text: pastedText }))
  assert.equal(result.statusCode, 200)
  assert.equal(result.data.sourceStatus, "text-only")
  assert.equal(result.data.draft.role, "Atendente de Loja")
  assert.equal(result.data.draft.company, "Loja Teste")
  assert.equal(result.data.draft.city, "Caxias do Sul - RS")
  assert.equal(result.data.draft.salary, "R$ 2.500,00")
  assert.equal(result.data.draft.link, "https://example.com/vagas/123")
  assert.ok(Array.isArray(result.data.missing))
  assert.ok(Array.isArray(result.data.warnings))
})

test("POST /api/vaga requires an admin session", async () => {
  const request = createRequest({ text: pastedText })
  delete request.headers.cookie
  const result = await callHandler(request)
  assert.equal(result.statusCode, 401)
  assert.match(result.data.error, /Entre no painel/)
})

test("POST /api/vaga rejects cross-origin requests", async () => {
  const result = await callHandler(
    createRequest({ text: pastedText }, {
      headers: {
        host,
        origin: "https://evil.example",
        cookie: sessionCookie()
      }
    })
  )
  assert.equal(result.statusCode, 403)
  assert.match(result.data.error, /mesma origem/)
})

test("POST /api/vaga falls back to pasted text when the link is blocked", async () => {
  const result = await callHandler(
    createRequest({
      link: "http://localhost/vaga",
      text: pastedText
    })
  )
  assert.equal(result.statusCode, 200)
  assert.equal(result.data.sourceStatus, "blocked")
  assert.equal(result.data.draft.role, "Atendente de Loja")
  assert.ok(result.data.warnings.some((warning) => warning.includes("respaldo")))
})

test("POST /api/vaga derives draft fields from the link when the page is unavailable", async () => {
  const result = await callHandler(
    createRequest({
      link: "https://portal.example/vagas/atendente-de-loja/caxias-do-sul-rs/123"
    })
  )
  assert.equal(result.statusCode, 200)
  assert.equal(result.data.sourceStatus, "blocked")
  assert.equal(result.data.draft.role, "Atendente de Loja")
  assert.equal(result.data.draft.city, "Caxias do Sul - RS")
  assert.equal(result.data.draft.link, "https://portal.example/vagas/atendente-de-loja/caxias-do-sul-rs/123")
})

test("POST /api/vaga rejects oversized bodies", async () => {
  const result = await callHandler(createRequest({ text: "x".repeat(70 * 1024) }))
  assert.equal(result.statusCode, 413)
  assert.match(result.data.error, /limite/)
})

test("sourceErrorStatus distinguishes timeouts from blocks", () => {
  assert.equal(handler.sourceErrorStatus({ statusCode: 504, message: "falhou" }), "timeout")
  assert.equal(handler.sourceErrorStatus({ statusCode: 502, message: "bloqueou" }), "blocked")
})

test("mergeDraftFields fills only empty fields and reports fallback use", () => {
  const merged = handler.mergeDraftFields(
    { role: "Atendente", company: "", city: "Caxias do Sul - RS" },
    { role: "Outro cargo", company: "Loja Teste", city: "Porto Alegre" }
  )
  assert.equal(merged.draft.role, "Atendente")
  assert.equal(merged.draft.company, "Loja Teste")
  assert.equal(merged.draft.city, "Caxias do Sul - RS")
  assert.equal(merged.usedFallback, true)
})

test("Gupy page extraction keeps its explicit city and workplace model when merged with pasted text", () => {
  const source = "https://clam-lojas.gupy.io/acme/jobs/123"
  const html = `
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": "Atendente de Loja",
        "hiringOrganization": { "name": "CLAMED Lojas" },
        "jobLocation": { "address": {
          "addressLocality": "Cachoeirinha",
          "addressRegion": "RS",
          "addressCountry": "BR"
        } },
        "jobLocationType": "HYBRID",
        "description": "Unidade em Cachoeirinha, no Rio Grande do Sul, com referência a Rio Grande."
      }
    </script>
  `
  const pageDraft = buildDraft(extractPage(html, source), { source })
  const pastedDraft = buildDraft([
    "Cidade: Rio Grande - RS",
    "Modelo: Presencial"
  ].join("\n"), { source })
  const merged = handler.mergeDraftFields(pageDraft.draft, pastedDraft.draft)

  assert.equal(merged.draft.city, "Cachoeirinha - RS")
  assert.equal(merged.draft.model, "Híbrido")
})
