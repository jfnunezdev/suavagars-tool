"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const {
  canonicalVacancyLink,
  normalizeCompanyName,
  softVacancyKey,
  evaluateVacancyDuplicate
} = require("../lib/vacancy-dedupe")

test("canonicalVacancyLink removes tracking, credentials, fragments and default ports", () => {
  assert.equal(
    canonicalVacancyLink(
      "HTTPS://user:pass@Example.COM:443/vagas/Atendente/?utm_source=news#top"
    ),
    "https://example.com/vagas/Atendente"
  )
  assert.equal(
    canonicalVacancyLink("https://example.com/vaga?b=2&utm_medium=x&a=1&fbclid=abc"),
    "https://example.com/vaga?a=1&b=2"
  )
  assert.equal(
    canonicalVacancyLink("http://example.com:80/vaga/?gclid=123&ref=feed"),
    "http://example.com/vaga"
  )
  assert.equal(canonicalVacancyLink("https://example.com/"), "https://example.com/")
})

test("canonicalVacancyLink ignores invalid and non-HTTP links", () => {
  assert.equal(canonicalVacancyLink("javascript:alert(1)"), "")
  assert.equal(canonicalVacancyLink("not a link"), "")
  assert.equal(canonicalVacancyLink(""), "")
})

test("normalizeCompanyName removes accents, punctuation and common legal suffixes", () => {
  assert.equal(normalizeCompanyName("Café & Cia Ltda."), "cafe e cia")
  assert.equal(normalizeCompanyName("ACME S.A."), "acme")
  assert.equal(normalizeCompanyName("ACME EIRELI ME"), "acme")
  assert.equal(normalizeCompanyName("ACME LTDA ME"), "acme")
})

test("softVacancyKey normalizes company, role and city", () => {
  const left = softVacancyKey({
    company: "Café & Cia Ltda.",
    role: "Atendente",
    city: "Caxias do Sul - RS"
  })
  const right = softVacancyKey({
    company: "CAFE E CIA S.A.",
    role: "  ATENDENTE ",
    city: "caxias do sul/rs"
  })
  assert.equal(left, "cafe e cia|atendente|caxias do sul rs")
  assert.equal(right, left)
})

test("softVacancyKey ignores incomplete or placeholder locations", () => {
  assert.equal(softVacancyKey({ company: "ACME", role: "Atendente", city: "" }), "")
  assert.equal(softVacancyKey({ company: "A consultar", role: "Atendente", city: "Caxias" }), "")
})

test("duplicate evaluation blocks exact active links unless overridden", () => {
  const existing = [{
    id: "1",
    role: "Atendente",
    company: "ACME Ltda",
    city: "Caxias do Sul - RS",
    link: "https://example.com/vaga/?utm_source=feed",
    expiresAt: "2099-01-01T00:00:00.000Z"
  }]
  const candidate = {
    role: "Atendente",
    company: "ACME Ltda.",
    city: "Caxias do Sul - RS",
    link: "https://EXAMPLE.com/vaga#apply"
  }
  const blocked = evaluateVacancyDuplicate(existing, candidate)
  assert.equal(blocked.hasBlockingLink, true)
  assert.equal(blocked.linkMatch.id, "1")
  assert.equal(blocked.softMatches.length, 0)

  const overridden = evaluateVacancyDuplicate(existing, candidate, { overrideDuplicate: true })
  assert.equal(overridden.hasBlockingLink, false)
  assert.equal(overridden.overridden, true)
})

test("duplicate evaluation reports soft matches without blocking a different link", () => {
  const existing = [{
    id: "1",
    role: "Atendente",
    company: "ACME S.A.",
    city: "Caxias do Sul - RS",
    link: "https://example.com/vaga-antiga"
  }]
  const candidate = {
    role: "Atendente",
    company: "Acme Ltda",
    city: "Caxias do Sul - RS",
    link: "https://another.example.com/vaga"
  }
  const result = evaluateVacancyDuplicate(existing, candidate)
  assert.equal(result.hasBlockingLink, false)
  assert.equal(result.linkMatch, null)
  assert.equal(result.softMatches.length, 1)
  assert.equal(result.softMatches[0].id, "1")
})

test("duplicate evaluation only considers active vacancies", () => {
  const existing = [{
    id: "1",
    role: "Atendente",
    company: "ACME",
    city: "Caxias do Sul - RS",
    link: "https://example.com/vaga"
  }]
  const result = evaluateVacancyDuplicate(existing, {
    role: "Atendente",
    company: "ACME",
    city: "Caxias do Sul - RS",
    link: "https://example.com/vaga"
  }, {
    isActive: () => false
  })
  assert.equal(result.hasBlockingLink, false)
  assert.equal(result.linkMatch, null)
  assert.equal(result.softMatches.length, 0)
})
