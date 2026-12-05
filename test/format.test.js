const test = require("node:test")
const assert = require("node:assert/strict")

const { formatSalary } = require("../lib/format")

test("formatSalary uses a uniform BRL format", function () {
  assert.equal(formatSalary("R$ 2.500,00"), "R$ 2.500,00")
  assert.equal(formatSalary("1500"), "R$ 1.500,00")
  assert.equal(formatSalary("R$ 1500 a 2000"), "R$ 1.500,00 a R$ 2.000,00")
  assert.equal(formatSalary("A partir de 1800"), "A partir de R$ 1.800,00")
})

test("formatSalary keeps salary units and clean phrases", function () {
  assert.equal(formatSalary("R$ 1.500 a 2.000 / mês"), "R$ 1.500,00 a R$ 2.000,00 / mês")
  assert.equal(formatSalary("A Combinar"), "A combinar")
  assert.equal(formatSalary("salário compatível"), "Salário compatível")
  assert.equal(formatSalary(""), "A consultar")
  assert.equal(formatSalary("A consultar"), "A consultar")
})
