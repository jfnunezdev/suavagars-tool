"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const {
  validateVacancy,
  normalizeVacancyRecord,
  isExpiredVacancy,
  filterVacanciesForResponse
} = require("../api/vagas")
const { createSessionCookie } = require("../lib/admin-auth")

const validVacancy = {
  role: "Atendente",
  company: "Empresa Teste",
  city: "Caxias do Sul - RS",
  salary: "R$ 2.500,00",
  contractType: "CLT (Efetivo)",
  link: "https://example.com/vaga"
}

test("validateVacancy accepts a complete vacancy", () => {
  const vaga = validateVacancy(validVacancy)
  assert.equal(vaga.role, "Atendente")
  assert.equal(vaga.company, "Empresa Teste")
  assert.equal(vaga.city, "Caxias do Sul - RS")
  assert.equal(vaga.salary, "R$ 2.500,00")
  assert.equal(vaga.contractType, "CLT (Efetivo)")
  assert.equal(vaga.link, "https://example.com/vaga")
  assert.equal(vaga.expiresInDays, 15)
  assert.ok(vaga.id)
  assert.ok(vaga.createdAt)
  assert.ok(vaga.expiresAt)
  assert.ok(new Date(vaga.expiresAt).getTime() > new Date(vaga.createdAt).getTime())
})

test("validateVacancy rejects missing role", () => {
  assert.throws(() => validateVacancy({ ...validVacancy, role: "" }), /Informe o cargo/)
  assert.throws(() => validateVacancy({ ...validVacancy, role: "   " }), /Informe o cargo/)
})

test("validateVacancy rejects missing link", () => {
  assert.throws(() => validateVacancy({ ...validVacancy, link: "" }), /link público HTTP ou HTTPS/)
})

test("validateVacancy rejects non-HTTP link", () => {
  assert.throws(() => validateVacancy({ ...validVacancy, link: "ftp://example.com" }), /link público HTTP ou HTTPS/)
  assert.throws(() => validateVacancy({ ...validVacancy, link: "javascript:alert(1)" }), /link público HTTP ou HTTPS/)
})

test("validateVacancy trims and bounds text fields", () => {
  const vaga = validateVacancy({
    ...validVacancy,
    company: "  Empresa com espaços  ",
    role: "  Atendente  "
  })
  assert.equal(vaga.company, "Empresa com espaços")
  assert.equal(vaga.role, "Atendente")
})

test("validateVacancy defaults missing optional fields", () => {
  const vaga = validateVacancy({ ...validVacancy, company: "", city: "", salary: "", contractType: "" })
  assert.equal(vaga.company, "A consultar")
  assert.equal(vaga.city, "A consultar")
  assert.equal(vaga.salary, "A consultar")
  assert.equal(vaga.contractType, "A consultar")
})

test("validateVacancy rejects non-object body", () => {
  assert.throws(() => validateVacancy(null), /formato JSON/)
  assert.throws(() => validateVacancy("texto"), /formato JSON/)
  assert.throws(() => validateVacancy([1, 2, 3]), /formato JSON/)
})

test("validateVacancy rejects link with credentials", () => {
  assert.throws(() => validateVacancy({ ...validVacancy, link: "https://user:pass@example.com/vaga" }), /link público HTTP ou HTTPS/)
})

test("validateVacancy supports 15 or 30 day expiration", () => {
  const vaga15 = validateVacancy({ ...validVacancy, expiresInDays: 15, createdAt: "2026-01-01T00:00:00.000Z" })
  const vaga30 = validateVacancy({ ...validVacancy, expiresInDays: 30, createdAt: "2026-01-01T00:00:00.000Z" })
  assert.equal(vaga15.expiresAt, "2026-01-16T00:00:00.000Z")
  assert.equal(vaga30.expiresAt, "2026-01-31T00:00:00.000Z")
  assert.throws(() => validateVacancy({ ...validVacancy, expiresInDays: 7 }), /vigência válida/)
})

test("normalizeVacancyRecord fills missing legacy expiration", () => {
  const normalized = normalizeVacancyRecord({ ...validVacancy, id: "1", createdAt: "2026-01-01T00:00:00.000Z" })
  assert.equal(normalized.expiresInDays, 15)
  assert.equal(normalized.expiresAt, "2026-01-16T00:00:00.000Z")
})

test("isExpiredVacancy detects expired vacancies", () => {
  const active = { ...validVacancy, id: "1", createdAt: "2026-01-01T00:00:00.000Z", expiresInDays: 15, expiresAt: "2099-01-16T00:00:00.000Z" }
  const expired = { ...active, expiresAt: "2020-01-16T00:00:00.000Z" }
  assert.equal(isExpiredVacancy(active, new Date("2026-01-10T00:00:00.000Z")), false)
  assert.equal(isExpiredVacancy(expired, new Date("2026-01-10T00:00:00.000Z")), true)
})

test("filterVacanciesForResponse keeps expired vacancies only for authenticated admins", () => {
  const previousPassword = process.env.GESTOR_PASSWORD
  process.env.GESTOR_PASSWORD = "test-password"
  try {
    const active = { ...validVacancy, id: "1", expiresAt: "2099-01-16T00:00:00.000Z" }
    const expired = { ...active, id: "2", expiresAt: "2020-01-16T00:00:00.000Z" }
    const adminRequest = {
      headers: { cookie: createSessionCookie({ headers: {} }, "test-password") }
    }
    assert.deepEqual(filterVacanciesForResponse([active, expired], adminRequest), [active, expired])
    assert.deepEqual(filterVacanciesForResponse([active, expired], { headers: {} }), [active])
  } finally {
    if (previousPassword === undefined) {
      delete process.env.GESTOR_PASSWORD
    } else {
      process.env.GESTOR_PASSWORD = previousPassword
    }
  }
})
