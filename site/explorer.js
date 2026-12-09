const explorer = document.querySelector("[data-stream-atlas]")

if (explorer) {
  const find = (selector) => explorer.querySelector(selector)
  const all = (selector) => [...explorer.querySelectorAll(selector)]
  const { views, links } = JSON.parse(find("[data-stream-data]").textContent)
  const map = find("[data-stream-map]")
  const panel = find("#atlas-inspector")
  const slider = find("[data-stream-range]")
  const steps = all("[data-stream-step]")
  const diagrams = all("[data-stream-diagram]")
  const play = find("[data-stream-play]")
  const back = find("[data-stream-back]")
  const panes = all("[data-stream-pane]")
  const narrow = matchMedia("(max-width: 72rem)")
  let frame = Number(slider.value)
  let activeKey = views[frame].root
  let timer

  function showPane(name) {
    for (const pane of panes) pane.hidden = pane.dataset.streamPane !== name
    find(`input[name="stream-view"][value="${name}"]`).checked = true
  }

  function showElement(key) {
    activeKey = key
    const { element, relation } = views[frame].records[key]
    for (const node of all("[data-stream-map] [data-atlas-node]")) {
      node.setAttribute("aria-pressed", String(node.dataset.atlasNode === key))
    }
    find("[data-stream-type]").textContent = element.type
    find("[data-stream-key]").textContent = key
    find("[data-stream-relation]").textContent = relation
      ? `${relation.parent} → ${relation.name}[${relation.index}]`
      : "root"
    const code = find("[data-stream-element]")
    code.textContent = JSON.stringify(element, null, 2)
    code.parentElement.scrollTo(0, 0)
    const guide = find("[data-stream-guide]")
    guide.hidden = !links[element.type]
    if (links[element.type]) {
      guide.href = links[element.type].href
      guide.textContent = links[element.type].title + " →"
    }
  }

  function showFrame(index) {
    frame = index
    const view = views[frame]
    map.replaceChildren(diagrams[frame].content.cloneNode(true))
    showElement(Object.hasOwn(view.records, activeKey) ? activeKey : view.root)
    const count = Object.keys(view.records).length
    find("[data-stream-count]").textContent = `${count} ${count === 1 ? "element" : "elements"}`
    find("[data-stream-patch-title]").textContent = `Patch ${view.patchNumber}`
    find("[data-stream-patch]").textContent = JSON.stringify(view.patch, null, 2)
    const snapshot = find("[data-stream-preview]")
    snapshot.innerHTML = view.html
    for (const input of snapshot.querySelectorAll("input, button, textarea, select")) input.disabled = true
    slider.value = index
    slider.setAttribute("aria-valuetext", view.label)
    find("[data-stream-position]").textContent = `${index + 1} / ${views.length}`
    for (const [step, button] of steps.entries()) button.setAttribute("aria-pressed", String(step === index))
  }

  function pause() {
    window.clearInterval(timer)
    timer = undefined
    play.textContent = "▶ Replay stream"
  }

  map.addEventListener("focusin", pause)
  map.addEventListener("click", (event) => {
    const node = event.target.closest("[data-atlas-node]")
    if (!node) return
    pause()
    showElement(node.dataset.atlasNode)
    showPane("element")
    if (narrow.matches) {
      back.hidden = false
      panel.focus()
    }
  })
  back.addEventListener("click", () => find(`[data-stream-map] [data-atlas-node="${CSS.escape(activeKey)}"]`).focus())
  slider.addEventListener("input", () => {
    pause()
    showFrame(Number(slider.value))
  })
  for (const [step, button] of steps.entries()) {
    button.addEventListener("click", () => {
      pause()
      showFrame(step)
    })
  }
  play.addEventListener("click", () => {
    if (timer !== undefined) return pause()
    showFrame(0)
    play.textContent = "⏸ Pause replay"
    timer = window.setInterval(() => {
      showFrame(frame + 1)
      if (frame === views.length - 1) pause()
    }, 1100)
  })
  for (const selector of all("input[name=stream-view]")) {
    selector.addEventListener("change", () => showPane(selector.value))
  }

  const requestedKey = new URLSearchParams(window.location.search).get("node")
  if (requestedKey && Object.hasOwn(views.at(-1).records, requestedKey)) {
    activeKey = requestedKey
    if (!Object.hasOwn(views[frame].records, activeKey)) frame = views.length - 1
  }
  showFrame(frame)
}
