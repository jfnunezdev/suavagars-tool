"use strict"

const dns = require("node:dns").promises
const http = require("node:http")
const https = require("node:https")
const net = require("node:net")
const { isAdminRequest, sendUnauthorized } = require("../lib/admin-auth")
const { isSameOriginRequest } = require("../lib/csrf")
const {
  cleanText,
  cleanPageText,
  cleanSectionText,
  cleanBenefitsText,
  extractHtmlCandidates,
  findItems,
  removeDuplicateRequirementText,
  extractSalaryFromText,
  normalizeSchedule,
  extractMetaTags,
  microdataValue,
  cleanJobTitle,
  selectBestJobPosting,
  extractLinkDetails,
  isTokenLike,
  collectJobPostings,
  valueText,
  locationText,
  salaryText,
  FIELD_LABELS,
  FIELD_LIMITS,
  KEY_FIELD_LABELS,
  labeledSection,
  findCityInText,
  normalizeCityValue,
  isStateOnlyLocation,
  normalizeContractType,
  normalizeModel,
  titleIsUsable,
  buildDraft
} = require("../lib/vacancy-draft")

const REQUEST_TIMEOUT_MS = 9000
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_REDIRECTS = 3
const MAX_DRAFT_BODY_BYTES = 64 * 1024
const MAX_DRAFT_TEXT_LENGTH = 48 * 1024

class HttpError extends Error {
  constructor (statusCode, message) {
    super(message)
    this.statusCode = statusCode
  }
}

function isBlockedIpv4 (address) {
  const octets = address.split(".").map(Number)
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true
  }
  const [a, b] = octets
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0)
}

function ipv6Groups (address) {
  let value = address.toLowerCase()
  if (value.includes(".")) {
    const splitAt = value.lastIndexOf(":")
    const ipv4 = value.slice(splitAt + 1)
    if (net.isIP(ipv4) !== 4) { return null }
    const bytes = ipv4.split(".").map(Number)
    value = value.slice(0, splitAt) + ":" +
      ((bytes[0] << 8) | bytes[1]).toString(16) + ":" +
      ((bytes[2] << 8) | bytes[3]).toString(16)
  }
  const halves = value.split("::")
  if (halves.length > 2) { return null }
  const left = halves[0] ? halves[0].split(":") : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : []
  const missing = 8 - left.length - right.length
  if ((halves.length === 1 && missing !== 0) || missing < 0) { return null }
  const groups = left.concat(Array(missing).fill("0"), right).map((part) => parseInt(part || "0", 16))
  return groups.length === 8 && groups.every((part) => Number.isInteger(part) && part >= 0 && part <= 0xffff)
    ? groups
    : null
}

function isBlockedAddress (address) {
  const family = net.isIP(address)
  if (family === 4) { return isBlockedIpv4(address) }
  if (family !== 6) { return true }

  const groups = ipv6Groups(address)
  if (!groups) { return true }
  const first = groups[0]
  const second = groups[1]
  const isGlobalUnicast = first >= 0x2000 && first <= 0x3fff
  const isDocumentation = (first === 0x2001 && second <= 0x01ff) ||
    (first === 0x3fff && (second & 0xf000) === 0)
  return !isGlobalUnicast || isDocumentation || first === 0x2002
}

function normalizedHostname (hostname) {
  return hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase()
}

async function resolvePublicAddress (hostname) {
  const host = normalizedHostname(hostname)
  if (!host || host === "localhost" || /\.(?:localhost|local|internal|test|invalid|example)$/.test(host)) {
    throw new HttpError(400, "Só é possível consultar endereços públicos.")
  }

  const literalFamily = net.isIP(host)
  if (literalFamily) {
    if (isBlockedAddress(host)) { throw new HttpError(400, "Só é possível consultar endereços públicos.") }
    return { address: host, family: literalFamily }
  }

  let addresses
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true })
  } catch {
    throw new HttpError(502, "Não foi possível localizar o servidor do portal.")
  }
  if (!addresses.length || addresses.some((item) => isBlockedAddress(item.address))) {
    throw new HttpError(400, "O endereço informado não aponta somente para servidores públicos.")
  }
  return addresses[0]
}

function withTimeout (promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new HttpError(504, "O servidor do portal demorou demais para responder.")), timeoutMs)
    promise.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

function requestPage (url, resolvedAddress, timeoutMs) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80))
    const options = {
      protocol: url.protocol,
      hostname: normalizedHostname(url.hostname),
      port,
      method: "GET",
      path: url.pathname + url.search,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        "Accept-Encoding": "identity",
        Connection: "close"
      },
      lookup (host, lookupOptions, callback) {
        if (lookupOptions && lookupOptions.all) {
          callback(null, [{ address: resolvedAddress.address, family: resolvedAddress.family }])
          return
        }
        callback(null, resolvedAddress.address, resolvedAddress.family)
      }
    }

    const request = transport.request(url, options, (response) => {
      const statusCode = response.statusCode || 502
      const headers = response.headers
      if (statusCode >= 300 && statusCode < 400) {
        response.resume()
        resolve({ statusCode, headers, body: "" })
        return
      }
      if (statusCode < 200 || statusCode >= 300) {
        response.resume()
        resolve({ statusCode, headers, body: "" })
        return
      }

      const contentLength = Number(headers["content-length"] || 0)
      if (contentLength > MAX_RESPONSE_BYTES) {
        response.destroy()
        reject(new HttpError(502, "A página do portal é grande demais para ser processada."))
        return
      }

      const chunks = []
      let totalBytes = 0
      response.on("data", (chunk) => {
        totalBytes += chunk.length
        if (totalBytes > MAX_RESPONSE_BYTES) {
          response.destroy(new HttpError(502, "A página do portal é grande demais para ser processada."))
          return
        }
        chunks.push(chunk)
      })
      response.on("end", () => {
        resolve({ statusCode, headers, body: Buffer.concat(chunks).toString("utf8") })
      })
      response.on("error", reject)
    })

    const timer = setTimeout(() => request.destroy(new HttpError(504, "O servidor do portal demorou demais para responder.")), timeoutMs)
    request.on("close", () => clearTimeout(timer))
    request.setTimeout(timeoutMs, () => request.destroy(new HttpError(504, "O servidor do portal demorou demais para responder.")))
    request.on("error", reject)
    request.end()
  })
}

async function fetchPage (startUrl) {
  const deadline = Date.now() + REQUEST_TIMEOUT_MS
  let currentUrl = startUrl

  // Follow redirects hop by hop so every destination is validated before requesting it.
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) { throw new HttpError(504, "O servidor do portal demorou demais para responder.") }
    if (currentUrl.username || currentUrl.password) {
      throw new HttpError(400, "Links com credenciais embutidas não são aceitos.")
    }

    const expectedPort = currentUrl.protocol === "https:" ? 443 : 80
    if (currentUrl.port && Number(currentUrl.port) !== expectedPort) {
      throw new HttpError(400, "Só são aceitos links públicos nas portas padrão HTTP ou HTTPS.")
    }

    const address = await withTimeout(resolvePublicAddress(currentUrl.hostname), remaining)
    const response = await requestPage(currentUrl, address, Math.max(1, deadline - Date.now()))
    if (response.statusCode >= 300 && response.statusCode < 400) {
      const location = response.headers.location
      if (!location || redirects === MAX_REDIRECTS) {
        throw new HttpError(502, "O portal não concluiu o redirecionamento da página.")
      }
      currentUrl = new URL(location, currentUrl)
      if (currentUrl.protocol !== "http:" && currentUrl.protocol !== "https:") {
        throw new HttpError(400, "O portal redirecionou para um protocolo não permitido.")
      }
      continue
    }
    if (response.statusCode === 401 || response.statusCode === 403 || response.statusCode === 429) {
      throw new HttpError(502, `O portal limitou ou bloqueou a leitura automática (HTTP ${response.statusCode}).`)
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new HttpError(502, `O portal respondeu com HTTP ${response.statusCode}.`)
    }
    const encoding = String(response.headers["content-encoding"] || "").toLowerCase()
    if (encoding && encoding !== "identity") {
      throw new HttpError(502, "O portal retornou um formato de página que não pôde ser processado.")
    }
    const contentType = String(response.headers["content-type"] || "").toLowerCase()
    if (contentType && !/(?:text\/html|application\/xhtml\+xml|application\/xml)/.test(contentType)) {
      throw new HttpError(502, "O portal não retornou uma página HTML legível.")
    }
    return { html: response.body, source: currentUrl.href, finalUrl: currentUrl.href }
  }
  throw new HttpError(502, "Não foi possível acessar a página do portal.")
}

async function readDraftBody (request) {
  if (request.body !== undefined) {
    if (typeof request.body === "object" && request.body !== null && !Buffer.isBuffer(request.body)) {
      if (Buffer.byteLength(JSON.stringify(request.body)) > MAX_DRAFT_BODY_BYTES) {
        throw new HttpError(413, "Os dados enviados excedem o limite permitido.")
      }
      return request.body
    }
    if (typeof request.body === "string" || Buffer.isBuffer(request.body)) {
      const body = Buffer.isBuffer(request.body) ? request.body.toString("utf8") : request.body
      if (Buffer.byteLength(body) > MAX_DRAFT_BODY_BYTES) {
        throw new HttpError(413, "Os dados enviados excedem o limite permitido.")
      }
      try {
        return JSON.parse(body)
      } catch {
        throw new HttpError(400, "O corpo da requisição não contém JSON válido.")
      }
    }
  }

  const chunks = []
  let totalBytes = 0
  for await (const chunk of request) {
    totalBytes += chunk.length
    if (totalBytes > MAX_DRAFT_BODY_BYTES) {
      throw new HttpError(413, "Os dados enviados excedem o limite permitido.")
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new HttpError(400, "O corpo da requisição não contém JSON válido.")
  }
}

function draftInputFromBody (body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Envie os dados do borrador em formato JSON.")
  }
  const linkInput = typeof body.link === "string" ? body.link.trim().slice(0, FIELD_LIMITS.link) : ""
  const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_DRAFT_TEXT_LENGTH) : ""
  if (!linkInput && !text) {
    throw new HttpError(400, "Informe um link público ou cole o texto da vaga.")
  }

  let link = ""
  let linkWarning = ""
  if (linkInput) {
    try {
      const url = new URL(linkInput)
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username ||
        url.password
      ) {
        throw new Error("invalid link")
      }
      link = url.href
    } catch {
      linkWarning = "O link informado não é válido. O texto colado foi usado como respaldo."
    }
  }
  if (!link && !text) {
    throw new HttpError(400, "Informe um link público HTTP ou HTTPS válido ou cole o texto da vaga.")
  }
  return { link, linkWarning, text }
}

function sourceErrorStatus (error) {
  const message = String(error && error.message ? error.message : "")
  return ((error && error.statusCode === 504) || /demorou|timeout/i.test(message))
    ? "timeout"
    : "blocked"
}

function mergeDraftFields (primary, fallback) {
  const draft = { ...primary }
  let usedFallback = false
  Object.keys(draft).forEach((field) => {
    if (!draft[field] && fallback && fallback[field]) {
      draft[field] = fallback[field]
      usedFallback = true
    }
  })
  return { draft, usedFallback }
}

function draftResponse (draft, warnings, sourceStatus) {
  const missing = Object.keys(KEY_FIELD_LABELS).filter((field) => !draft[field])
  return {
    draft,
    missing,
    warnings: Array.from(new Set(warnings.filter(Boolean))),
    sourceStatus
  }
}

async function handleDraftPost (request, response) {
  if (!isAdminRequest(request)) {
    sendUnauthorized(response)
    return
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Requisição bloqueada por política de mesma origem." })
    return
  }

  try {
    const input = draftInputFromBody(await readDraftBody(request))
    const textDraft = input.text ? buildDraft(input.text, { source: input.link }) : null
    const warnings = []
    if (input.linkWarning) { warnings.push(input.linkWarning) }

    if (!input.link) {
      sendJson(response, 200, draftResponse(
        textDraft.draft,
        warnings.concat(textDraft.warnings),
        "text-only"
      ))
      return
    }

    let linkDraft
    try {
      const page = await fetchPage(new URL(input.link))
      linkDraft = buildDraft(extractPage(page.html, page.finalUrl), { source: page.finalUrl })
    } catch (error) {
      const status = sourceErrorStatus(error)
      const detail = error && error.message ? error.message : "Não foi possível ler o link."
      if (textDraft) {
        warnings.push(detail + " O texto colado foi usado como respaldo.")
        sendJson(response, 200, draftResponse(
          textDraft.draft,
          warnings.concat(textDraft.warnings),
          status
        ))
      } else {
        warnings.push(detail)
        sendJson(response, 200, draftResponse(
          buildDraft({}, { source: input.link }).draft,
          warnings,
          status
        ))
      }
      return
    }

    const merged = mergeDraftFields(linkDraft.draft, textDraft && textDraft.draft)
    const linkWarnings = linkDraft.warnings.concat(
      merged.usedFallback && textDraft ? textDraft.warnings : []
    )
    const missing = Object.keys(KEY_FIELD_LABELS).some((field) => !merged.draft[field])
    sendJson(response, 200, draftResponse(
      merged.draft,
      warnings.concat(linkWarnings),
      merged.usedFallback || missing ? "partial" : "ok"
    ))
  } catch (error) {
    sendJson(response, error.statusCode || 500, {
      error: error.message || "Não foi possível preparar o borrador da vaga."
    })
  }
}

function modelFromEmbeddedData (value) {
  const allowed = ["Remoto", "Híbrido", "Presencial"]
  const normalizeKnownModel = (candidate) => {
    const model = normalizeModel(valueText(candidate))
    return allowed.includes(model) ? model : ""
  }
  const explicitModel = (text) => {
    const match = String(text || "").match(
      /(?:modelo|modalidade|formato|regime de trabalho|workplace(?:\s+type)?|work\s+model)\s*[:\-–]\s*(remoto|remote|telecommute|h[ií]brido|hybrid|presencial|presential|on[\s_-]*site|onsite|home[\s_-]*office)\b/i
    )
    return match ? normalizeKnownModel(match[1]) : ""
  }
  if (typeof value === "string") { return explicitModel(value) }
  if (Array.isArray(value)) {
    for (const item of value) {
      const model = modelFromEmbeddedData(item)
      if (model) { return model }
    }
    return ""
  }
  if (!value || typeof value !== "object") { return "" }
  const entries = Object.entries(value)
  for (const [key, nested] of entries) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, "")
    if (/^(?:joblocationtype|workplacetype|workplacemode|workmodel|workplace|workstyle|modality|modalidade|modelo|model)$/.test(normalizedKey)) {
      const model = normalizeKnownModel(nested)
      if (model) { return model }
    }
  }
  for (const [, nested] of entries) {
    const model = modelFromEmbeddedData(nested)
    if (model) { return model }
  }
  return ""
}

function extractPage (html, source) {
  const result = {
    title: "",
    company: "",
    city: "",
    model: "",
    salary: "",
    contractType: "",
    schedule: "",
    activities: "",
    benefits: "",
    requirements: "",
    source
  }
  const postings = []
  let embeddedModel = ""
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
  let scriptMatch
  while ((scriptMatch = scriptPattern.exec(html))) {
    try {
      const data = JSON.parse(scriptMatch[2])
      const attributes = scriptMatch[1]
      const isJsonLd = /\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)/i.test(attributes)
      const isEmbeddedJson = /\btype\s*=\s*(?:"application\/json"|'application\/json'|application\/json)|\bid\s*=\s*(?:"__NEXT_DATA__"|'__NEXT_DATA__'|__NEXT_DATA__)/i.test(attributes)
      if (isJsonLd) {
        collectJobPostings(data, postings)
      }
      if (!embeddedModel && isEmbeddedJson) { embeddedModel = modelFromEmbeddedData(data) }
    } catch {
      // Other structured data and visible text are still parsed below.
    }
  }
  const job = selectBestJobPosting(postings)
  const jobDescription = job ? cleanPageText(job.description) : ""
  if (job) {
    const jobTitle = valueText(job.title) || valueText(job.name)
    result.title = jobTitle
    result.company = valueText(job.hiringOrganization && (job.hiringOrganization.name || job.hiringOrganization)) ||
      valueText(job.company || job.employer)
    result.city = locationText(job.jobLocation || job.applicantLocationRequirements)
    result.model = modelFromEmbeddedData(job)
    result.salary = salaryText(job.baseSalary || job.estimatedSalary)
    result.contractType = normalizeContractType(valueText(job.employmentType))
    result.schedule = valueText(job.workHours)
    result.activities = valueText(job.responsibilities) ||
      labeledSection(jobDescription, "activities")
    result.benefits = valueText(job.jobBenefits) || labeledSection(jobDescription, "benefits")
    result.requirements = [
      job.qualifications, job.skills, job.educationRequirements, job.experienceRequirements
    ].map(valueText).filter(Boolean).join("; ") || labeledSection(jobDescription, "requirements")
  }

  const meta = extractMetaTags(html)
  const pageTitleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)
  const titleMeta = meta["job:title"] || meta["og:title"] || meta["twitter:title"] ||
    microdataValue(html, ["title", "name"]) ||
    (pageTitleMatch && cleanText(pageTitleMatch[1])) || ""
  const htmlCandidates = extractHtmlCandidates(html)
  if (!titleIsUsable(result.title)) {
    const titleCandidate = [titleMeta].concat(htmlCandidates.headings)
      .find((candidate) => titleIsUsable(candidate))
    if (titleCandidate) { result.title = cleanText(titleCandidate) }
  }

  const metaFields = {
    "job:company": "company",
    company: "company",
    "job:location": "city",
    location: "city",
    "og:locality": "city",
    "job:location_type": "model",
    "job:workplace_type": "model",
    "job:modality": "model",
    "job:workstyle": "model",
    workstyle: "model",
    workplace_type: "model",
    workplacetype: "model",
    workmodel: "model",
    modality: "model",
    modalidade: "model",
    modelo: "model",
    "job:salary": "salary",
    salary: "salary",
    "job:employment_type": "contractType",
    employmenttype: "contractType",
    "job:work_hours": "schedule",
    workhours: "schedule",
    "job:responsibilities": "activities",
    responsibilities: "activities",
    "job:benefits": "benefits",
    benefits: "benefits",
    "job:qualifications": "requirements",
    qualifications: "requirements"
  }
  Object.keys(metaFields).forEach((key) => {
    const field = metaFields[key]
    if (!result[field] && meta[key]) {
      result[field] = field === "model" ? normalizeModel(meta[key]) : cleanText(meta[key])
    }
  })

  const microFields = {
    company: ["hiringOrganization", "company", "organization"],
    city: ["jobLocation", "addressLocality", "location"],
    model: ["jobLocationType", "workplaceType", "workplaceMode", "workModel", "workstyle", "modality", "modalidade", "modelo"],
    salary: ["baseSalary", "salary"],
    contractType: ["employmentType"],
    schedule: ["workHours"],
    activities: ["responsibilities"],
    benefits: ["jobBenefits", "benefits"],
    requirements: ["qualifications", "requirements", "skills"]
  }
  Object.keys(microFields).forEach((field) => {
    if (!result[field]) {
      result[field] = cleanText(microdataValue(html, microFields[field]))
    }
  })

  const description = [
    meta.description,
    meta["og:description"],
    meta["twitter:description"],
    microdataValue(html, ["description"])
  ].filter(Boolean).map(cleanPageText).join("\n")
  const visible = cleanPageText(html)
  const text = `${description}\n${htmlCandidates.contentText}\n${visible}`

  Object.keys(FIELD_LABELS).forEach((field) => {
    if (!result[field]) { result[field] = labeledSection(text, field) }
  })
  if (!result.company && result.title) {
    const titleParts = result.title.split(/\s+[|–—-]\s+/).map((part) => part.trim()).filter(Boolean)
    const companyCandidate = titleParts.slice(1).join(" - ")
      .replace(/\s*[|–—-]\s*(?:Catho|Indeed|Gupy|InfoJobs|Infojobs|LinkedIn|Trabalha Brasil|Vagas\.com|Empregos\.com\.br|Google Jobs|Glassdoor|SINE|BNE).*$/i, "")
      .trim()
    if (titleParts.length > 1 && titleIsUsable(titleParts[0]) &&
        !findCityInText(companyCandidate) && !isTokenLike(companyCandidate) &&
        !/^(?:catho|indeed|gupy|infojobs|linkedin|trabalha\s*brasil|vagas\.com|empregos\.com\.br|google(?: jobs)?|glassdoor|instagram|sine|bne)$/i.test(companyCandidate)) {
      result.company = companyCandidate
    }
  }
  if (!result.activities) {
    const activityItems = (htmlCandidates.paragraphs.length
      ? htmlCandidates.paragraphs
      : htmlCandidates.items).filter((item) =>
      !Object.values(FIELD_LABELS).some((label) => label.test(item)) &&
        !/\b(?:benef[ií]cios?|requisitos|qualifica[cç][oõ]es|sal[aá]rio|R\$|vale[- ]refei[cç][aã]o|plano de sa[uú]de)\b/i.test(item))
    result.activities = labeledSection(htmlCandidates.contentText, "activities") ||
      labeledSection(jobDescription, "activities") ||
      cleanSectionText(jobDescription) ||
      cleanSectionText(description) ||
      cleanSectionText(activityItems.slice(0, 8).join("; "))
  }
  if (!result.benefits) {
    result.benefits = findItems(htmlCandidates.items,
      /\b(?:benef[ií]cios?|vale[- ](?:refei[cç][aã]o|alimenta[cç][aã]o|transporte)|plano de sa[uú]de|assist[eê]ncia m[eé]dica|seguro de vida|comiss[aã]o|b[oô]nus|aux[ií]lio)\b/i)
  }
  if (!result.requirements) {
    result.requirements = findItems(htmlCandidates.items,
      /\b(?:requisitos?|qualifica[cç][oõ]es?|experi[eê]ncia|ensino (?:m[eé]dio|superior)|CNH|disponibilidade|conhecimento)\b/i)
  }
  if (!result.model) {
    result.model = embeddedModel
  }
  if (!result.model) {
    const labeledModel = labeledSection(text, "model")
    const modelMatch = text.match(/\b(remoto|remote|telecommute|híbrido|hibrido|hybrid|presencial|presential|on[\s_-]*site|onsite|home[\s_-]*office)\b/i)
    const modelCandidate = labeledModel || (modelMatch && modelMatch[1])
    if (modelCandidate) { result.model = normalizeModel(modelCandidate) }
  }
  const salaryFromText = extractSalaryFromText(text)
  if (salaryFromText && (!result.salary || !/\d/.test(result.salary))) {
    result.salary = salaryFromText
  }
  if (!result.contractType) {
    result.contractType = normalizeContractType((text.match(/\b(?:CLT|efetivo|aut[oô]nomo|aut[oô]noma|temporário|estágio|PJ|diarista|full.?time|part.?time)\b/i) || [""])[0])
  } else {
    result.contractType = normalizeContractType(result.contractType)
  }
  if (!result.schedule) {
    const scheduleMatch = text.match(/(?:horário|turno|jornada)\s*[:-]?\s*([^.;\n]+)/i)
    result.schedule = scheduleMatch ? normalizeSchedule(scheduleMatch[0]) : ""
  }
  result.schedule = normalizeSchedule(result.schedule)
  if (!result.city) {
    const cityMatch = text.match(/(?:cidade|local|localidade)\s*[:\-–]\s*([^.\n;]+)/i)
    if (cityMatch) { result.city = cityMatch[1].trim() }
  }
  const cityFromText = findCityInText(jobDescription) ||
    findCityInText(description) ||
    findCityInText(htmlCandidates.contentText)
  if (cityFromText && (!result.city || isStateOnlyLocation(result.city))) { result.city = cityFromText }
  const linkDetails = extractLinkDetails(source)
  if (!result.company && linkDetails.company) { result.company = linkDetails.company }
  if (!result.city && linkDetails.city) { result.city = linkDetails.city }
  result.city = normalizeCityValue(result.city)
  result.model = normalizeModel(result.model)
  result.benefits = cleanBenefitsText(result.benefits)
  result.requirements = removeDuplicateRequirementText(result.requirements, result.activities, result.benefits)

  result.title = cleanJobTitle(result.title)
  if (!titleIsUsable(result.title)) { result.title = "" }

  for (const field of ["title", "company", "city", "model", "salary", "contractType", "schedule", "activities", "benefits", "requirements"]) {
    const value = cleanText(result[field])
    result[field] = isTokenLike(value)
      ? ""
      : value.slice(0, field === "activities" || field === "requirements" || field === "benefits" ? 5000 : 500)
  }
  result.descriptionText = cleanSectionText(htmlCandidates.contentText || description).slice(0, 5000)
  result.source = source
  return result
}

function sendJson (response, statusCode, payload) {
  response.statusCode = statusCode
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  response.end(JSON.stringify(payload))
}

async function handler (request, response) {
  if (request.method === "POST") {
    await handleDraftPost(request, response)
    return
  }
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET, POST")
    sendJson(response, 405, { error: "Este endpoint aceita somente GET e POST." })
    return
  }

  let targetUrl
  try {
    const requestUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`)
    const rawUrl = requestUrl.searchParams.get("url")
    if (!rawUrl || rawUrl.length > 2048) {
      sendJson(response, 400, { error: "Informe um link público de vaga válido no parâmetro url." })
      return
    }
    targetUrl = new URL(rawUrl)
    if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") {
      sendJson(response, 400, { error: "O link da vaga precisa começar com http:// ou https://." })
      return
    }
    if (targetUrl.username || targetUrl.password) {
      sendJson(response, 400, { error: "Links com credenciais embutidas não são aceitos." })
      return
    }
  } catch {
    sendJson(response, 400, { error: "O link da vaga informado não é válido." })
    return
  }

  try {
    const page = await fetchPage(targetUrl)
    const data = extractPage(page.html, page.finalUrl)
    data.finalUrl = page.finalUrl
    sendJson(response, 200, data)
  } catch (error) {
    const statusCode = error.statusCode || 502
    sendJson(response, statusCode, {
      error: error.message || "Não foi possível ler a página do portal.",
      source: targetUrl.href
    })
  }
}

module.exports = handler
module.exports.extractPage = extractPage
module.exports.sourceErrorStatus = sourceErrorStatus
module.exports.mergeDraftFields = mergeDraftFields
