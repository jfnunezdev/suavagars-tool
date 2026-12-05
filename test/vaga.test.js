"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const { extractPage } = require("../api/vaga")

const source = "https://example.com/vaga/atendente"

test("extractPage parses JSON-LD JobPosting structured data", () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "JobPosting",
            "title": "Atendente de Loja",
            "hiringOrganization": { "name": "Loja Teste" },
            "jobLocation": { "address": { "addressLocality": "Caxias do Sul", "addressRegion": "RS", "addressCountry": "BR" } },
            "baseSalary": { "currency": "BRL", "value": { "minValue": 2500, "maxValue": 3000, "unitText": "MONTH" } },
            "employmentType": "FULL_TIME",
            "jobBenefits": ["Vale refeição", "Plano de saúde"],
            "qualifications": ["Ensino médio completo", "Experiência com atendimento"]
          }
        </script>
      </head>
      <body></body>
    </html>
  `
  const result = extractPage(html, source)
  assert.equal(result.title, "Atendente de Loja")
  assert.equal(result.company, "Loja Teste")
  assert.equal(result.city, "Caxias do Sul - RS")
  assert.ok(result.salary.includes("R$"))
  assert.equal(result.contractType, "Tempo integral")
  assert.ok(result.benefits.includes("Vale refeição"))
  assert.ok(result.requirements.includes("Ensino médio completo"))
})

test("extractPage returns empty title for non-job pages", () => {
  const html = "<html><head><title>Página de erro 404</title></head><body></body></html>"
  const result = extractPage(html, source)
  assert.equal(result.title, "")
})

test("extractPage extracts title from <title> tag when no JSON-LD", () => {
  const html = "<html><head><title>Vaga de Vendedor - Loja X</title></head><body></body></html>"
  const result = extractPage(html, source)
  assert.ok(result.title.includes("Vendedor"))
})

test("extractPage extracts company from meta tags", () => {
  const html = "<html><head><meta name=\"job:company\" content=\"Empresa Meta\"><title>Vaga</title></head><body></body></html>"
  const result = extractPage(html, source)
  assert.equal(result.company, "Empresa Meta")
})

test("extractPage extracts city from text labels", () => {
  const html = "<html><body>Cidade: Porto Alegre - RS</body></html>"
  const result = extractPage(html, source)
  assert.ok(result.city.includes("Porto Alegre"))
})

test("extractPage truncates long text fields", () => {
  const longText = "A".repeat(600)
  const html = `<html><body>Salário: ${longText}</body></html>`
  const result = extractPage(html, source)
  assert.ok(result.salary.length <= 500)
})

test("extractPage handles empty HTML gracefully", () => {
  const result = extractPage("", source)
  assert.equal(result.title, "")
  assert.equal(result.company, "")
  assert.equal(result.source, source)
})

test("extractPage normalizes contract type from text", () => {
  const html = "<html><body>Tipo de contratação: PJ</body></html>"
  const result = extractPage(html, source)
  assert.equal(result.contractType, "PJ")
})

test("extractPage reads Open Graph metadata and cleans portal suffixes", () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Operador de Caixa | Catho" />
        <meta property="og:description" content="Atendimento ao cliente e operação de caixa." />
        <meta property="og:locality" content="Caxias do Sul - RS" />
        <meta name="job:company" content="Mercado Central" />
        <meta name="job:salary" content="R$ 2.200,00" />
        <meta name="job:employment_type" content="CLT" />
        <meta name="job:work_hours" content="Segunda a sexta, das 8h às 18h" />
        <meta name="job:benefits" content="Vale refeição; Plano de saúde" />
        <meta name="job:qualifications" content="Ensino médio completo" />
      </head>
      <body></body>
    </html>
  `
  const result = extractPage(
    html,
    "https://www.catho.com.br/vagas/operador-de-caixa/caxias-do-sul-rs/123"
  )
  assert.equal(result.title, "Operador de Caixa")
  assert.equal(result.company, "Mercado Central")
  assert.equal(result.city, "Caxias do Sul - RS")
  assert.ok(result.salary.includes("2.200"))
  assert.equal(result.contractType, "CLT (Efetivo)")
  assert.ok(result.schedule.includes("Segunda a sexta"))
  assert.ok(result.benefits.includes("Vale refeição"))
  assert.ok(result.requirements.includes("Ensino médio"))
})

test("extractPage reads schema.org microdata when JSON-LD is missing", () => {
  const html = `
    <html>
      <body>
        <div itemscope itemtype="https://schema.org/JobPosting">
          <h1 itemprop="title">Auxiliar de Produção</h1>
          <span itemprop="hiringOrganization"><span itemprop="name">Fábrica X</span></span>
          <span itemprop="jobLocation">Bento Gonçalves - RS</span>
        </div>
      </body>
    </html>
  `
  const result = extractPage(html, "https://www.infojobs.com.br/vagas/auxiliar-de-producao")
  assert.equal(result.title, "Auxiliar de Produção")
  assert.equal(result.company, "Fábrica X")
  assert.equal(result.city, "Bento Gonçalves - RS")
})

test("extractPage selects the most complete JSON-LD JobPosting", () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">
          { "@context": "https://schema.org", "@type": "JobPosting", "title": "Vaga" }
        </script>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "JobPosting",
            "title": "Analista de Logística",
            "hiringOrganization": { "name": "Transportes Sul" },
            "jobLocation": { "address": { "addressLocality": "Porto Alegre", "addressRegion": "RS", "addressCountry": "BR" } },
            "description": "<p>Planejar rotas e acompanhar entregas.</p>",
            "employmentType": "CLT"
          }
        </script>
      </head>
      <body></body>
    </html>
  `
  const result = extractPage(html, "https://www.trabalhabrasil.com.br/vagas-de-emprego/analista-de-logistica")
  assert.equal(result.title, "Analista de Logística")
  assert.equal(result.company, "Transportes Sul")
  assert.equal(result.city, "Porto Alegre - RS")
  assert.ok(result.activities.includes("Planejar rotas"))
})
