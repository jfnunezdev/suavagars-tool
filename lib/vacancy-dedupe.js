"use strict"

const DEFAULT_PORTS = {
  "http:": "80",
  "https:": "443"
}
const TRACKING_PARAM_PATTERNS = [
  /^utm_/i,
  /^(?:fbclid|gclid|dclid|msclkid|yclid|twclid|igshid|gbraid|wbraid|srsltid|mc_cid|mc_eid|_ga|_gl|mkt_tok)$/i,
  /^(?:ref|referrer|referral)$/i
]
const LEGAL_SUFFIXES = new Set(["ltda", "ltd", "eireli", "mei", "epp", "me", "sa"])
const PLACEHOLDER_VALUES = new Set(["a consultar", "nao informado", "não informado", "sem informacao"])

function isTrackingParameter (name) {
  return TRACKING_PARAM_PATTERNS.some((pattern) => pattern.test(name))
}

function canonicalVacancyLink (value) {
  const raw = String(value == null ? "" : value).trim()
  if (!raw) { return "" }

  let url
  try {
    url = new URL(raw)
  } catch {
    return ""
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") { return "" }

  url.username = ""
  url.password = ""
  url.hash = ""
  if (DEFAULT_PORTS[url.protocol] === url.port) { url.port = "" }

  const params = []
  url.searchParams.forEach((paramValue, paramName) => {
    if (!isTrackingParameter(paramName)) { params.push([paramName, paramValue]) }
  })
  params.sort((left, right) => {
    if (left[0] !== right[0]) { return left[0] < right[0] ? -1 : 1 }
    if (left[1] !== right[1]) { return left[1] < right[1] ? -1 : 1 }
    return 0
  })
  const search = new URLSearchParams()
  params.forEach(([paramName, paramValue]) => search.append(paramName, paramValue))
  url.search = search.toString()
  url.pathname = url.pathname.replace(/\/+$/, "") || "/"

  return url.href
}

function normalizeDedupeText (value) {
  return String(value == null ? "" : value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " e ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

function normalizeCompanyName (value) {
  const tokens = normalizeDedupeText(value).split(" ").filter(Boolean)
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1]
    if (LEGAL_SUFFIXES.has(last)) {
      tokens.pop()
      continue
    }
    if (last === "a" && tokens[tokens.length - 2] === "s") {
      tokens.pop()
      tokens.pop()
      continue
    }
    break
  }
  return tokens.join(" ")
}

function isUsableSoftPart (value) {
  return Boolean(value) && !PLACEHOLDER_VALUES.has(value)
}

function softVacancyKey (vacancy) {
  const company = normalizeCompanyName(vacancy && vacancy.company)
  const role = normalizeDedupeText(vacancy && vacancy.role)
  const city = normalizeDedupeText(vacancy && vacancy.city)
  if (!isUsableSoftPart(company) || !isUsableSoftPart(role) || !isUsableSoftPart(city)) {
    return ""
  }
  return [company, role, city].join("|")
}

function findDuplicateVacancies (vacancies, candidate, options = {}) {
  const activeCheck = typeof options.isActive === "function" ? options.isActive : () => true
  const excludeId = options.excludeId ? String(options.excludeId) : ""
  const linkKey = canonicalVacancyLink(candidate && candidate.link)
  const softKey = softVacancyKey(candidate)
  const considered = (Array.isArray(vacancies) ? vacancies : []).filter((vacancy) => {
    return vacancy && (!excludeId || String(vacancy.id) !== excludeId) && activeCheck(vacancy)
  })

  const linkMatch = linkKey
    ? considered.find((vacancy) => canonicalVacancyLink(vacancy.link) === linkKey) || null
    : null
  const softMatches = softKey
    ? considered.filter((vacancy) => {
      return softVacancyKey(vacancy) === softKey && (!linkMatch || vacancy.id !== linkMatch.id)
    })
    : []

  return { linkKey, softKey, linkMatch, softMatches }
}

function evaluateVacancyDuplicate (vacancies, candidate, options = {}) {
  const duplicates = findDuplicateVacancies(vacancies, candidate, options)
  const override = options.overrideDuplicate === true || options.override === true
  return {
    ...duplicates,
    hasBlockingLink: Boolean(duplicates.linkMatch) && !override,
    overridden: Boolean(duplicates.linkMatch) && override
  }
}

function summarizeDuplicateVacancy (vacancy) {
  if (!vacancy) { return null }
  return {
    id: vacancy.id,
    role: vacancy.role,
    company: vacancy.company,
    city: vacancy.city,
    link: vacancy.link,
    createdAt: vacancy.createdAt,
    expiresAt: vacancy.expiresAt,
    expiresInDays: vacancy.expiresInDays
  }
}

function duplicateSummary (duplicates) {
  return {
    linkMatch: summarizeDuplicateVacancy(duplicates && duplicates.linkMatch),
    softMatches: (duplicates && Array.isArray(duplicates.softMatches)
      ? duplicates.softMatches
      : []).map(summarizeDuplicateVacancy).filter(Boolean)
  }
}

module.exports = {
  canonicalVacancyLink,
  normalizeDedupeText,
  normalizeCompanyName,
  softVacancyKey,
  findDuplicateVacancies,
  evaluateVacancyDuplicate,
  duplicateSummary
}
