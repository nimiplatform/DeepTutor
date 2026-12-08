/**
 * Opens a DeepTutor learning WebSocket.
 * On Desktop this connects directly to the local backend; on Hosted Web and Mobile
 * `<nimi-shell>` preload transparently routes declared same-origin `/ws*` endpoints
 * over the authenticated DC2 `pc-app-tunnel`.
 */
export function createLearningSocket(url: string | URL): WebSocket {
  return new WebSocket(url);
}
