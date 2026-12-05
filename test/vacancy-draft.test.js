"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const {
  extractFromText,
  buildDraft,
  findCityInText,
  normalizeCityValue
} = require("../lib/vacancy-draft")

const source = "https://portal.example/vaga/1"
const baseDraft = {
  role: "Vendedor",
  company: "Loja X",
  city: "Porto Alegre",
  salary: "2500",
  contractType: "clt",
  link: "https://example.com/vaga/1"
}

test("extractFromText parses labeled pasted text", () => {
  const text = [
    "Cargo: Atendente de Loja",
    "Empresa: Loja Teste",
    "Cidade: Caxias do Sul - RS",
    "Salário: R$ 2.500,00",
    "Tipo de contratação: CLT",
    "Horário: Segunda a sexta, das 8h às 18h",
    "Modelo: Presencial",
    "Atividades:",
    "- Atender clientes",
    "- Organizar estoque",
    "Benefícios:",
    "- Vale refeição",
    "- Plano de saúde",
    "Requisitos:",
    "- Ensino médio completo",
    "Link: https://example.com/vagas/123"
  ].join("\n")

  const result = extractFromText(text, source)
  assert.equal(result.role, "Atendente de Loja")
  assert.equal(result.company, "Loja Teste")
  assert.equal(result.city, "Caxias do Sul - RS")
  assert.equal(result.salary, "R$ 2.500,00")
  assert.equal(result.contractType, "CLT (Efetivo)")
  assert.equal(result.schedule, "Segunda a sexta, das 8h às 18h")
  assert.equal(result.model, "Presencial")
  assert.ok(result.activities.includes("Atender clientes"))
  assert.ok(result.benefits.includes("Vale refeição"))
  assert.ok(result.requirements.includes("Ensino médio completo"))
  assert.ok(!result.activities.includes("Benefícios"))
  assert.ok(!result.benefits.includes("Ensino médio"))
  assert.equal(result.link, "https://example.com/vagas/123")
  assert.equal(result.source, source)
})

test("city extraction prefers the actual location over state and unrelated city mentions", () => {
  const text = [
    "Cidade: Cachoeirinha - RS",
    "A vaga atende a região do Rio Grande do Sul e tem interface com Rio Grande."
  ].join("\n")
  const extracted = extractFromText(text, source)
  assert.equal(extracted.city, "Cachoeirinha - RS")
  assert.equal(findCityInText("Rio Grande do Sul; Cachoeirinha; unidade de Rio Grande"), "Cachoeirinha - RS")
  assert.equal(findCityInText("Cachoeirinha - RS; Rio Grande - RS"), "Cachoeirinha - RS")
  assert.equal(normalizeCityValue("Cachoeirinha - RS (Rio Grande do Sul)"), "Cachoeirinha - RS")
})

test("extractFromText normalizes explicit model labels for Gupy vacancies", () => {
  const models = [
    ["Presencial", "Presencial"],
    ["Híbrido", "Híbrido"],
    ["Remoto", "Remoto"]
  ]
  models.forEach(([value, expected]) => {
    const result = extractFromText(
      `Cargo: Analista\nCidade: Cachoeirinha - RS\nModelo: ${value}\nRio Grande do Sul`,
      "https://clam-lojas.gupy.io/acme/jobs/123"
    )
    assert.equal(result.city, "Cachoeirinha - RS")
    assert.equal(result.model, expected)
    const draft = buildDraft(result, { source: result.link })
    assert.equal(draft.draft.city, "Cachoeirinha - RS")
    assert.equal(draft.draft.model, expected)
  })
})

test("extractFromText uses the first usable line as role title", () => {
  const result = extractFromText("Vaga de Vendedor\nhttps://example.com/vaga/2", "")
  assert.equal(result.role, "Vendedor")
  assert.equal(result.link, "https://example.com/vaga/2")
})

test("buildDraft normalizes fields and fills missing metadata", () => {
  const result = buildDraft(baseDraft)
  assert.equal(result.draft.role, "Vendedor")
  assert.equal(result.draft.salary, "R$ 2.500,00")
  assert.equal(result.draft.city, "Porto Alegre - RS")
  assert.equal(result.draft.contractType, "CLT (Efetivo)")
  assert.equal(result.draft.expiresInDays, 15)
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.warnings, [])
})

test("buildDraft accepts pasted text and the default source", () => {
  const result = buildDraft([
    "Cargo: Repositor",
    "Empresa: Mercado Central",
    "Cidade: Goiânia",
    "Salário: 1800",
    "Tipo de contratação: CLT",
    "Link: https://example.com/vaga/3"
  ].join("\n"), { source })

  assert.equal(result.draft.role, "Repositor")
  assert.equal(result.draft.salary, "R$ 1.800,00")
  assert.equal(result.draft.source, source)
  assert.deepEqual(result.missing, [])
})

test("buildDraft preserves 30 days and resets invalid expiration", () => {
  const valid = buildDraft({ ...baseDraft, expiresInDays: 30 })
  assert.equal(valid.draft.expiresInDays, 30)
  assert.deepEqual(valid.warnings, [])

  const invalid = buildDraft({ ...baseDraft, expiresInDays: 7 })
  assert.equal(invalid.draft.expiresInDays, 15)
  assert.ok(invalid.warnings.some((warning) => warning.includes("vigência")))
})

test("buildDraft warns about ambiguous salary formats", () => {
  const thousands = buildDraft({ ...baseDraft, salary: "R$ 2 mil" })
  assert.equal(thousands.draft.salary, "R$ 2,00")
  assert.ok(thousands.warnings.some((warning) => warning.includes("mil")))

  const hourly = buildDraft({ ...baseDraft, salary: "R$ 15/h" })
  assert.equal(hourly.draft.salary, "R$ 15,00")
  assert.ok(hourly.warnings.some((warning) => warning.includes("unidade")))
})

test("buildDraft reports missing fields and invalid links", () => {
  const result = buildDraft({ role: "Atendente", link: "abc" })
  assert.equal(result.draft.link, "")
  assert.ok(result.missing.includes("company"))
  assert.ok(result.missing.includes("city"))
  assert.ok(result.missing.includes("salary"))
  assert.ok(result.missing.includes("contractType"))
  assert.ok(result.missing.includes("link"))
  assert.ok(result.warnings.some((warning) => warning.includes("link")))
})

test("buildDraft truncates long fields safely", () => {
  const result = buildDraft({ ...baseDraft, company: "Loja Teste ".repeat(50) })
  assert.ok(result.draft.company.length <= 160)
})

test("buildDraft derives role and city from portal links when the page is unavailable", () => {
  const catho = buildDraft({}, {
    source: "https://www.catho.com.br/vagas/atendente-de-loja/caxias-do-sul-rs/123"
  })
  assert.equal(catho.draft.role, "Atendente de Loja")
  assert.equal(catho.draft.city, "Caxias do Sul - RS")

  const trabalhaBrasil = buildDraft({}, {
    source: "https://www.trabalhabrasil.com.br/vagas-de-emprego/repositor/caxias-do-sul-rs/456"
  })
  assert.equal(trabalhaBrasil.draft.role, "Repositor")
  assert.equal(trabalhaBrasil.draft.city, "Caxias do Sul - RS")

  const infoJobs = buildDraft({}, {
    source: "https://www.infojobs.com.br/vagas/vendedor/caxias-do-sul-rs/789"
  })
  assert.equal(infoJobs.draft.role, "Vendedor")
  assert.equal(infoJobs.draft.city, "Caxias do Sul - RS")
})

test("buildDraft uses query parameters from job portals", () => {
  const indeed = buildDraft({}, {
    source: "https://br.indeed.com/viewjob?jk=abc123&q=Atendente+de+Loja&l=Caxias+do+Sul%2C+RS"
  })
  assert.equal(indeed.draft.role, "Atendente de Loja")
  assert.equal(indeed.draft.city, "Caxias do Sul - RS")

  const gupy = buildDraft({}, { source: "https://empresa.gupy.io/acme/jobs/12345" })
  assert.equal(gupy.draft.company, "Acme")
  assert.equal(gupy.draft.link, "https://empresa.gupy.io/acme/jobs/12345")
})
