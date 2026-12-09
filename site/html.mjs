export function esc(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character])
}

export function jsonScript(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}
