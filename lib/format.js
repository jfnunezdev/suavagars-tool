;(function (root) {
  "use strict"

  function collapse (value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim()
  }

  function parseDecimal (token) {
    const cleaned = String(token).replace(/\./g, "").replace(",", ".")
    const number = Number(cleaned)
    return Number.isFinite(number) ? number : null
  }

  function formatAmount (number) {
    let formatted
    try {
      formatted = new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(number)
    } catch (error) {
      formatted = "R$ " + number.toFixed(2).replace(".", ",")
    }
    return formatted.replace(/\u00a0/g, " ")
  }

  function salaryUnit (text) {
    const match = text.match(/(?:\bpor|\bao|\/)\s*(m[eê]s|hora|dia|semana|ano)\b/i)
    if (!match) { return "" }
    return " / " + match[1].toLowerCase().replace("mes", "mês")
  }

  function formatSalary (value) {
    const original = collapse(value)
    if (!original) { return "A consultar" }
    const normalized = original
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
    if (/^(?:a\s+combinar|combinar|a\s+negociar|negociavel)$/.test(normalized)) {
      return "A combinar"
    }
    if (/compativel/.test(normalized)) { return "Salário compatível" }
    const prefix = /a\s+partir\s+de/.test(normalized) ? "A partir de " : ""
    const tokens = original.match(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?/g) || []
    const numbers = tokens.map(parseDecimal).filter(function (number) { return number !== null })
    if (!numbers.length) { return original }
    const unit = salaryUnit(original)
    if (numbers.length >= 2) {
      return prefix + formatAmount(numbers[0]) + " a " + formatAmount(numbers[1]) + unit
    }
    return prefix + formatAmount(numbers[0]) + unit
  }

  const api = { formatSalary }

  if (typeof module === "object" && module.exports) { module.exports = api }
  if (root) { root.SVRSFormat = api }
})(typeof globalThis !== "undefined" ? globalThis : this)
