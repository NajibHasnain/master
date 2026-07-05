// Service worker: owns all network access to the backend. Centralizing fetch
// here (instead of in content.js) keeps requests out of the YouTube page's
// execution context, so they aren't subject to that page's CSP, and keeps
// host_permissions scoped to exactly one file.

// Swap this for your deployed backend URL before publishing. Keep it in sync
// with host_permissions in manifest.json and ALLOWED_ORIGINS on the backend.
const API_BASE_URL = 'http://localhost:3000';

const REQUEST_TIMEOUT_MS = 10_000;

async function searchBackend(prompt, pageToken) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE_URL}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, pageToken }),
      signal: controller.signal,
    });

    const data = await response.json();

    if (!response.ok) {
      return { ok: false, error: data.error ?? { code: 'UNKNOWN', message: 'Search failed.' } };
    }

    return { ok: true, data };
  } catch (error) {
    const code = error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
    const message = error.name === 'AbortError'
      ? 'The search took too long to respond.'
      : 'Could not reach the search server. Check your connection and try again.';
    return { ok: false, error: { code, message } };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'SEARCH') return undefined;

  searchBackend(message.prompt, message.pageToken).then(sendResponse);
  return true; // keep the message channel open for the async sendResponse
});
