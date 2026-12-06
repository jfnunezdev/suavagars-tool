;(function () {
  "use strict"
  const pendingList = document.getElementById("pending-list")
  const pendingStatus = document.getElementById("pending-status")
  const pendingCount = document.getElementById("pending-count")
  const publishedList = document.getElementById("published-list")
  const publishedStatus = document.getElementById("published-status")
  const publishedCount = document.getElementById("published-count")
  const expiredList = document.getElementById("expired-list")
  const expiredStatus = document.getElementById("expired-status")
  const expiredCount = document.getElementById("expired-count")
  let refreshTimer = null
  let isLoadingManagerData = false
  let reloadAfterCurrentLoad = false
  let trackedPendingIds = null
  let notificationAudioContext = null
  let audioUnlockPromise = null
  let soundInFlight = null
  let notificationSoundQueued = false
  let titleBlinkTimer = null
  let pendingAlertActive = false
  let pushReady = false
  let networkRetryTimer = null
  const notificationEnableButton = document.getElementById("notification-enable")
  const notificationStatus = document.getElementById("notification-status")
  const originalPageTitle = document.title
  const NETWORK_ERROR_MESSAGE = "Falha de conexão. Verifique sua internet e tente novamente."

  function errorMessageText (value) {
    const error = value && value.error ? value.error : value
    if (typeof error === "string" && error) { return error }
    if (error && typeof error.message === "string" && error.message) { return error.message }
    return ""
  }

  function isNetworkError (value) {
    if (value instanceof TypeError) { return true }
    return /failed to fetch|load failed|networkerror|network error|fetch failed|falha de conexão|verifique sua internet/i.test(errorMessageText(value))
  }

  function apiErrorMessage (value, fallback) {
    if (isNetworkError(value)) { return NETWORK_ERROR_MESSAGE }
    return errorMessageText(value) || fallback
  }

  function clearNetworkRetry () {
    if (networkRetryTimer) {
      window.clearTimeout(networkRetryTimer)
      networkRetryTimer = null
    }
  }

  function scheduleNetworkRetry (silent) {
    if (silent || networkRetryTimer) { return }
    networkRetryTimer = window.setTimeout(function () {
      networkRetryTimer = null
      loadManagerData(true)
    }, 2500)
  }

  function showManager () {
    loadManagerData()
    if (!refreshTimer) {
      refreshTimer = window.setInterval(function () {
        loadManagerData(true)
      }, 15000)
    }
  }

  function hideManager () {
    if (refreshTimer) {
      window.clearInterval(refreshTimer)
      refreshTimer = null
    }
    clearNetworkRetry()
    stopPendingReminder()
    trackedPendingIds = null
    pendingStatus.textContent = ""
    publishedStatus.textContent = ""
    expiredStatus.textContent = ""
    clearListLoading(pendingList)
    clearListLoading(publishedList)
    clearListLoading(expiredList)
    pendingList.replaceChildren()
    publishedList.replaceChildren()
    expiredList.replaceChildren()
  }

  function clearNotificationStatus () {
    if (notificationStatus) {
      notificationStatus.textContent = ""
      notificationStatus.hidden = true
    }
  }

  function showNotificationError (message) {
    if (message && notificationStatus) {
      notificationStatus.textContent = message
      notificationStatus.hidden = false
    }
  }

  function showFallbackButton () {
    if (notificationEnableButton) { notificationEnableButton.hidden = false }
  }

  function hideFallbackButton () {
    if (notificationEnableButton) { notificationEnableButton.hidden = true }
  }

  function needsNotificationFallback () {
    return !pushReady && "Notification" in window && Notification.permission === "default"
  }

  function unlockNotificationAudio () {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext
    if (!AudioContextConstructor) { return Promise.resolve(false) }
    try {
      if (!notificationAudioContext) {
        notificationAudioContext = new AudioContextConstructor()
      }
      if (notificationAudioContext.state === "running") { return Promise.resolve(true) }
      if (!audioUnlockPromise) {
        audioUnlockPromise = Promise.resolve(notificationAudioContext.resume())
          .then(function () {
            return notificationAudioContext.state === "running"
          })
          .catch(function (error) {
            console.warn("Não foi possível habilitar o som de novas solicitações.", error)
            return false
          })
          .then(function (ready) {
            audioUnlockPromise = null
            return ready
          })
      }
      return audioUnlockPromise
    } catch (error) {
      console.warn("Não foi possível habilitar o som de novas solicitações.", error)
      return Promise.resolve(false)
    }
  }

  function playChime () {
    for (let repetition = 0; repetition < 3; repetition += 1) {
      const startTime = notificationAudioContext.currentTime + 0.08 + repetition * 1.5
      scheduleChimeTone(784, startTime, 0.42)
      scheduleChimeTone(659.25, startTime + 0.48, 0.46)
    }
  }

  function playNotificationSound () {
    if (!notificationAudioContext) {
      notificationSoundQueued = true
      showNotificationError("Toque no painel para habilitar o som do alerta.")
      return Promise.resolve(false)
    }
    notificationSoundQueued = true
    if (soundInFlight) { return soundInFlight }
    soundInFlight = (async function () {
      const ready = await unlockNotificationAudio()
      if (!ready) {
        showNotificationError("Toque novamente para habilitar o som de novas solicitações.")
        return false
      }
      if (!pendingAlertActive) {
        notificationSoundQueued = false
        return false
      }
      notificationSoundQueued = false
      playChime()
      return true
    })()
    soundInFlight.then(
      function () { soundInFlight = null },
      function () { soundInFlight = null }
    )
    return soundInFlight
  }

  function replayQueuedNotification () {
    if (!notificationSoundQueued || !pendingAlertActive) { return }
    playNotificationSound()
  }

  function scheduleChimeTone (frequency, startTime, duration) {
    const oscillator = notificationAudioContext.createOscillator()
    const volume = notificationAudioContext.createGain()
    oscillator.type = "sine"
    oscillator.frequency.setValueAtTime(frequency, startTime)
    volume.gain.setValueAtTime(0.0001, startTime)
    volume.gain.exponentialRampToValueAtTime(0.62, startTime + 0.04)
    volume.gain.setValueAtTime(0.62, startTime + duration - 0.1)
    volume.gain.exponentialRampToValueAtTime(0.0001, startTime + duration)
    oscillator.connect(volume)
    volume.connect(notificationAudioContext.destination)
    oscillator.start(startTime)
    oscillator.stop(startTime + duration + 0.02)
  }

  function startTitleBlink () {
    if (titleBlinkTimer) {
      return
    }
    let showAlertTitle = true
    document.title = "(1) NOVA VAGA!"
    titleBlinkTimer = window.setInterval(function () {
      document.title = showAlertTitle ? "(1) NOVA VAGA!" : originalPageTitle
      showAlertTitle = !showAlertTitle
    }, 600)
  }

  function stopTitleBlink () {
    if (titleBlinkTimer) {
      window.clearInterval(titleBlinkTimer)
      titleBlinkTimer = null
    }
    document.title = originalPageTitle
  }

  function startPendingReminder (notifyImmediately) {
    pendingAlertActive = true
    if (notifyImmediately) {
      startTitleBlink()
      playNotificationSound()
    }
  }

  function stopPendingReminder () {
    pendingAlertActive = false
    stopTitleBlink()
  }

  function handlePanelFocus () {
    unlockNotificationAudio()
      .then(replayQueuedNotification)
      .then(stopTitleBlink)
  }

  document.addEventListener("pointerdown", function () {
    unlockNotificationAudio().then(replayQueuedNotification)
  })
  document.addEventListener("keydown", function () {
    unlockNotificationAudio().then(replayQueuedNotification)
  })
  window.addEventListener("svrs-user-gesture", function () {
    unlockNotificationAudio().then(replayQueuedNotification)
  })
  if (notificationEnableButton) {
    notificationEnableButton.addEventListener("click", function () {
      window.dispatchEvent(new CustomEvent("svrs-user-gesture"))
      window.dispatchEvent(new CustomEvent("svrs-request-notifications"))
    })
  }
  window.addEventListener("svrs-auth", function (event) {
    if (!event.detail || !event.detail.authenticated) {
      pushReady = false
      hideFallbackButton()
      clearNotificationStatus()
      return
    }
    if (needsNotificationFallback()) {
      showFallbackButton()
    } else {
      hideFallbackButton()
    }
    if ("Notification" in window && Notification.permission === "denied") {
      showNotificationError("Permissão negada. Ative as notificações nas configurações do navegador.")
    }
  })
  window.addEventListener("svrs-push-result", function (event) {
    const result = event.detail || {}
    if (result.ok) {
      pushReady = true
      hideFallbackButton()
      clearNotificationStatus()
      return
    }
    pushReady = false
    if (needsNotificationFallback()) { showFallbackButton() }
    showNotificationError(result.message || "Não foi possível ativar as notificações.")
  })
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { handlePanelFocus() }
  })
  window.addEventListener("focus", handlePanelFocus)
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", function (event) {
      if (event.data && event.data.type === "svrs-new-application") {
        loadManagerData(true, true)
      }
    })
  }

  function addDetail (list, label, value) {
    const row = document.createElement("div")
    const term = document.createElement("dt")
    term.textContent = label
    const description = document.createElement("dd")
    description.textContent = value || "A consultar"
    row.appendChild(term)
    row.appendChild(description)
    list.appendChild(row)
  }

  function normalizeExpiry (vacancy) {
    const now = Date.now()
    const createdAt = new Date(vacancy && vacancy.createdAt)
    const createdMs = Number.isNaN(createdAt.getTime()) ? now : createdAt.getTime()
    const expiresInDays = Number(vacancy && vacancy.expiresInDays) === 30 ? 30 : 15
    const expiresAt = new Date(vacancy && vacancy.expiresAt)
    const expiresMs = Number.isNaN(expiresAt.getTime()) ? createdMs + expiresInDays * 86400000 : expiresAt.getTime()
    return { createdMs, expiresInDays, expiresMs, expired: expiresMs <= now }
  }

  function vacancyStatusLabel (vacancy) {
    const expiry = normalizeExpiry(vacancy)
    if (expiry.expired) { return { text: "Expirada", className: "status-badge status-badge--expired" } }
    const remainingMs = Math.max(0, expiry.expiresMs - Date.now())
    const days = Math.max(1, Math.ceil(remainingMs / 86400000))
    return {
      text: "Ativa • " + days + " dia" + (days === 1 ? "" : "s") + " restante" + (days === 1 ? "" : "s"),
      className: "status-badge status-badge--active"
    }
  }

  function createEmptyState (message) {
    const wrapper = document.createElement("div")
    wrapper.className = "empty-state"
    const paragraph = document.createElement("p")
    paragraph.textContent = message
    wrapper.appendChild(paragraph)
    return wrapper
  }

  function createErrorState (message, onRetry) {
    const wrapper = createEmptyState(message)
    const button = document.createElement("button")
    button.type = "button"
    button.className = "secondary"
    button.textContent = "TENTAR NOVAMENTE"
    button.addEventListener("click", function () {
      button.disabled = true
      onRetry()
    })
    wrapper.appendChild(button)
    return wrapper
  }

  function renderLoadError (statusElement, list, message, silent, onRetry) {
    clearListLoading(list)
    if (silent && list.querySelector(".manager-card")) {
      statusElement.textContent =
        "Não foi possível atualizar agora. Os dados exibidos podem estar desatualizados."
      return
    }
    statusElement.textContent = message
    list.replaceChildren(createErrorState(message, onRetry))
  }

  function clearListLoading (list) {
    list.removeAttribute("aria-busy")
  }

  function showListLoading (list, count) {
    list.replaceChildren()
    for (let index = 0; index < count; index += 1) {
      const card = document.createElement("div")
      card.className = "skeleton-card"
      card.setAttribute("aria-hidden", "true")
      ;[
        "skeleton skeleton-line long",
        "skeleton skeleton-line short",
        "skeleton skeleton-line short"
      ].forEach(function (lineClass) {
        const line = document.createElement("div")
        line.className = lineClass
        card.appendChild(line)
      })
      list.appendChild(card)
    }
    list.setAttribute("aria-busy", "true")
  }

  function addActionButton (container, label, className, handler) {
    const button = document.createElement("button")
    button.type = "button"
    button.setAttribute("aria-busy", "false")
    const spinner = document.createElement("span")
    spinner.className = "spinner"
    spinner.hidden = true
    button.appendChild(spinner)
    button.appendChild(document.createTextNode(" " + label))
    if (className) {
      button.className = className
    }
    button.addEventListener("click", handler)
    container.appendChild(button)
    return button
  }

  function renderPending (applications) {
    clearListLoading(pendingList)
    pendingList.replaceChildren()
    pendingCount.textContent = String(applications.length)
    if (!applications.length) {
      pendingStatus.textContent = "Não há vagas aguardando revisão."
      pendingList.appendChild(createEmptyState("Nenhuma solicitação pendente no momento."))
      return
    }
    pendingStatus.textContent =
      "Revise os dados e autorize apenas as vagas que devem aparecer no site."
    applications.forEach(function (application) {
      const card = document.createElement("article")
      card.className = "card manager-card"
      const title = document.createElement("h3")
      title.textContent = application.role || "Cargo a consultar"
      card.appendChild(title)

      const details = document.createElement("dl")
      details.className = "manager-details"
      ;[
        ["Empresa", application.company],
        ["Cidade", application.city],
        ["Salário", application.salary],
        ["Modelo", application.model],
        ["Tipo", application.contractType],
        ["Horário", application.schedule],
        ["Contato", application.contactName],
        ["WhatsApp", application.contactPhone],
        ["E-mail", application.contactEmail],
        ["Link de candidatura", application.link],
        ["Atividades", application.activities],
        ["Benefícios", application.benefits],
        ["Requisitos", application.requirements]
      ].forEach(function (detail) {
        if (detail[1]) {
          addDetail(details, detail[0], detail[1])
        }
      })
      card.appendChild(details)

      const duplicateMatches = application.duplicateWarning &&
        Array.isArray(application.duplicateWarning.softMatches)
        ? application.duplicateWarning.softMatches
        : []
      if (duplicateMatches.length) {
        const warning = document.createElement("p")
        warning.className = "duplicate-warning-inline"
        warning.textContent =
          "Aviso: já existe vaga publicada com empresa, cargo e cidade parecidos (" +
          duplicateMatches
            .slice(0, 2)
            .map(function (item) {
              return (item.company || "A consultar") + " • " + (item.role || "A consultar")
            })
            .join("; ") +
          ")."
        card.appendChild(warning)
      }

      const actions = document.createElement("div")
      actions.className = "manager-card-actions"
      addActionButton(actions, "AUTORIZAR / PUBLICAR VAGA", "", function (event) {
        processApplication(application, "approve", event.currentTarget)
      })
      addActionButton(actions, "RECUSAR SOLICITAÇÃO", "reject-button", function (event) {
        if (
          window.confirm("Recusar e remover a solicitação de " + (application.role || "vaga") + "?")
        ) {
          processApplication(application, "reject", event.currentTarget)
        }
      })
      card.appendChild(actions)
      pendingList.appendChild(card)
    })
  }

  function renderVacancyCard (vacancy, list, statusElement) {
    const card = document.createElement("article")
    card.className = "card manager-card"
    const title = document.createElement("h3")
    title.textContent = vacancy.role || "Cargo a consultar"
    card.appendChild(title)

    const status = vacancyStatusLabel(vacancy)
    const badge = document.createElement("p")
    badge.className = status.className
    badge.textContent = status.text
    card.appendChild(badge)

    const details = document.createElement("dl")
    details.className = "manager-details"
    ;[
      ["Empresa", vacancy.company],
      ["Cidade", vacancy.city],
      ["Salário", vacancy.salary],
      ["Tipo", vacancy.contractType],
      ["Vigência", (Number(vacancy.expiresInDays) === 30 ? "30" : "15") + " dias"],
      ["Expira em", new Date(normalizeExpiry(vacancy).expiresMs).toLocaleString("pt-BR")]
    ].forEach(function (detail) {
      addDetail(details, detail[0], detail[1])
    })
    card.appendChild(details)

    const actions = document.createElement("div")
    actions.className = "manager-card-actions"
    addActionButton(actions, "RENOVAR (+15 DIAS)", "secondary", function (event) {
      renewVacancy(vacancy.id, event.currentTarget, statusElement)
    })
    addActionButton(actions, "EXCLUIR VAGA PUBLICADA", "reject-button", function (event) {
      if (window.confirm("Excluir a vaga de " + (vacancy.role || "cargo") + " do site?")) {
        deleteVacancy(vacancy.id, event.currentTarget, statusElement)
      }
    })
    card.appendChild(actions)
    list.appendChild(card)
  }

  function renderPublished (vacancies) {
    clearListLoading(publishedList)
    publishedList.replaceChildren()
    const active = vacancies.filter(function (vacancy) { return !normalizeExpiry(vacancy).expired })
    publishedCount.textContent = String(active.length)
    if (!active.length) {
      publishedStatus.textContent = "Não há vagas ativas no site no momento."
      publishedList.appendChild(createEmptyState("Nenhuma vaga ativa publicada no momento."))
      return
    }
    publishedStatus.textContent = active.length + " vaga(s) ativa(s) no site."
    active.forEach(function (vacancy) {
      renderVacancyCard(vacancy, publishedList, publishedStatus)
    })
  }

  function renderExpired (vacancies) {
    clearListLoading(expiredList)
    expiredList.replaceChildren()
    const expired = vacancies
      .filter(function (vacancy) { return normalizeExpiry(vacancy).expired })
      .sort(function (first, second) {
        return normalizeExpiry(second).expiresMs - normalizeExpiry(first).expiresMs
      })
    expiredCount.textContent = String(expired.length)
    if (!expired.length) {
      expiredStatus.textContent = "Não há vagas expiradas no momento."
      expiredList.appendChild(createEmptyState("Nenhuma vaga expirada."))
      return
    }
    expiredStatus.textContent =
      expired.length + " vaga(s) expirada(s). Renove para voltar a exibir no site."
    expired.forEach(function (vacancy) {
      renderVacancyCard(vacancy, expiredList, expiredStatus)
    })
  }

  async function readManagerResponse (url, fallbackMessage) {
    let response
    try {
      response = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } })
    } catch (error) {
      if (isNetworkError(error)) { throw new Error(NETWORK_ERROR_MESSAGE) }
      throw error
    }
    if (response.status === 401) { return { unauthorized: true } }
    const contentType = response.headers.get("content-type") || ""
    const data = contentType.includes("application/json") ? await response.json() : null
    if (!response.ok) { throw new Error(apiErrorMessage(data, fallbackMessage)) }
    return { data }
  }

  async function loadManagerData (silent, force) {
    if (!silent) { clearNetworkRetry() }
    if (isLoadingManagerData) {
      if (!silent || force) {
        reloadAfterCurrentLoad = true
      }
      return
    }
    isLoadingManagerData = true
    const showLoadingState = !silent
    if (showLoadingState) {
      pendingStatus.textContent = "Carregando solicitações..."
      publishedStatus.textContent = "Carregando vagas..."
      expiredStatus.textContent = "Carregando vagas..."
      showListLoading(pendingList, 2)
      showListLoading(publishedList, 2)
      showListLoading(expiredList, 2)
    }
    try {
      const [pendingResult, publishedResult] = await Promise.allSettled([
        readManagerResponse("/api/candidaturas", "Não foi possível carregar as solicitações."),
        readManagerResponse("/api/vagas", "Não foi possível carregar as vagas publicadas.")
      ])
      const unauthorized = [pendingResult, publishedResult].some(function (result) {
        return result.status === "fulfilled" && result.value && result.value.unauthorized
      })
      if (unauthorized) {
        window.dispatchEvent(new CustomEvent("svrs-auth-expired"))
        return
      }

      const networkFailure = [pendingResult, publishedResult].some(function (result) {
        return result.status === "rejected" && isNetworkError(result.reason)
      })

      const pendingData = pendingResult.status === "fulfilled" ? pendingResult.value.data : null
      const publishedData = publishedResult.status === "fulfilled" ? publishedResult.value.data : null
      const applications = pendingData && Array.isArray(pendingData.solicitacoes) ? pendingData.solicitacoes : null
      const published = publishedData && Array.isArray(publishedData.vagas) ? publishedData.vagas : null

      if (applications) {
        const currentPendingIds = new Set(
          applications.map(function (application) {
            return application.id
          })
        )
        const isFirstPendingLoad = trackedPendingIds === null
        const pendingListChanged =
          trackedPendingIds === null ||
          currentPendingIds.size !== trackedPendingIds.size ||
          Array.from(currentPendingIds).some(function (id) {
            return !trackedPendingIds.has(id)
          })
        const hasNewApplications =
          !isFirstPendingLoad &&
          Array.from(currentPendingIds).some(function (id) {
            return !trackedPendingIds.has(id)
          })
        trackedPendingIds = currentPendingIds
        if (pendingListChanged || showLoadingState) {
          renderPending(applications)
        }
        if (!applications.length) {
          stopPendingReminder()
        } else {
          startPendingReminder(hasNewApplications)
        }
      } else {
        const pendingMessage = apiErrorMessage(pendingResult.reason, "Não foi possível carregar as solicitações.")
        renderLoadError(pendingStatus, pendingList, pendingMessage, silent, loadManagerData)
        stopPendingReminder()
      }

      if (published) {
        renderPublished(published)
        renderExpired(published)
      } else {
        const publishedMessage = apiErrorMessage(publishedResult.reason, "Não foi possível carregar as vagas publicadas.")
        const expiredMessage = apiErrorMessage(publishedResult.reason, "Não foi possível carregar as vagas expiradas.")
        renderLoadError(publishedStatus, publishedList, publishedMessage, silent, loadManagerData)
        renderLoadError(expiredStatus, expiredList, expiredMessage, silent, loadManagerData)
      }

      if (networkFailure) { scheduleNetworkRetry(silent) }
    } catch (error) {
      const pendingMessage = apiErrorMessage(error, "Não foi possível carregar as solicitações.")
      const publishedMessage = apiErrorMessage(error, "Não foi possível carregar as vagas publicadas.")
      const expiredMessage = apiErrorMessage(error, "Não foi possível carregar as vagas expiradas.")
      renderLoadError(pendingStatus, pendingList, pendingMessage, silent, loadManagerData)
      renderLoadError(publishedStatus, publishedList, publishedMessage, silent, loadManagerData)
      renderLoadError(expiredStatus, expiredList, expiredMessage, silent, loadManagerData)
      if (isNetworkError(error)) { scheduleNetworkRetry(silent) }
      stopPendingReminder()
    } finally {
      isLoadingManagerData = false
      if (reloadAfterCurrentLoad) {
        reloadAfterCurrentLoad = false
        loadManagerData(true)
      }
    }
  }

  function confirmDuplicatePublication (duplicate) {
    const role = duplicate && duplicate.role ? duplicate.role : "A consultar"
    const company = duplicate && duplicate.company ? duplicate.company : "A consultar"
    const city = duplicate && duplicate.city ? duplicate.city : "A consultar"
    return window.confirm(
      "⚠️ ATENÇÃO! VAGA DUPLICADA\n" +
      "Já existe uma vaga ativa com este link:\n" +
      "Empresa: " + company + "\n" +
      "Cargo: " + role + "\n" +
      "Cidade: " + city + "\n" +
      "Confirmar publicação com override explícito do administrador?"
    )
  }

  async function processApplication (application, action, button) {
    const id = application.id
    button.disabled = true
    button.setAttribute("aria-busy", "true")
    const spinner = button.querySelector(".spinner")
    if (spinner) {
      spinner.hidden = false
    }
    pendingStatus.textContent =
      action === "approve" ? "Publicando vaga..." : "Recusando solicitação..."
    let overrideDuplicate = false
    try {
      let response
      let result
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const payload = { id }
        if (overrideDuplicate) { payload.overrideDuplicate = true }
        response = await fetch("/api/candidaturas", {
          method: action === "approve" ? "PATCH" : "DELETE",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(payload)
        })
        result = await response.json()
        if (
          action === "approve" &&
          response.status === 409 &&
          result &&
          result.code === "DUPLICATE_LINK" &&
          !overrideDuplicate
        ) {
          const duplicate = result.duplicates && result.duplicates.linkMatch
          if (duplicate && confirmDuplicatePublication(duplicate)) {
            overrideDuplicate = true
            pendingStatus.textContent = "Override confirmado. Publicando vaga..."
            continue
          }
          pendingStatus.textContent = "Publicação cancelada. A vaga duplicada não foi publicada."
          return
        }
        break
      }
      if (!response.ok) {
        throw new Error(apiErrorMessage(result, "Não foi possível processar a solicitação."))
      }
      await loadManagerData()
    } catch (error) {
      pendingStatus.textContent = apiErrorMessage(error, "Não foi possível processar a solicitação.")
    } finally {
      button.disabled = false
      button.setAttribute("aria-busy", "false")
      if (spinner) { spinner.hidden = true }
    }
  }

  async function deleteVacancy (id, button, statusElement) {
    const status = statusElement || publishedStatus
    button.disabled = true
    button.setAttribute("aria-busy", "true")
    const spinner = button.querySelector(".spinner")
    if (spinner) {
      spinner.hidden = false
    }
    status.textContent = "Excluindo vaga..."
    try {
      const response = await fetch("/api/vagas", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ id })
      })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(apiErrorMessage(result, "Não foi possível excluir a vaga."))
      }
      await loadManagerData()
    } catch (error) {
      status.textContent = apiErrorMessage(error, "Não foi possível excluir a vaga.")
      button.disabled = false
      button.setAttribute("aria-busy", "false")
      const spinner = button.querySelector(".spinner")
      if (spinner) {
        spinner.hidden = true
      }
    }
  }

  async function renewVacancy (id, button, statusElement) {
    const status = statusElement || publishedStatus
    button.disabled = true
    button.setAttribute("aria-busy", "true")
    const spinner = button.querySelector(".spinner")
    if (spinner) { spinner.hidden = false }
    status.textContent = "Renovando vaga..."
    try {
      const response = await fetch("/api/vagas", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ id, action: "renew", days: 15 })
      })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(apiErrorMessage(result, "Não foi possível renovar a vaga."))
      }
      await loadManagerData()
    } catch (error) {
      status.textContent = apiErrorMessage(error, "Não foi possível renovar a vaga.")
      button.disabled = false
      button.setAttribute("aria-busy", "false")
      const spinnerNode = button.querySelector(".spinner")
      if (spinnerNode) { spinnerNode.hidden = true }
    }
  }

  window.addEventListener("svrs-auth", function (event) {
    if (event.detail && event.detail.authenticated) {
      showManager()
    } else {
      hideManager()
    }
  })
})()
