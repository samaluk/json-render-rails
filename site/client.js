(() => {
  const mobile = window.matchMedia("(max-width: 760px)")
  const docsMenu = document.querySelector("[data-docs-menu]")
  if (docsMenu) {
    function syncMenu() {
      docsMenu.open = !mobile.matches
    }
    syncMenu()
    mobile.addEventListener("change", syncMenu)
  }

  function fallbackCopy(value) {
    const selection = document.activeElement
    const textarea = document.createElement("textarea")
    textarea.value = value
    textarea.readOnly = true
    textarea.style.cssText = "position:fixed;inset:1px auto auto 1px;width:1px;height:1px;opacity:0"
    document.body.append(textarea)
    textarea.select()
    try {
      return document.execCommand("copy")
    } finally {
      textarea.remove()
      selection?.focus()
    }
  }

  const supportedLanguages = new Set(["ruby", "json", "erb", "javascript", "js"])
  const codeTokens = /"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|#[^\n]*|\/\/[^\n]*|\b(?:class|def|end|do|const|let|new|import|from|return|true|false|null|nil)\b|\b\d+(?:\.\d+)?\b/g
  function highlight(code, source, language) {
    if (!supportedLanguages.has(language)) return
    const pieces = document.createDocumentFragment()
    let start = 0
    for (const match of source.matchAll(codeTokens)) {
      const [value] = match
      const token = document.createElement("span")
      pieces.append(source.slice(start, match.index))
      if (value.startsWith("#") || value.startsWith("//")) token.className = "token-comment"
      else if (value.startsWith('"') || value.startsWith("'")) token.className = /^\s*:/.test(source.slice(match.index + value.length)) ? "token-key" : "token-string"
      else token.className = "token-literal"
      token.textContent = value
      pieces.append(token)
      start = match.index + value.length
    }
    pieces.append(source.slice(start))
    code.replaceChildren(pieces)
  }

  for (const code of document.querySelectorAll(".prose pre > code, .flow-step pre > code")) {
    const pre = code.parentElement
    const source = code.textContent
    const language = Array.from(code.classList).find((name) => name.startsWith("language-"))?.slice(9)
    highlight(code, source, language)
    const wrapper = document.createElement("div")
    wrapper.className = "code-example"
    pre.before(wrapper)
    wrapper.append(pre)
    const button = document.createElement("button")
    button.className = "copy-code"
    button.type = "button"
    button.textContent = "Copy"
    button.setAttribute("aria-label", "Copy code")
    const status = document.createElement("span")
    status.className = "copy-status"
    status.setAttribute("role", "status")
    wrapper.append(button, status)
    let timer
    button.addEventListener("click", async () => {
      let success = false
      try {
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(source)
          success = true
        } else {
          success = fallbackCopy(source)
        }
      } catch {
        try { success = fallbackCopy(source) } catch { /* Clipboard unavailable. */ }
      }
      button.textContent = success ? "Copied" : "Select to copy"
      status.textContent = success ? "Code copied to clipboard." : "Clipboard unavailable. Select and copy the code manually."
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        button.textContent = "Copy"
        status.textContent = ""
      }, 2300)
    })
  }
})()
