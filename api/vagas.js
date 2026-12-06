"use strict"

const fs = require("node:fs/promises")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { isAdminRequest, sendUnauthorized } = require("../lib/admin-auth")
const { isSameOriginRequest } = require("../lib/csrf")
const { formatSalary } = require("../lib/format")
const {
  evaluateVacancyDuplicate,
  duplicateSummary
} = require("../lib/vacancy-dedupe")

const MAX_BODY_BYTES = 16 * 1024
const MAX_VACANCIES = 100
const STORAGE_KEY = "suavagars:vagas"
const LOCAL_STORAGE_PATH = path.join(__dirname, "..", "data", "vagas.json")
const DEFAULT_EXPIRES_IN_DAYS = 15
const ALLOWED_EXPIRES_IN_DAYS = [15, 30]
const DAY_MS = 24 * 60 * 60 * 1000

class ApiError extends Error {
  constructor (statusCode, message, details) {
    super(message)
    this.statusCode = statusCode
    this.details = details || null
  }
}

function sendJson (response, statusCode, payload) {
  response.statusCode = statusCode
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  response.end(JSON.stringify(payload))
}

function usesVercel () {
  return process.env.VERCEL === "1"
}

function hasKvConfiguration () {
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN)
}

async function readJsonBody (request) {
  if (request.body !== undefined) {
    if (typeof request.body === "object" && request.body !== null && !Buffer.isBuffer(request.body)) {
      if (Buffer.byteLength(JSON.stringify(request.body)) > MAX_BODY_BYTES) {
        throw new ApiError(413, "Os dados enviados excedem o limite permitido.")
      }
      return request.body
    }
    if (typeof request.body === "string" || Buffer.isBuffer(request.body)) {
      const body = Buffer.isBuffer(request.body) ? request.body.toString("utf8") : request.body
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) { throw new ApiError(413, "Os dados enviados excedem o limite permitido.") }
      try {
        return JSON.parse(body)
      } catch {
        throw new ApiError(400, "O corpo da requisição não contém JSON válido.")
      }
    }
  }

  const chunks = []
  let totalBytes = 0
  for await (const chunk of request) {
    totalBytes += chunk.length
    if (totalBytes > MAX_BODY_BYTES) { throw new ApiError(413, "Os dados enviados excedem o limite permitido.") }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new ApiError(400, "O corpo da requisição não contém JSON válido.")
  }
}

function boundedText (value, field, maxLength, fallback) {
  if (value == null || value === "") { return fallback }
  if (typeof value !== "string") { throw new ApiError(400, `O campo ${field} precisa ser texto.`) }
  const text = value.trim()
  if (text.length > maxLength) { throw new ApiError(400, `O campo ${field} excede o tamanho permitido.`) }
  return text || fallback
}

function parseIsoDate (value) {
  if (typeof value !== "string" || !value.trim()) { return null }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function normalizeExpiresInDays (value, fallback = DEFAULT_EXPIRES_IN_DAYS) {
  if (value == null || value === "") { return fallback }
  const days = Number(value)
  if (!ALLOWED_EXPIRES_IN_DAYS.includes(days)) {
    throw new ApiError(400, "Selecione uma vigência válida de 15 ou 30 dias.")
  }
  return days
}

function normalizeVacancyRecord (vacancy, now = new Date()) {
  if (!vacancy || typeof vacancy !== "object" || Array.isArray(vacancy)) { return null }
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const createdAtDate = parseIsoDate(vacancy.createdAt) || nowDate
  const expiresInDays = ALLOWED_EXPIRES_IN_DAYS.includes(Number(vacancy.expiresInDays))
    ? Number(vacancy.expiresInDays)
    : DEFAULT_EXPIRES_IN_DAYS
  const expiresAtDate = parseIsoDate(vacancy.expiresAt) || new Date(createdAtDate.getTime() + expiresInDays * DAY_MS)
  return {
    ...vacancy,
    createdAt: createdAtDate.toISOString(),
    expiresInDays,
    expiresAt: expiresAtDate.toISOString()
  }
}

function isExpiredVacancy (vacancy, now = new Date()) {
  const normalized = normalizeVacancyRecord(vacancy, now)
  if (!normalized) { return true }
  const expiresAt = parseIsoDate(normalized.expiresAt)
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  return !expiresAt || expiresAt.getTime() <= nowDate.getTime()
}

function validateVacancy (body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Envie os dados da vaga em formato JSON.")
  }
  const role = boundedText(body.role, "cargo", 160, "")
  if (!role) { throw new ApiError(400, "Informe o cargo antes de adicionar a vaga.") }

  const rawLink = boundedText(body.link, "link", 2048, "")
  let link
  try {
    const url = new URL(rawLink)
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
      throw new Error("invalid link")
    }
    link = url.href
  } catch {
    throw new ApiError(400, "Informe um link público HTTP ou HTTPS para a vaga.")
  }

  const createdAtDate = parseIsoDate(body.createdAt) || new Date()
  const expiresInDays = normalizeExpiresInDays(
    body.expiresInDays == null ? body.expires_in_days : body.expiresInDays,
    DEFAULT_EXPIRES_IN_DAYS
  )
  const expiresAtDate = parseIsoDate(body.expiresAt) || parseIsoDate(body.expires_at) || new Date(createdAtDate.getTime() + expiresInDays * DAY_MS)

  return {
    id: typeof body.id === "string" && body.id.trim() ? body.id.trim().slice(0, 128) : randomUUID(),
    role,
    company: boundedText(body.company, "empresa", 160, "A consultar"),
    city: boundedText(body.city, "cidade", 120, "A consultar"),
    salary: formatSalary(boundedText(body.salary, "salário", 120, "A consultar")),
    contractType: boundedText(body.contractType, "tipo", 100, "A consultar"),
    link,
    createdAt: createdAtDate.toISOString(),
    expiresInDays,
    expiresAt: expiresAtDate.toISOString()
  }
}

function isDuplicateOverride (value) {
  return Boolean(value && (value.overrideDuplicate === true || value.override === true))
}

function activeVacancies (vacancies, now = new Date()) {
  return (Array.isArray(vacancies) ? vacancies : []).filter((vacancy) => !isExpiredVacancy(vacancy, now))
}

function duplicateErrorPayload (message, duplicates) {
  return {
    error: message,
    code: "DUPLICATE_LINK",
    duplicates: duplicateSummary(duplicates)
  }
}

function sendApiError (response, error, fallback) {
  const payload = { error: error && error.message ? error.message : fallback }
  if (error && error.details && typeof error.details === "object") {
    Object.assign(payload, error.details)
  }
  sendJson(response, error && error.statusCode ? error.statusCode : 500, payload)
}

function duplicateCheckCandidate (request) {
  let url
  try {
    url = new URL(request.url || "/", "http://localhost")
  } catch {
    return null
  }
  if (url.searchParams.get("check") !== "duplicate") { return null }
  return {
    link: (url.searchParams.get("link") || "").trim().slice(0, 2048),
    company: (url.searchParams.get("company") || "").trim().slice(0, 160),
    role: (url.searchParams.get("role") || "").trim().slice(0, 160),
    city: (url.searchParams.get("city") || "").trim().slice(0, 120)
  }
}

async function kvPipeline (commands) {
  const baseUrl = process.env.KV_REST_API_URL.replace(/\/+$/, "")
  let response
  try {
    response = await fetch(`${baseUrl}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(commands)
    })
  } catch {
    throw new ApiError(502, "Não foi possível acessar o armazenamento de vagas.")
  }

  let results
  try {
    results = await response.json()
  } catch {
    throw new ApiError(502, "O armazenamento retornou uma resposta inválida.")
  }
  if (!response.ok || !Array.isArray(results)) {
    throw new ApiError(502, "O armazenamento não conseguiu processar a operação.")
  }
  const failure = results.find((result) => result && result.error)
  if (failure) { throw new ApiError(502, "O armazenamento não conseguiu processar a operação.") }
  return results.map((result) => result && result.result)
}

async function readKvVacancies () {
  const [values] = await kvPipeline([["LRANGE", STORAGE_KEY, "0", String(MAX_VACANCIES - 1)]])
  if (!Array.isArray(values)) { return [] }
  return values.map((value) => {
    try {
      return normalizeVacancyRecord(JSON.parse(value))
    } catch {
      return null
    }
  }).filter(Boolean)
}

async function writeKvVacancy (vacancy) {
  await kvPipeline([
    ["LPUSH", STORAGE_KEY, JSON.stringify(vacancy)],
    ["LTRIM", STORAGE_KEY, "0", String(MAX_VACANCIES - 1)]
  ])
}

async function writeKvVacancies (vacancies) {
  const commands = [["DEL", STORAGE_KEY]]
  vacancies.slice(0, MAX_VACANCIES).forEach((vacancy) => {
    commands.push(["RPUSH", STORAGE_KEY, JSON.stringify(vacancy)])
  })
  await kvPipeline(commands)
}

async function deleteKvVacancy (id) {
  const [values] = await kvPipeline([["LRANGE", STORAGE_KEY, "0", String(MAX_VACANCIES - 1)]])
  if (!Array.isArray(values)) { return false }
  const storedValue = values.find((value) => {
    try {
      return JSON.parse(value).id === id
    } catch {
      return false
    }
  })
  if (!storedValue) { return false }
  const [removed] = await kvPipeline([["LREM", STORAGE_KEY, "1", storedValue]])
  return Number(removed) > 0
}

async function renewKvVacancy (id, days) {
  const [values] = await kvPipeline([["LRANGE", STORAGE_KEY, "0", String(MAX_VACANCIES - 1)]])
  if (!Array.isArray(values) || !values.length) { return null }
  const index = values.findIndex((value) => {
    try {
      return JSON.parse(value).id === id
    } catch {
      return false
    }
  })
  if (index === -1) { return null }

  const current = normalizeVacancyRecord(JSON.parse(values[index]))
  const now = new Date()
  const base = parseIsoDate(current.expiresAt)
  const baseMs = base && base.getTime() > now.getTime() ? base.getTime() : now.getTime()
  const renewed = {
    ...current,
    expiresInDays: days,
    expiresAt: new Date(baseMs + days * DAY_MS).toISOString()
  }

  await kvPipeline([["LSET", STORAGE_KEY, String(index), JSON.stringify(renewed)]])
  const [afterValues] = await kvPipeline([["LRANGE", STORAGE_KEY, "0", String(MAX_VACANCIES - 1)]])
  const after = Array.isArray(afterValues)
    ? afterValues.map((value) => {
      try { return normalizeVacancyRecord(JSON.parse(value)) } catch { return null }
    }).filter(Boolean)
    : []
  if (!after.length) {
    await writeKvVacancies([renewed])
  }
  return renewed
}

function assertStorageAvailable () {
  if (hasKvConfiguration()) { return "kv" }
  if (usesVercel()) {
    throw new ApiError(503, "Configure KV_REST_API_URL e KV_REST_API_TOKEN na Vercel para habilitar o armazenamento persistente.")
  }
  return "local"
}

async function readLocalVacancies () {
  try {
    const content = await fs.readFile(LOCAL_STORAGE_PATH, "utf8")
    const vacancies = JSON.parse(content)
    if (!Array.isArray(vacancies)) { throw new Error("Invalid vacancy storage") }
    return vacancies.slice(0, MAX_VACANCIES).map((vacancy) => normalizeVacancyRecord(vacancy)).filter(Boolean)
  } catch (error) {
    if (error.code === "ENOENT") { return [] }
    throw new ApiError(500, "Não foi possível ler o arquivo local de vagas.")
  }
}

async function writeLocalVacancies (vacancies) {
  const directory = path.dirname(LOCAL_STORAGE_PATH)
  await fs.mkdir(directory, { recursive: true })
  const temporaryPath = `${LOCAL_STORAGE_PATH}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporaryPath, JSON.stringify(vacancies.slice(0, MAX_VACANCIES), null, 2), "utf8")
    await fs.rename(temporaryPath, LOCAL_STORAGE_PATH)
  } catch {
    await fs.rm(temporaryPath, { force: true })
    throw new ApiError(500, "Não foi possível salvar a vaga localmente.")
  }
}

async function writeLocalVacancy (vacancy) {
  const vacancies = await readLocalVacancies()
  vacancies.unshift(vacancy)
  await writeLocalVacancies(vacancies)
}

async function deleteLocalVacancy (id) {
  const vacancies = await readLocalVacancies()
  const index = vacancies.findIndex((vacancy) => vacancy.id === id)
  if (index === -1) { return false }
  vacancies.splice(index, 1)
  await writeLocalVacancies(vacancies)
  return true
}

async function renewLocalVacancy (id, days) {
  const vacancies = await readLocalVacancies()
  const index = vacancies.findIndex((vacancy) => vacancy.id === id)
  if (index === -1) { return null }
  const now = new Date()
  const current = vacancies[index]
  const base = parseIsoDate(current.expiresAt)
  const baseMs = base && base.getTime() > now.getTime() ? base.getTime() : now.getTime()
  const renewed = {
    ...current,
    expiresInDays: days,
    expiresAt: new Date(baseMs + days * DAY_MS).toISOString()
  }
  vacancies[index] = renewed
  await writeLocalVacancies(vacancies)
  return renewed
}

async function readStoredVacancies (storage) {
  return storage === "kv" ? readKvVacancies() : readLocalVacancies()
}

async function publishApplication (application, options = {}) {
  const storage = assertStorageAvailable()
  const vacancy = validateVacancy(application)
  vacancy.applicationId = boundedText(application.id, "solicitação", 128, "")
  if (!vacancy.applicationId) { throw new ApiError(400, "A solicitação não tem um identificador válido.") }

  const existing = await readStoredVacancies(storage)
  const alreadyPublished = existing.find((item) => item.applicationId === vacancy.applicationId)
  if (alreadyPublished) { return alreadyPublished }

  const duplicates = evaluateVacancyDuplicate(activeVacancies(existing), vacancy, {
    overrideDuplicate: isDuplicateOverride(options)
  })
  if (duplicates.hasBlockingLink) {
    throw new ApiError(
      409,
      "Já existe uma vaga ativa com este link. Confirme o override para publicar mesmo assim.",
      duplicateErrorPayload(
        "Já existe uma vaga ativa com este link. Confirme o override para publicar mesmo assim.",
        duplicates
      )
    )
  }

  if (storage === "kv") { await writeKvVacancy(vacancy) } else { await writeLocalVacancy(vacancy) }
  const published = { ...vacancy }
  if (duplicates.softMatches.length || duplicates.overridden) {
    published.duplicates = duplicateSummary(duplicates)
  }
  if (duplicates.overridden) { published.overridden = true }
  return published
}

async function findActiveVacancyDuplicates (candidate, options = {}) {
  const storage = assertStorageAvailable()
  const existing = await readStoredVacancies(storage)
  return evaluateVacancyDuplicate(activeVacancies(existing), candidate, {
    overrideDuplicate: isDuplicateOverride(options)
  })
}

function filterVacanciesForResponse (vacancies, request) {
  const includeExpired = isAdminRequest(request)
  if (includeExpired) { return vacancies }
  return vacancies.filter((vacancy) => !isExpiredVacancy(vacancy))
}

async function handler (request, response) {
  let storage
  try {
    storage = assertStorageAvailable()
  } catch (error) {
    sendJson(response, error.statusCode || 503, { error: error.message || "O armazenamento de vagas não está configurado." })
    return
  }
  if (request.method === "GET") {
    const checkCandidate = duplicateCheckCandidate(request)
    if (checkCandidate && !isAdminRequest(request)) {
      sendUnauthorized(response)
      return
    }
    try {
      const vagas = await readStoredVacancies(storage)
      if (checkCandidate) {
        const duplicates = evaluateVacancyDuplicate(activeVacancies(vagas), checkCandidate)
        sendJson(response, 200, { duplicates: duplicateSummary(duplicates) })
        return
      }
      sendJson(response, 200, { vagas: filterVacanciesForResponse(vagas, request) })
    } catch (error) {
      sendApiError(response, error, "Não foi possível listar as vagas.")
    }
    return
  }

  if (request.method !== "DELETE" && request.method !== "POST" && request.method !== "PATCH") {
    response.setHeader("Allow", "GET, POST, PATCH, DELETE")
    sendJson(response, 405, { error: "Este endpoint aceita somente GET, POST, PATCH e DELETE." })
    return
  }
  if (!isAdminRequest(request)) {
    sendUnauthorized(response)
    return
  }

  if (request.method === "DELETE") {
    if (!isSameOriginRequest(request)) {
      sendJson(response, 403, { error: "Requisição bloqueada por política de mesma origem." })
      return
    }
    try {
      const body = await readJsonBody(request)
      const id = boundedText(body && body.id, "id", 128, "")
      if (!id) { throw new ApiError(400, "Informe o identificador da vaga.") }
      const deleted = storage === "kv" ? await deleteKvVacancy(id) : await deleteLocalVacancy(id)
      if (!deleted) { throw new ApiError(404, "Esta vaga não foi encontrada ou já foi apagada.") }
      sendJson(response, 200, { deleted: true, id })
    } catch (error) {
      sendApiError(response, error, "Não foi possível apagar a vaga.")
    }
    return
  }

  if (request.method === "PATCH") {
    if (!isSameOriginRequest(request)) {
      sendJson(response, 403, { error: "Requisição bloqueada por política de mesma origem." })
      return
    }
    try {
      const body = await readJsonBody(request)
      const id = boundedText(body && body.id, "id", 128, "")
      const action = boundedText(body && body.action, "ação", 40, "")
      if (!id) { throw new ApiError(400, "Informe o identificador da vaga.") }
      if (action !== "renew") { throw new ApiError(400, "Ação inválida para esta vaga.") }
      const days = normalizeExpiresInDays(body && (body.days == null ? body.expiresInDays : body.days), DEFAULT_EXPIRES_IN_DAYS)
      const vaga = storage === "kv" ? await renewKvVacancy(id, days) : await renewLocalVacancy(id, days)
      if (!vaga) { throw new ApiError(404, "Esta vaga não foi encontrada ou já foi apagada.") }
      sendJson(response, 200, { vaga })
    } catch (error) {
      sendApiError(response, error, "Não foi possível renovar a vaga.")
    }
    return
  }

  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Requisição bloqueada por política de mesma origem." })
    return
  }

  try {
    const body = await readJsonBody(request)
    const vacancy = validateVacancy(body)
    const existing = await readStoredVacancies(storage)
    const duplicates = evaluateVacancyDuplicate(activeVacancies(existing), vacancy, {
      overrideDuplicate: isDuplicateOverride(body)
    })
    if (duplicates.hasBlockingLink) {
      const message = "Já existe uma vaga ativa com este link. Confirme o override para publicar mesmo assim."
      throw new ApiError(409, message, duplicateErrorPayload(message, duplicates))
    }

    if (storage === "kv") { await writeKvVacancy(vacancy) } else { await writeLocalVacancy(vacancy) }
    const payload = { vaga: vacancy }
    if (duplicates.softMatches.length || duplicates.overridden) {
      payload.duplicates = duplicateSummary(duplicates)
    }
    if (duplicates.overridden) { payload.overridden = true }
    sendJson(response, 201, payload)
  } catch (error) {
    sendApiError(response, error, "Não foi possível salvar a vaga.")
  }
}

module.exports = handler
module.exports.validateVacancy = validateVacancy
module.exports.publishApplication = publishApplication
module.exports.findActiveVacancyDuplicates = findActiveVacancyDuplicates
module.exports.normalizeVacancyRecord = normalizeVacancyRecord
module.exports.isExpiredVacancy = isExpiredVacancy
module.exports.filterVacanciesForResponse = filterVacanciesForResponse
module.exports.DEFAULT_EXPIRES_IN_DAYS = DEFAULT_EXPIRES_IN_DAYS
module.exports.ALLOWED_EXPIRES_IN_DAYS = ALLOWED_EXPIRES_IN_DAYS
