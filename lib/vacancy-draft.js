"use strict"

const { formatSalary } = require("./format")

const DEFAULT_EXPIRES_IN_DAYS = 15
const ALLOWED_EXPIRES_IN_DAYS = [15, 30]
const KEY_FIELD_LABELS = {
  role: "Cargo",
  company: "Empresa",
  city: "Cidade",
  salary: "Salário",
  contractType: "Tipo de contratação",
  link: "Link da vaga"
}
const FIELD_LIMITS = {
  role: 160,
  company: 160,
  city: 120,
  salary: 120,
  contractType: 100,
  link: 2048,
  model: 100,
  schedule: 200,
  activities: 2000,
  benefits: 1000,
  requirements: 1000,
  source: 2048
}

const CITY_NAMES = [
  "aparecida de goiania", "goiania", "anapolis",
  "caxias do sul", "porto alegre", "santa maria", "novo hamburgo", "sao leopoldo",
  "rio grande", "passo fundo", "bento goncalves", "santa cruz do sul", "cachoeirinha",
  "alvorada", "gravatai", "canoas", "pelotas", "erechim", "lajeado", "ijui", "bage",
  "farroupilha", "sapiranga", "esteio", "santa rosa", "uruguaiana", "cruz alta",
  "carazinho", "vacaria", "tramandai", "torres", "sao borja", "venancio aires",
  "guaiba", "estancia velha", "campo bom", "taquara", "cachoeira do sul", "santo angelo",
  "frederico westphalen", "sao jose do norte", "sao gabriel", "tres passos", "marau",
  "capao da canoa", "charqueadas"
]

const CITY_DISPLAY = {
  "aparecida de goiania": "Aparecida de Goiânia",
  goiania: "Goiânia",
  anapolis: "Anápolis",
  "sao leopoldo": "São Leopoldo",
  "bento goncalves": "Bento Gonçalves",
  gravatai: "Gravataí",
  ijui: "Ijuí",
  bage: "Bagé",
  tramandai: "Tramandaí",
  "sao borja": "São Borja",
  "venancio aires": "Venâncio Aires",
  guaiba: "Guaíba",
  "estancia velha": "Estância Velha",
  "santo angelo": "Santo Ângelo",
  "sao jose do norte": "São José do Norte",
  "sao gabriel": "São Gabriel",
  "tres passos": "Três Passos",
  "capao da canoa": "Capão da Canoa"
}

const PORTAL_NAMES = [
  "Catho", "Indeed", "Gupy", "InfoJobs", "Infojobs", "LinkedIn", "Trabalha Brasil",
  "TrabalhaBrasil", "Vagas\\.com", "Vagas.com.br", "Empregos\\.com\\.br",
  "Empregos.com.br", "Google Jobs", "Glassdoor", "Jooble", "SINE", "BNE", "X-Vagas"
].join("|")

function decodeEntities (value) {
  const named = {
    aacute: "á",
    acirc: "â",
    agrave: "à",
    atilde: "ã",
    auml: "ä",
    ccedil: "ç",
    eacute: "é",
    ecirc: "ê",
    egrave: "è",
    euml: "ë",
    iacute: "í",
    icirc: "î",
    igrave: "ì",
    iuml: "ï",
    ntilde: "ñ",
    oacute: "ó",
    ocirc: "ô",
    ograve: "ò",
    otilde: "õ",
    ouml: "ö",
    uacute: "ú",
    ucirc: "û",
    ugrave: "ù",
    uuml: "ü",
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: "\"",
    ndash: "–",
    mdash: "—",
    rsquo: "’",
    lsquo: "‘",
    rdquo: "”",
    ldquo: "“"
  }
  return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const hex = entity[1].toLowerCase() === "x"
      const codePoint = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
      try {
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match
      } catch {
        return match
      }
    }
    const decoded = named[entity.toLowerCase()]
    if (!decoded) { return match }
    return /^[A-Z]/.test(entity) ? decoded.toUpperCase() : decoded
  })
}

function cleanText (value) {
  return decodeEntities(String(value || "")
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/ul|\/ol|\/section|\/article|\/dt|\/dd|\/tr|\/td|\/th)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " "))
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function cleanPageText (html) {
  const chromeClass = /<(?:div|section|ul|ol)\b(?=[^>]*\b(?:class|id)\s*=\s*["'][^"']*(?:navigation|nav(?:igation|bar)?|menu|footer|login|register|sign-?in|sign-?up|cookie|modal|breadcrumb|toolbar)[^"']*["'])[^>]*>[\s\S]*?<\/(?:div|section|ul|ol)\s*>/gi
  const withoutChrome = String(html || "")
    .replace(/<(head|title|script|style|noscript|svg|iframe|nav|footer|aside|form|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(?:input|select|textarea|option)\b[^>]*\/?>/gi, " ")
    .replace(chromeClass, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/ul|\/ol|\/section|\/article|\/dt|\/dd|\/tr|\/td|\/th)\b[^>]*>/gi, "\n")
  return cleanText(withoutChrome)
    .split(/\n/)
    .map((line) => line
      .replace(/\b(?:faça login|faca login|entrar na sua conta|cadastre-se|criar (?:uma )?conta|login|log in|sign in|sign up|register)\b[^|·•]*/gi, " ")
      .trim())
    .filter((line) => line && !/^(?:início|inicio|home|buscar vagas|sobre nós|sobre nos|ajuda|menu)$/i.test(line))
    .join("\n")
}

function cleanSectionText (value) {
  return cleanText(value)
    .replace(/\b(?:candidate-se|candidatar-se|inscreva-se|aplique agora|apply now|veja mais vagas|criar conta|entrar na sua conta|faça login|faca login|cadastre-se|login|register|sign in|sign up)\b[\s\S]*$/i, "")
    .replace(/[\s,;:|•–—-]+$/g, "")
    .replace(/\s+(?:e|ou|de|da|do|das|dos|para|com|por|que|a|o|as|os)$/i, "")
    .trim()
}

function cleanBenefitsText (value) {
  const lines = cleanText(value).split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/:\s*$/.test(line))
  return cleanSectionText(lines.join("; "))
}

function extractHtmlCandidates (html) {
  const headings = []
  const headingPattern = /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]\s*>/gi
  let headingMatch
  while ((headingMatch = headingPattern.exec(html))) {
    const heading = cleanText(headingMatch[1])
    if (heading && !isTokenLike(heading)) { headings.push(heading) }
  }

  const containers = []
  const containerPattern = /<(main|article)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
  let containerMatch
  while ((containerMatch = containerPattern.exec(html))) { containers.push(containerMatch[0]) }
  const contentHtml = containers.length ? containers.join("\n") : html
  const contentText = cleanPageText(contentHtml)
  const items = []
  const paragraphs = []
  const itemPattern = /<(p|li)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi
  let itemMatch
  while ((itemMatch = itemPattern.exec(contentHtml))) {
    const rawItem = cleanText(itemMatch[2])
    if (/:\s*$/.test(rawItem)) { continue }
    const item = cleanSectionText(rawItem)
    if (item.length >= 4 && !isTokenLike(item) && !isErrorTitle(item)) {
      items.push(item)
      if (itemMatch[1].toLowerCase() === "p") { paragraphs.push(item) }
    }
  }
  return { headings, contentText, items, paragraphs }
}

function findItems (items, pattern) {
  return items.filter((item) => pattern.test(item)).slice(0, 8).join("; ")
}

function removeDuplicateRequirementText (requirements, activities, benefits) {
  const normalize = (value) => String(value || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
  const existing = new Set([normalize(activities), normalize(benefits)].filter(Boolean))
  const requirement = normalize(requirements)
  if (!requirement || existing.has(requirement)) { return "" }
  const parts = String(requirements).split(/[;\n]+/).map((part) => part.trim())
    .filter((part) => part && !existing.has(normalize(part)))
  return parts.join("; ")
}

function extractSalaryFromText (text) {
  const labeled = labeledSection(text, "salary")
  if (/R\$\s*[\d.]+|a combinar|sal[aá]rio compat[ií]vel|negoci[aá]vel/i.test(labeled)) { return labeled }
  const value = String(text || "").match(/(?:a partir de\s+|sal[aá]rio(?:\s+de)?\s*)?R\$\s*[\d.]+(?:,\d{2})?(?:\s*(?:a|até|–|—|-)\s*(?:R\$\s*)?[\d.]+(?:,\d{2})?)?/i)
  return value ? value[0].trim() : ""
}

function isPlausibleSchedule (value) {
  const normalized = cleanText(value).toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
  if (!normalized) { return false }
  if (/\b(?:horario\s+comercial|horario\s+(?:flexivel|variavel|a combinar)|flexibilidade\s+de\s+horarios?|diurno|noturno)\b/.test(normalized) ||
      /\bflexivel\s+conforme\s+(?:a\s+)?(?:demanda|necessidade)\b/.test(normalized) ||
      /\bconforme\s+(?:a\s+)?(?:demanda|necessidade)(?:\s+de\s+(?:visitas|atendimento))?\b/.test(normalized) ||
      /\bturno(?:\s+(?:da|de|do)\s+)?(?:manha|tarde|noite|madrugada)\b/.test(normalized) ||
      /\b\d{1,2}\s*x\s*\d{1,2}\b/.test(normalized) ||
      /\bescala\s+(?:de\s+)?(?:trabalho|revezamento|rotativa|alternada|flexivel|a\s+combinar)\b/.test(normalized) ||
      /\b(?:segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado|domingo|seg|ter|qua|qui|sex|sab|dom)\s+(?:a|ate|[-–—])\s*(?:segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado|domingo|seg|ter|qua|qui|sex|sab|dom)\b/.test(normalized)) {
    return true
  }

  const ranges = /\b(?:das?\s*)?((?:[01]?\d|2[0-3])(?::[0-5]\d|h(?:[0-5]\d)?)?)\s*(?:as|[-–—])\s*((?:[01]?\d|2[0-3])(?::[0-5]\d|h(?:[0-5]\d)?)?)\b/gi
  let match
  while ((match = ranges.exec(normalized))) {
    if (/[h:]/i.test(match[1]) || /[h:]/i.test(match[2]) ||
        (match[1].length === 2 && match[2].length === 2)) { return true }
  }
  return false
}

function normalizeSchedule (value) {
  const cleaned = cleanText(value).replace(/\s+/g, " ")
  if (!cleaned || cleaned.length > 180) { return "" }
  if (/^hor[aá]rio\s+(?:comercial|flex[ií]vel|vari[aá]vel|a\s+combinar)\b/i.test(cleaned) &&
      isPlausibleSchedule(cleaned)) { return cleaned }
  const withoutLabel = cleaned.replace(/^(?:hor[aá]rio(?:\s+de\s+trabalho)?(?:\s*\/\s*turno)?|turno|jornada|work\s*hours)\s*[:\-–]?\s*/i, "")
  if (/^(?:hor[aá]rio(?:\s+de\s+trabalho)?|work\s*hours)\s*[:\-–]\s*/i.test(cleaned) &&
      isPlausibleSchedule(withoutLabel)) { return withoutLabel }
  if (isPlausibleSchedule(withoutLabel)) { return withoutLabel }
  if (isPlausibleSchedule(cleaned)) { return cleaned }
  return ""
}

function parseAttributes (tag) {
  const attributes = {}
  const content = tag.replace(/^<\s*[\w:-]+/, "").replace(/\/?>$/, "")
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  let match
  while ((match = pattern.exec(content))) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] || match[3] || match[4] || "")
  }
  return attributes
}

function extractMetaTags (html) {
  const meta = {}
  const pattern = /<meta\b[^>]*>/gi
  let match
  while ((match = pattern.exec(html))) {
    const attributes = parseAttributes(match[0])
    const content = attributes.content
    if (!content) { continue }
    const keys = [attributes.property, attributes.name, attributes.itemprop]
    keys.forEach((key) => {
      const normalized = String(key || "").trim().toLowerCase()
      if (normalized && !(normalized in meta)) { meta[normalized] = content }
    })
  }
  return meta
}

function microdataValue (html, properties) {
  for (const property of properties) {
    const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const metaPattern = new RegExp(`<meta\\b[^>]*\\bitemprop\\s*=\\s*["']${escaped}["'][^>]*>`, "gi")
    let match
    while ((match = metaPattern.exec(html))) {
      const attributes = parseAttributes(match[0])
      if (attributes.content) { return attributes.content }
    }
    const elementPattern = new RegExp(
      `<([a-z][a-z0-9]*)\\b[^>]*\\bitemprop\\s*=\\s*["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/\\1\\s*>`,
      "gi"
    )
    while ((match = elementPattern.exec(html))) {
      const text = cleanText(match[2])
      if (text) { return text }
    }
  }
  return ""
}

function cleanJobTitle (value) {
  let title = cleanDraftField(value, FIELD_LIMITS.role)
  title = title
    .replace(new RegExp(`\\s*[|–—-]\\s*(?:${PORTAL_NAMES})(?:\\s*[|–—-].*)?$`, "i"), "")
    .replace(/^\s*(?:vagas?\s+de\s+emprego|empregos?)(?:\s+em\s+[^|–—-]+)?\s*[|–—-]\s*/i, "")
    .trim()
  return title
}

function jobPostingScore (job) {
  if (!job || typeof job !== "object") { return -1 }
  const fields = [
    "title", "hiringOrganization", "jobLocation", "baseSalary", "estimatedSalary",
    "employmentType", "description", "jobBenefits", "qualifications", "skills",
    "educationRequirements", "experienceRequirements", "responsibilities", "workHours",
    "jobLocationType", "applicantLocationRequirements"
  ]
  return fields.reduce((score, field) => score + (job[field] ? 1 : 0), 0)
}

function selectBestJobPosting (postings) {
  if (!Array.isArray(postings) || !postings.length) { return null }
  let best = postings[0]
  postings.forEach((job) => {
    if (jobPostingScore(job) > jobPostingScore(best)) { best = job }
  })
  return best
}

function readableSlug (value) {
  let decoded = String(value || "")
  try {
    decoded = decodeURIComponent(decoded)
  } catch {
    decoded = decoded.replace(/%20/gi, " ")
  }
  return decoded
    .replace(/\+/g, " ")
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function titleCaseSlug (value) {
  return String(value || "").split(" ").filter(Boolean).map((word, index) => {
    const lower = word.toLowerCase()
    return index > 0 && ["da", "de", "do", "das", "dos", "e"].includes(lower)
      ? lower
      : lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1)
  }).join(" ")
}

function extractLinkDetails (value) {
  const result = { role: "", company: "", city: "" }
  let url
  try {
    url = new URL(String(value || ""))
  } catch {
    return result
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") { return result }

  const params = url.searchParams
  const roleParam = params.get("cargo") || params.get("title") || params.get("job") ||
    params.get("role") || params.get("q") || params.get("query") || params.get("jobTitle")
  const cityParam = params.get("cidade") || params.get("city") || params.get("location") ||
    params.get("local") || params.get("l")
  if (roleParam) {
    const role = cleanJobTitle(titleCaseSlug(readableSlug(roleParam)))
    if (titleIsUsable(role)) { result.role = role }
  }
  if (cityParam) {
    result.city = normalizeCityValue(readableSlug(cityParam))
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "")
  const generic = /^(?:vaga|vagas|emprego|empregos|job|jobs|career|careers|oportunidade|oportunidades|rs|br|p|viewjob|view|search|vagas[\s-]+de[\s-]+emprego|empresas?|company|companies|sobre|share|post|posts|reel|reels|stories)$/i
  const segments = url.pathname.split("/").filter(Boolean)
  const usable = segments.filter((segment) => {
    return !/^\d+$/.test(segment) && !isTokenLike(segment) && !generic.test(readableSlug(segment))
  })

  if (/(?:^|\.)gupy\.io$/i.test(host) && usable.length) {
    const company = cleanJobTitle(titleCaseSlug(readableSlug(usable[0])))
    if (titleIsUsable(company) && !findCityInText(company)) {
      result.company = company
    }
    usable.shift()
  }

  const slug = readableSlug(usable.join(" "))
  if (!slug) { return result }

  const cityInSlug = findCityInText(slug)
  if (cityInSlug && !result.city) { result.city = cityInSlug }
  let roleSlug = slug
  if (cityInSlug) {
    const citySlug = readableSlug(cityInSlug.replace(/\s*-\s*[A-Z]{2}$/i, "")).toLowerCase()
    const cityAt = roleSlug.toLowerCase().lastIndexOf(citySlug)
    if (cityAt >= 0) { roleSlug = readableSlug(roleSlug.slice(0, cityAt)) }
  }
  roleSlug = roleSlug.replace(/\b(?:vagas?|empregos?)\b/gi, " ").replace(/\s+/g, " ").trim()
  if (!result.role && roleSlug) {
    const role = cleanJobTitle(titleCaseSlug(roleSlug))
    if (titleIsUsable(role)) { result.role = role }
  }
  return result
}

function isErrorTitle (value) {
  const title = String(value || "").trim()
  return !title || /\b(?:401|403|404|500)\b/i.test(title) ||
    /access\s*denied|google\s*search|just\s+a\s+moment|redirecting|page\s+not\s+found|forbidden|captcha|cloudflare|temporarily\s+unavailable/i.test(title) ||
    /^(?:error|an?\s+error\s+occurred|something\s+went\s+wrong)(?:\b.*)?$/i.test(title)
}

function isTokenLike (value) {
  const text = String(value || "").trim()
  if (!text) { return false }
  if (/^[a-z0-9_-]{24,}$/i.test(text) && /[a-z]/.test(text) && /[A-Z]/.test(text)) { return true }
  const compact = text.replace(/[^a-z0-9]/gi, "")
  const digitCount = (compact.match(/\d/g) || []).length
  if (/^[a-z0-9]{16,}$/i.test(text) && /[a-z]/.test(text) && /[A-Z]/.test(text) && digitCount >= 2) { return true }
  const words = text.match(/[a-zÀ-ÿ]+/gi) || []
  return words.some((word) => {
    const normalized = word.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    const vowelRatio = (normalized.match(/[aeiou]/g) || []).length / normalized.length
    return (normalized.length >= 20 && vowelRatio < 0.31) ||
      (normalized.length >= 28 && vowelRatio < 0.38) ||
      normalized.length >= 36
  })
}

function isJobPosting (value) {
  const type = value && value["@type"]
  return (Array.isArray(type) ? type : [type]).some((item) => String(item || "").toLowerCase() === "jobposting")
}

function collectJobPostings (value, results) {
  if (!value) { return }
  if (Array.isArray(value)) {
    value.forEach((item) => collectJobPostings(item, results))
    return
  }
  if (typeof value !== "object") { return }
  if (isJobPosting(value)) { results.push(value) }
  Object.keys(value).forEach((key) => {
    if (key !== "@context") { collectJobPostings(value[key], results) }
  })
}

function valueText (value) {
  if (value == null) { return "" }
  if (typeof value === "string" || typeof value === "number") { return cleanText(String(value)) }
  if (Array.isArray(value)) { return value.map(valueText).filter(Boolean).join("; ") }
  if (typeof value === "object") {
    return valueText(value.name || value.value || value.text || "")
  }
  return ""
}

function locationText (jobLocation) {
  const locations = Array.isArray(jobLocation) ? jobLocation : [jobLocation]
  for (const location of locations) {
    const address = location && (location.address || location)
    if (!address) { continue }
    if (typeof address === "string") { return cleanText(address) }
    const country = valueText(address.addressCountry)
    return [
      valueText(address.addressLocality),
      valueText(address.addressRegion),
      /^(?:br|brasil|brazil)$/i.test(country) ? "" : country
    ].filter(Boolean).join(" - ")
  }
  return ""
}

function salaryText (salary) {
  if (!salary) { return "" }
  if (typeof salary === "string" || typeof salary === "number") { return valueText(salary) }
  const currency = /^brl$/i.test(salary.currency || "") ? "R$" : (salary.currency || "R$")
  const value = salary.value
  if (value && typeof value === "object") {
    const low = value.minValue || value.value
    const high = value.maxValue
    const units = { HOUR: "hora", DAY: "dia", WEEK: "semana", MONTH: "mês", YEAR: "ano" }
    const unit = value.unitText
      ? " / " + (units[String(value.unitText).toUpperCase()] || String(value.unitText).toLowerCase())
      : ""
    if (low && high) { return `${currency} ${low} a ${high}${unit}` }
    if (low) { return `${currency} ${low}${unit}` }
    if (high) { return `${currency} ${high}${unit}` }
  }
  return value == null ? "" : `${currency} ${value}`
}

const FIELD_LABELS = {
  role: /^(?:cargo|vaga|título|titulo|posição|posicao)\s*[:\-–]?\s*(.*)$/i,
  company: /^(?:empresa|contratante|hiring organization)\s*[:\-–]?\s*(.*)$/i,
  city: /^(?:cidade|local|localidade|localização|localizacao)\s*[:\-–]?\s*(.*)$/i,
  model: /^(?:modelo|modalidade|formato|regime de trabalho|workplace|work model|workplace type)\s*[:\-–]?\s*(.*)$/i,
  salary: /^(?:salário|salario|faixa salarial|remuneração|remuneracao)\s*[:\-–]?\s*(.*)$/i,
  contractType: /^(?:tipo(?:\s+de\s+(?:contratação|contrato))?|regime|contratação|contratacao)\s*[:\-–]?\s*(.*)$/i,
  schedule: /^(?:horário(?:\s+de\s+trabalho)?(?:\s*\/\s*turno)?|horario(?:\s+de\s+trabalho)?(?:\s*\/\s*turno)?|turno|jornada|work hours)\s*[:\-–]?\s*(.*)$/i,
  activities: /^(?:atividades|responsabilidades|o que vai fazer|o que você fará|o que voce fara|principais atividades|descrição da vaga|descricao da vaga|descrição da oportunidade|descricao da oportunidade|job description)\s*[:\-–]?\s*(.*)$/i,
  benefits: /^(?:benef[ií]cios?(?:(?:\s+(?:e\s+vantagens|que\s+fazem\s+a\s+diferen[cç]a))|(?:\s+[^:]{1,60}:))?|o que voc[eê] recebe|o que oferecemos|benefits|job benefits)\s*[:\-–]?\s*(.*)$/i,
  requirements: /^(?:requisitos|pr[eé]-requisitos|qualifica[cç][oõ]es|o que precisa|o que buscamos|perfil(?:\s+desejado)?|perfil\s+[^:]{1,40}:|requirements|qualifications)\??\s*[:\-–]?\s*(.*)$/i
}

function labeledSection (text, field) {
  const lines = String(text || "").split(/\r?\n/).map((line) => line.replace(/^\s*[•✔✅\-–—]+\s*/, "").trim())
  const pattern = FIELD_LABELS[field]
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(pattern)
    if (!match) { continue }
    const values = match[1] && !(field === "benefits" && /:\s*$/.test(match[1]))
      ? [match[1].trim()]
      : []
    const multiLine = ["activities", "benefits", "requirements"].includes(field)
    if (!multiLine && values.length) {
      return field === "schedule" ? normalizeSchedule(lines[index]) : values[0]
    }
    for (let next = index + 1; next < lines.length; next += 1) {
      if (/^(?:como se candidatar|candidate-se|candidatar-se|inscreva-se|aplique agora|apply now|sobre a empresa|etapas do processo|mais informa[cç][oõ]es|cadastre-se|fa[cç]a login|entrar na sua conta)\b/i.test(lines[next])) { break }
      if (field === "benefits" && /:\s*$/.test(lines[next]) &&
          !Object.values(FIELD_LABELS).some((label) => label.test(lines[next]))) { continue }
      const sameField = lines[next].match(pattern)
      if (sameField) {
        if (field === "schedule" && sameField[1]) { values.push(lines[next]) }
        if (multiLine && field !== "schedule" && sameField[1] && !(field === "benefits" && /:\s*$/.test(sameField[1]))) {
          values.push(sameField[1].trim())
        }
        if (multiLine && field !== "schedule") { continue }
        break
      }
      if (Object.values(FIELD_LABELS).some((label) => label.test(lines[next]))) { break }
      if (lines[next]) { values.push(lines[next]) }
    }
    const section = cleanSectionText(values.join("; "))
    return field === "schedule"
      ? normalizeSchedule([lines[index], section].filter(Boolean).join(" "))
      : section
  }
  return ""
}

function findCityInText (text) {
  const normalized = String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  const locationLabel = /(?:^|\n)\s*(?:cidade|localidade|localizacao|local)\s*[:\-–]\s*([^\n.;]+)/im
  const labeledLocation = normalized.match(locationLabel)
  const searchText = labeledLocation ? labeledLocation[1] : normalized
  const matches = []
  CITY_NAMES.forEach((city) => {
    const escaped = city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")
    const pattern = city === "rio grande"
      ? new RegExp(`\\b${escaped}\\b(?!\\s+do\\s+(?:sul|norte)\\b)`, "g")
      : new RegExp(`\\b${escaped}\\b`, "g")
    const match = pattern.exec(searchText)
    if (match) { matches.push({ city, index: match.index, length: match[0].length }) }
  })
  matches.sort((left, right) => left.index - right.index || right.length - left.length)
  const match = matches[0]
  if (!match) { return "" }
  const name = CITY_DISPLAY[match.city] || match.city.split(" ").map((word, index) => {
    const smallWords = ["da", "de", "do", "das", "dos"]
    return index > 0 && smallWords.includes(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)
  }).join(" ")
  return name + (["goiania", "anapolis", "aparecida de goiania"].includes(match.city) ? " - GO" : " - RS")
}

function normalizeCityValue (value) {
  const city = cleanText(value)
  if (!city) { return "" }
  const normalized = city.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  const specific = findCityInText(city)
  if (specific) { return specific }
  const states = {
    go: "GO",
    goias: "GO",
    rs: "RS",
    "rio grande do sul": "RS",
    sp: "SP",
    "sao paulo": "SP",
    rj: "RJ",
    "rio de janeiro": "RJ",
    mg: "MG",
    "minas gerais": "MG",
    df: "DF",
    "distrito federal": "DF",
    pr: "PR",
    parana: "PR",
    sc: "SC",
    "santa catarina": "SC",
    ba: "BA",
    bahia: "BA",
    pe: "PE",
    pernambuco: "PE",
    ce: "CE",
    ceara: "CE",
    es: "ES",
    "espirito santo": "ES",
    ma: "MA",
    maranhao: "MA",
    mt: "MT",
    "mato grosso": "MT",
    ms: "MS",
    "mato grosso do sul": "MS",
    pa: "PA",
    para: "PA",
    pb: "PB",
    paraiba: "PB",
    pi: "PI",
    piaui: "PI",
    rn: "RN",
    "rio grande do norte": "RN",
    ro: "RO",
    rondonia: "RO",
    rr: "RR",
    roraima: "RR",
    ac: "AC",
    acre: "AC",
    al: "AL",
    alagoas: "AL",
    ap: "AP",
    amapa: "AP",
    am: "AM",
    amazonas: "AM",
    se: "SE",
    sergipe: "SE",
    to: "TO",
    tocantins: "TO"
  }
  const parts = normalized.split(/\s*[-,/]\s*/)
  if (parts.length > 1 && states[parts[parts.length - 1]]) {
    return `${titleLocation(city.split(/\s*[-,/]\s*/)[0])} - ${states[parts[parts.length - 1]]}`
  }
  if (states[normalized]) { return city }
  return city
}

function titleLocation (value) {
  return value.split(/\s+/).map((word, index) => {
    const lower = word.toLowerCase()
    return index > 0 && ["da", "de", "do", "das", "dos", "e"].includes(lower)
      ? lower
      : lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1)
  }).join(" ")
}

function isStateOnlyLocation (value) {
  const normalized = cleanText(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  return /^(?:goias(?:\s*-\s*go)?|go|rio grande do sul(?:\s*-\s*rs)?|rs|sao paulo(?:\s*-\s*sp)?|sp|rio de janeiro(?:\s*-\s*rj)?|rj|minas gerais(?:\s*-\s*mg)?|mg|distrito federal(?:\s*-\s*df)?|df)$/.test(normalized)
}

function normalizeContractType (value) {
  const type = String(value || "").toLowerCase()
  if (/tempor/.test(type)) { return "Temporário" }
  if (/estágio|estagio|internship/.test(type)) { return "Estágio" }
  if (/aut[oô]nom[oa]|self.?employed|freelancer/.test(type)) { return "Autônomo" }
  if (/\bpj\b/.test(type)) { return "PJ" }
  if (/diarista|per diem/.test(type)) { return "Diarista" }
  if (/full.?time/.test(type)) { return "Tempo integral" }
  if (/part.?time/.test(type)) { return "Meio período" }
  if (/contractor/.test(type)) { return "Contrato" }
  if (/volunteer/.test(type)) { return "Voluntário" }
  if (/clt|efetivo/.test(type)) { return "CLT (Efetivo)" }
  if (/a combinar|unspecified/.test(type)) { return "A combinar" }
  return valueText(value)
}

function titleIsUsable (value) {
  const title = cleanText(value)
  if (isErrorTitle(title) || isTokenLike(title)) { return false }
  const normalized = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  return !/^(?:vaga|vagas|emprego|empregos|job|jobs|career|careers|oportunidade|oportunidades|google search|linkedin|catho|indeed|gupy|infojobs|resultados da busca|busca de vagas|vagas de emprego|sobre a vaga|sobre a empresa|descri[cç][aã]o da vaga|atividades|benef[ií]cios?|requisitos|qualifica[cç][oõ]es?|candidate-se|como se candidatar)$/i.test(normalized)
}

function trimLink (value) {
  return String(value || "").trim().replace(/[)\]}>.,;:!?]+$/g, "")
}

function normalizeDraftLink (value) {
  const raw = trimLink(value)
  if (!raw || raw.length > FIELD_LIMITS.link) { return "" }
  try {
    const url = new URL(raw)
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
      return ""
    }
    return url.href.slice(0, FIELD_LIMITS.link)
  } catch {
    return ""
  }
}

function findLinkInText (text) {
  const matches = String(text || "").match(/https?:\/\/[^\s<>"'`]+/gi) || []
  for (const match of matches) {
    const link = normalizeDraftLink(match)
    if (link) { return link }
  }
  return ""
}

function stripLinkLines (value) {
  return String(value || "").split(/\r?\n/)
    .filter((line) => !/\b(?:link|inscri[cç][aã]o|candidate-se|candidatar-se|inscreva-se|aplique agora|apply now)\b\s*[:\-–]?\s*https?:\/\//i.test(line))
    .map((line) => line.replace(/https?:\/\/[^\s<>"'`]+/gi, " "))
    .join("\n")
}

function cleanDraftField (value, limit) {
  const text = cleanText(value).replace(/\s+/g, " ").trim()
  return text.slice(0, limit)
}

function draftField (value, limit) {
  const text = cleanDraftField(value, limit)
  return isTokenLike(text) ? "" : text
}

function normalizeRoleTitle (value) {
  return cleanDraftField(value, FIELD_LIMITS.role)
    .replace(/^(?:vagas?|empregos?)\s+(?:de|para)\s+/i, "")
}

function firstUsableLine (text) {
  for (const line of String(text || "").split(/\r?\n/)) {
    const candidate = cleanText(line).replace(/^[•✔✅\-–—]+\s*/, "").trim()
    if (!candidate || /^https?:\/\//i.test(candidate)) { continue }
    const rolePhrase = candidate.match(/^(?:vaga|emprego)\s+(?:de|para)\s+(.+)$/i)
    if (rolePhrase && titleIsUsable(rolePhrase[1])) { return candidate }
    if (Object.values(FIELD_LABELS).some((label) => label.test(candidate))) { continue }
    if (candidate.length <= FIELD_LIMITS.role && titleIsUsable(candidate)) { return candidate }
  }
  return ""
}

function companyFromRole (role) {
  const parts = cleanText(role).split(/\s+[|–—-]\s+/).map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2) { return "" }
  const candidate = parts.slice(1).join(" - ")
    .replace(/\s*[|–—-]\s*(?:Catho|Indeed|Gupy|InfoJobs|LinkedIn|Google Jobs).*$/i, "")
    .trim()
  if (!candidate || candidate.length > FIELD_LIMITS.company || !titleIsUsable(candidate) ||
      findCityInText(candidate) || isStateOnlyLocation(candidate)) {
    return ""
  }
  return /^(?:catho|indeed|gupy|infojobs|linkedin|google(?: jobs)?|instagram)$/i.test(candidate) ? "" : candidate
}

function normalizeModel (value) {
  const text = cleanDraftField(value, FIELD_LIMITS.model)
  if (!text) { return "" }
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  if (/remot|telecommut|home[\s_-]*office|teletrabalho|anywhere/.test(normalized)) { return "Remoto" }
  if (/hibrid|hybrid/.test(normalized)) { return "Híbrido" }
  if (/presencial|presential|on[\s_-]*site|onsite/.test(normalized)) { return "Presencial" }
  return text
}

function firstValue (value, keys) {
  for (const key of keys) {
    const text = valueText(value[key])
    if (text) { return text }
  }
  return ""
}

function normalizeDraftExpiresInDays (value) {
  if (value == null || value === "") {
    return { value: DEFAULT_EXPIRES_IN_DAYS, warning: "" }
  }
  const days = Number(value)
  if (!Number.isInteger(days) || !ALLOWED_EXPIRES_IN_DAYS.includes(days)) {
    return {
      value: DEFAULT_EXPIRES_IN_DAYS,
      warning: "A vigência informada não é válida. Use 15 ou 30 dias."
    }
  }
  return { value: days, warning: "" }
}

function salaryWarnings (raw, formatted) {
  const warnings = []
  const text = cleanDraftField(raw, FIELD_LIMITS.salary)
  if (!text) { return warnings }
  const normalized = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  if (/\b(?:mil|milhao|milhoes)\b/.test(normalized)) {
    warnings.push("O salário informado usa 'mil'. Confira o valor normalizado antes de publicar.")
  }
  if (/(?:\/|\bpor|\bao)\s*h\b/i.test(text)) {
    warnings.push("A unidade do salário não foi reconhecida. Confira se o valor é por hora.")
  }
  if (!/\d/.test(text) && !/(?:combinar|negociavel|compativel|consultar)/.test(normalized)) {
    warnings.push("Não foi possível identificar um valor numérico no salário.")
  }
  if (!formatted) { warnings.push("Não foi possível normalizar o salário informado.") }
  return warnings
}

function extractFromText (text, source) {
  const original = cleanText(text)
  const content = cleanText(stripLinkLines(original))
  const result = {}

  result.role = draftField(labeledSection(content, "role"), FIELD_LIMITS.role)
  if (/^(?:de|da|do|das|dos)\s+/i.test(result.role)) { result.role = "" }
  if (!result.role) { result.role = draftField(firstUsableLine(content), FIELD_LIMITS.role) }
  result.role = normalizeRoleTitle(result.role)
  if (!titleIsUsable(result.role)) { result.role = "" }

  result.company = draftField(labeledSection(content, "company"), FIELD_LIMITS.company)
  if (!result.company) { result.company = companyFromRole(result.role) }

  result.city = draftField(labeledSection(content, "city"), FIELD_LIMITS.city)
  if (!result.city) {
    const cityMatch = content.match(/(?:cidade|local(?:idade)?|localiza[cç][aã]o)\s*[:\-–]\s*([^.;\n]+)/i)
    result.city = cityMatch ? draftField(cityMatch[1], FIELD_LIMITS.city) : ""
  }
  if (!result.city) { result.city = findCityInText(content) }
  result.city = normalizeCityValue(result.city)

  result.salary = draftField(labeledSection(content, "salary"), FIELD_LIMITS.salary)
  if (!result.salary) { result.salary = draftField(extractSalaryFromText(content), FIELD_LIMITS.salary) }

  result.contractType = draftField(labeledSection(content, "contractType"), FIELD_LIMITS.contractType)
  if (!result.contractType) {
    const contractMatch = content.match(/\b(?:CLT|efetivo|aut[oô]nomo|aut[oô]noma|temporário|estágio|PJ|diarista|full.?time|part.?time)\b/i)
    result.contractType = contractMatch ? contractMatch[0] : ""
  }
  result.contractType = normalizeContractType(result.contractType)

  result.schedule = labeledSection(content, "schedule")
  if (!result.schedule) {
    const scheduleMatch = content.match(/(?:horário|horario|turno|jornada)\s*[:\-–]?\s*([^.;\n]+)/i)
    result.schedule = scheduleMatch ? normalizeSchedule(scheduleMatch[0]) : ""
  }
  result.schedule = normalizeSchedule(result.schedule)

  const modelValue = labeledSection(content, "model")
  const modelMatch = content.match(/\b(remoto|h[ií]brido|presencial|home\s*office)\b/i)
  result.model = normalizeModel(modelValue || (modelMatch ? modelMatch[1] : ""))

  result.activities = draftField(labeledSection(content, "activities"), FIELD_LIMITS.activities)
  result.benefits = draftField(cleanBenefitsText(labeledSection(content, "benefits")), FIELD_LIMITS.benefits)
  result.requirements = draftField(labeledSection(content, "requirements"), FIELD_LIMITS.requirements)
  result.requirements = removeDuplicateRequirementText(result.requirements, result.activities, result.benefits)

  result.link = findLinkInText(original) || normalizeDraftLink(source)
  result.source = cleanDraftField(source, FIELD_LIMITS.source)
  return result
}

function buildDraft (raw, options = {}) {
  const input = typeof raw === "string"
    ? extractFromText(raw, options.source)
    : (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})
  const description = firstValue(input, ["descriptionText", "description", "text", "content"])
  const source = cleanDraftField(options.source || input.source, FIELD_LIMITS.source)

  const draft = {}
  draft.role = cleanJobTitle(
    normalizeRoleTitle(firstValue(input, ["role", "title", "cargo"]) || firstUsableLine(description))
  )

  let company = firstValue(input, ["company", "empresa"])
  if (!company) { company = labeledSection(description, "company") || companyFromRole(draft.role) }
  draft.company = draftField(company, FIELD_LIMITS.company)

  let city = firstValue(input, ["city", "cidade", "localidade", "local"])
  if (!city || isStateOnlyLocation(city)) {
    city = labeledSection(description, "city") || findCityInText(description) || city
  }
  draft.city = normalizeCityValue(draftField(city, FIELD_LIMITS.city))

  const rawSalary = firstValue(input, ["salary", "salario", "remuneracao", "remuneração"]) ||
    extractSalaryFromText(description)
  draft.salary = cleanDraftField(rawSalary, FIELD_LIMITS.salary)
  if (draft.salary) { draft.salary = formatSalary(draft.salary) }

  const rawContract = firstValue(input, ["contractType", "contract_type", "regime", "tipoContrato", "tipo_contratacao"])
  draft.contractType = normalizeContractType(
    rawContract || labeledSection(description, "contractType") ||
    (description.match(/\b(?:CLT|efetivo|aut[oô]nomo|aut[oô]noma|temporário|estágio|PJ|diarista|full.?time|part.?time)\b/i) || [""])[0]
  )

  const rawSchedule = firstValue(input, ["schedule", "horario", "horário", "jornada"])
  draft.schedule = normalizeSchedule(
    rawSchedule || labeledSection(description, "schedule") ||
    (description.match(/(?:horário|horario|turno|jornada)\s*[:\-–]?\s*([^.;\n]+)/i) || [""])[0]
  )

  const rawModel = firstValue(input, ["model", "modelo", "workplace", "workModel"])
  draft.model = normalizeModel(
    rawModel ||
    (description.match(/\b(remoto|h[ií]brido|presencial|home\s*office)\b/i) || [""])[0]
  )

  const rawActivities = firstValue(input, ["activities", "atividades", "responsibilities"])
  const rawBenefits = firstValue(input, ["benefits", "beneficios", "benefícios"])
  const rawRequirements = firstValue(input, ["requirements", "requisitos", "qualifications"])
  draft.activities = draftField(rawActivities || labeledSection(description, "activities"), FIELD_LIMITS.activities)
  draft.benefits = draftField(cleanBenefitsText(rawBenefits || labeledSection(description, "benefits")), FIELD_LIMITS.benefits)
  draft.requirements = draftField(rawRequirements || labeledSection(description, "requirements"), FIELD_LIMITS.requirements)
  draft.requirements = removeDuplicateRequirementText(draft.requirements, draft.activities, draft.benefits)

  const rawLink = firstValue(input, ["link", "url", "source"]) || options.source
  draft.link = normalizeDraftLink(rawLink)
  draft.source = source

  const linkDetails = extractLinkDetails(draft.link)
  if (!draft.role && linkDetails.role) {
    draft.role = draftField(normalizeRoleTitle(linkDetails.role), FIELD_LIMITS.role)
  }
  if (!draft.company && linkDetails.company) {
    draft.company = draftField(linkDetails.company, FIELD_LIMITS.company)
  }
  if (!draft.city && linkDetails.city) {
    draft.city = normalizeCityValue(draftField(linkDetails.city, FIELD_LIMITS.city))
  }

  const expires = normalizeDraftExpiresInDays(
    input.expiresInDays == null ? input.expires_in_days : input.expiresInDays
  )
  draft.expiresInDays = expires.value

  const missing = Object.keys(KEY_FIELD_LABELS).filter((field) => !draft[field])
  const warnings = salaryWarnings(rawSalary, draft.salary)
  if (rawLink && !draft.link) {
    warnings.push("O link informado não é uma URL HTTP ou HTTPS válida.")
  }
  if (expires.warning) { warnings.push(expires.warning) }

  return { draft, missing, warnings }
}

module.exports = {
  DEFAULT_EXPIRES_IN_DAYS,
  ALLOWED_EXPIRES_IN_DAYS,
  KEY_FIELD_LABELS,
  FIELD_LIMITS,
  decodeEntities,
  cleanText,
  cleanPageText,
  cleanSectionText,
  cleanBenefitsText,
  extractHtmlCandidates,
  findItems,
  removeDuplicateRequirementText,
  extractSalaryFromText,
  isPlausibleSchedule,
  normalizeSchedule,
  parseAttributes,
  extractMetaTags,
  microdataValue,
  cleanJobTitle,
  selectBestJobPosting,
  readableSlug,
  titleCaseSlug,
  extractLinkDetails,
  isErrorTitle,
  isTokenLike,
  isJobPosting,
  collectJobPostings,
  valueText,
  locationText,
  salaryText,
  FIELD_LABELS,
  labeledSection,
  findCityInText,
  normalizeCityValue,
  titleLocation,
  isStateOnlyLocation,
  normalizeContractType,
  normalizeModel,
  titleIsUsable,
  extractFromText,
  buildDraft
}
