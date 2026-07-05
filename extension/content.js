const SEARCH_CONTAINER_SELECTOR = '#center.style-scope.ytd-masthead';
const MAX_HISTORY_ITEMS = 5;
const HISTORY_STORAGE_KEY = 'searchHistory';

let currentPrompt = '';
let currentPageToken = null;
let activeResultIndex = -1;

// YouTube's masthead is rendered client-side and can take a moment to
// appear; poll until it exists instead of relying on a fixed delay.
const injectInterval = setInterval(() => {
  const container = document.querySelector(SEARCH_CONTAINER_SELECTOR);
  if (container && !document.getElementById('yt-ai-search-container')) {
    clearInterval(injectInterval);
    createAiSearchInterface(container);
  }
}, 1000);

function createAiSearchInterface(targetContainer) {
  const container = document.createElement('div');
  container.id = 'yt-ai-search-container';
  container.innerHTML = `
    <input
      type="text"
      id="yt-ai-input"
      placeholder="Search with a prompt, e.g. &quot;funny cat videos&quot;"
      aria-label="AI prompt search"
      autocomplete="off"
    >
    <button id="yt-ai-btn" type="button" aria-label="Run AI search">AI Search</button>
    <div id="yt-ai-results" class="hidden" role="listbox" aria-label="Search results"></div>
  `;

  targetContainer.insertBefore(container, targetContainer.firstChild);

  const button = document.getElementById('yt-ai-btn');
  const input = document.getElementById('yt-ai-input');
  const resultsContainer = document.getElementById('yt-ai-results');

  button.addEventListener('click', () => runSearch(input.value));

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') runSearch(input.value);
    if (event.key === 'Escape') closeResults();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActiveResult(1);
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActiveResult(-1);
    }
  });

  input.addEventListener('focus', () => {
    if (!input.value.trim()) renderHistory();
  });

  document.addEventListener('click', (event) => {
    if (!container.contains(event.target)) closeResults();
  });

  function closeResults() {
    resultsContainer.classList.add('hidden');
    activeResultIndex = -1;
  }
}

function moveActiveResult(direction) {
  const items = Array.from(document.querySelectorAll('#yt-ai-results .video-item'));
  if (items.length === 0) return;

  items[activeResultIndex]?.classList.remove('active');
  activeResultIndex = (activeResultIndex + direction + items.length) % items.length;
  items[activeResultIndex].classList.add('active');
  items[activeResultIndex].scrollIntoView({ block: 'nearest' });
}

async function runSearch(promptText, { append = false } = {}) {
  const resultsContainer = document.getElementById('yt-ai-results');
  const trimmedPrompt = promptText.trim();
  if (!trimmedPrompt) return;

  if (!append) {
    currentPrompt = trimmedPrompt;
    currentPageToken = null;
    resultsContainer.innerHTML = '';
    renderStatus('loading', 'Searching YouTube...');
    saveToHistory(trimmedPrompt);
  }

  resultsContainer.classList.remove('hidden');

  const response = await chrome.runtime.sendMessage({
    type: 'SEARCH',
    prompt: currentPrompt,
    pageToken: append ? currentPageToken : undefined,
  });

  if (!response?.ok) {
    renderStatus('error', describeError(response?.error));
    return;
  }

  currentPageToken = response.data.nextPageToken;
  renderResults(response.data.results, { append });
}

function describeError(error) {
  switch (error?.code) {
    case 'QUOTA_EXCEEDED':
      return 'YouTube search quota has been reached. Please try again later.';
    case 'TIMEOUT':
    case 'UPSTREAM_TIMEOUT':
      return 'The search took too long. Please try again.';
    case 'NETWORK_ERROR':
      return 'Could not reach the search server. Check your connection.';
    case 'RATE_LIMITED':
      return 'Too many searches in a row. Please wait a moment.';
    default:
      return error?.message || 'Something went wrong. Please try again.';
  }
}

function renderStatus(kind, message) {
  const resultsContainer = document.getElementById('yt-ai-results');
  const el = document.createElement('div');
  el.className = kind === 'loading' ? 'loading' : kind === 'error' ? 'error' : 'no-results';
  el.textContent = message;
  resultsContainer.replaceChildren(el);
}

function renderResults(results, { append }) {
  const resultsContainer = document.getElementById('yt-ai-results');

  if (!append) resultsContainer.replaceChildren();

  if (!append && (!results || results.length === 0)) {
    renderStatus('empty', 'No videos matched that prompt. Try different wording.');
    return;
  }

  const existingLoadMore = resultsContainer.querySelector('#yt-ai-load-more');
  existingLoadMore?.remove();

  for (const video of results) {
    resultsContainer.appendChild(buildVideoItem(video));
  }

  if (currentPageToken) {
    resultsContainer.appendChild(buildLoadMoreButton());
  }
}

function buildVideoItem(video) {
  const item = document.createElement('div');
  item.className = 'video-item';
  item.dataset.id = video.videoId;
  item.setAttribute('role', 'option');
  item.tabIndex = -1;

  const thumb = document.createElement('img');
  thumb.src = video.thumbnail;
  thumb.alt = '';
  thumb.loading = 'lazy';
  if (video.duration) {
    const badge = document.createElement('span');
    badge.className = 'video-duration';
    badge.textContent = video.duration;
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'video-thumb-wrap';
    thumbWrap.append(thumb, badge);
    item.appendChild(thumbWrap);
  } else {
    item.appendChild(thumb);
  }

  const info = document.createElement('div');
  info.className = 'video-info';

  const title = document.createElement('div');
  title.className = 'video-title';
  title.textContent = video.title;

  const meta = document.createElement('div');
  meta.className = 'video-channel';
  meta.textContent = [video.channelTitle, formatPublishedDate(video.publishedAt)]
    .filter(Boolean)
    .join(' • ');

  info.append(title, meta);
  item.appendChild(info);

  item.addEventListener('click', () => {
    window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`, '_blank', 'noopener');
  });

  return item;
}

function buildLoadMoreButton() {
  const wrapper = document.createElement('div');
  wrapper.id = 'yt-ai-load-more';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'load-more-btn';
  button.textContent = 'Load more results';
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Loading...';
    await runSearch(currentPrompt, { append: true });
  });

  wrapper.appendChild(button);
  return wrapper;
}

function formatPublishedDate(isoDate) {
  if (!isoDate) return '';
  try {
    return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(isoDate));
  } catch {
    return '';
  }
}

async function saveToHistory(prompt) {
  const { [HISTORY_STORAGE_KEY]: history = [] } = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
  const deduped = [prompt, ...history.filter((entry) => entry.toLowerCase() !== prompt.toLowerCase())];
  await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: deduped.slice(0, MAX_HISTORY_ITEMS) });
}

async function renderHistory() {
  const { [HISTORY_STORAGE_KEY]: history = [] } = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
  const resultsContainer = document.getElementById('yt-ai-results');
  const input = document.getElementById('yt-ai-input');

  if (history.length === 0) return;

  resultsContainer.replaceChildren();
  resultsContainer.classList.remove('hidden');

  const label = document.createElement('div');
  label.className = 'history-label';
  label.textContent = 'Recent searches';
  resultsContainer.appendChild(label);

  for (const entry of history) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'history-item';
    item.textContent = entry;
    item.addEventListener('click', () => {
      input.value = entry;
      runSearch(entry);
    });
    resultsContainer.appendChild(item);
  }
}
