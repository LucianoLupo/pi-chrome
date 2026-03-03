const WS_URL = "ws://localhost:3773";
const GROUP_TITLE = "Pi Chrome";
const GROUP_COLOR = "purple";

let ws = null;
let reconnectTimeout = null;
let piGroupId = null;

// Find or create the Pi tab group
async function ensureTabGroup() {
  // Check if our group still exists
  if (piGroupId !== null) {
    try {
      const group = await chrome.tabGroups.get(piGroupId);
      if (group) return piGroupId;
    } catch {
      piGroupId = null;
    }
  }

  // Look for an existing Pi Chrome group
  const groups = await chrome.tabGroups.query({ title: GROUP_TITLE });
  if (groups.length > 0) {
    piGroupId = groups[0].id;
    return piGroupId;
  }

  return null;
}

// Create a tab in the Pi group
async function createGroupedTab(url, { active = true } = {}) {
  const tab = await chrome.tabs.create({ url: url || "about:blank", active });

  let groupId = await ensureTabGroup();

  if (groupId === null) {
    // Create new group with this tab
    groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: GROUP_COLOR, collapsed: false });
    piGroupId = groupId;
  } else {
    // Add tab to existing group
    await chrome.tabs.group({ tabIds: [tab.id], groupId });
  }

  return tab;
}

// Get the active tab within the Pi group (or active tab overall)
async function getActiveTab() {
  const groupId = await ensureTabGroup();

  if (groupId !== null) {
    // Prefer the active tab in the Pi group
    const groupTabs = await chrome.tabs.query({ groupId });
    const activeInGroup = groupTabs.find(t => t.active);
    if (activeInGroup) return activeInGroup;
    if (groupTabs.length > 0) return groupTabs[0];
  }

  // Fallback to active tab in current window
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Wait for a tab to finish loading
function waitForTabLoad(tabId, timeout = 15000) {
  return new Promise((resolve) => {
    let resolved = false;
    const done = (result) => {
      if (resolved) return;
      resolved = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(result);
    };

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        done({ ok: true, timedOut: false });
      }
    };

    // Register listener BEFORE any navigation to avoid race
    chrome.tabs.onUpdated.addListener(listener);

    // Check if already complete (handles cached/instant loads)
    chrome.tabs.get(tabId).then(tab => {
      if (tab.status === "complete") done({ ok: true, timedOut: false });
    }).catch(() => {});

    const timer = setTimeout(() => {
      done({ ok: true, timedOut: true });
    }, timeout);
  });
}

// Connect to bridge WebSocket
function connect() {
  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = null;
  }

  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    console.log("[Pi Chrome] Connected to bridge");
    setTimeout(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "register", client: "browser" }));
      }
    }, 100);

    // Keep service worker alive with periodic pings
    if (ws._keepAlive) clearInterval(ws._keepAlive);
    ws._keepAlive = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
  };

  ws.onclose = () => {
    console.log("[Pi Chrome] Disconnected from bridge");
    if (ws?._keepAlive) clearInterval(ws._keepAlive);
    ws = null;
    reconnectTimeout = setTimeout(connect, 3000);
  };

  ws.onerror = (error) => {
    console.error("[Pi Chrome] WebSocket error:", error);
  };

  ws.onmessage = async (event) => {
    try {
      const message = JSON.parse(event.data);
      await handleMessage(message);
    } catch (error) {
      console.error("[Pi Chrome] Error handling message:", error);
    }
  };
}

// Handle incoming action requests from bridge
async function handleMessage(message) {
  const { id, action, payload } = message;

  if (!id || !action) {
    console.warn("[Pi Chrome] Invalid message format:", message);
    return;
  }

  try {
    let result;

    switch (action) {
      case "navigate": {
        const navTab = await getActiveTab();
        const waitForLoad = payload.waitForLoad !== false; // default true
        const loadTimeout = payload.timeout || 15000;

        // Set up load listener BEFORE navigating to avoid race
        const loadPromise = waitForLoad ? waitForTabLoad(navTab.id, loadTimeout) : null;

        await chrome.tabs.update(navTab.id, { url: payload.url });

        // Ensure this tab is in the Pi group
        const gId = await ensureTabGroup();
        if (gId !== null) {
          try { await chrome.tabs.group({ tabIds: [navTab.id], groupId: gId }); } catch {}
        }

        if (loadPromise) {
          const loadResult = await loadPromise;
          result = { ok: true, url: payload.url, timedOut: loadResult.timedOut };
        } else {
          result = { ok: true, url: payload.url };
        }
        break;
      }

      case "newTab": {
        const tab = await createGroupedTab(payload.url);
        if (payload.url) {
          await waitForTabLoad(tab.id, payload.timeout || 15000);
        }
        result = { ok: true, tabId: tab.id };
        break;
      }

      case "closeTabs": {
        await chrome.tabs.remove(payload.tabIds);
        result = { ok: true };
        break;
      }

      case "listTabs": {
        // List tabs in Pi group if it exists, otherwise all tabs
        const gIdList = await ensureTabGroup();
        const query = gIdList !== null ? { groupId: gIdList } : {};
        const tabs = await chrome.tabs.query(query);
        result = {
          ok: true,
          groupId: gIdList,
          tabs: tabs.map(tab => ({
            id: tab.id,
            url: tab.url,
            title: tab.title,
            active: tab.active,
            windowId: tab.windowId
          }))
        };
        break;
      }

      case "focusTab": {
        const ftTab = await getActiveTab();
        await chrome.tabs.update(ftTab.id, { active: true });
        await chrome.windows.update(ftTab.windowId, { focused: true });
        result = { ok: true, tabId: ftTab.id };
        break;
      }

      case "screenshot": {
        const ssTab = payload?.tabId ? { id: payload.tabId, windowId: (await chrome.tabs.get(payload.tabId)).windowId } : await getActiveTab();
        await chrome.tabs.update(ssTab.id, { active: true });
        await chrome.windows.update(ssTab.windowId, { focused: true });
        await new Promise(r => setTimeout(r, 300));
        const dataUrl = await chrome.tabs.captureVisibleTab(ssTab.windowId, { format: "png" });
        const base64 = dataUrl.split(',')[1];
        result = { ok: true, image: base64 };
        break;
      }

      case "getConsole": {
        const consoleTab = payload?.tabId ? { id: payload.tabId } : await getActiveTab();
        const consoleResponse = await sendMessageToTab(consoleTab.id, { action: "getConsole" });
        result = consoleResponse;
        break;
      }

      // Forward DOM interaction actions to content script (with optional tab targeting)
      case "click":
      case "type":
      case "extract":
      case "scroll":
      case "getElements":
      case "waitForSelector":
      case "deepClick":
      case "deepType":
      case "execJS":
      case "deepScan":
      case "uploadFile":
      case "extractArticle":
      case "searchGoogle": {
        const domTab = payload?.tabId ? { id: payload.tabId } : await getActiveTab();
        const domResponse = await sendMessageToTab(domTab.id, { action, payload });
        result = domResponse;
        break;
      }

      // CORS-free fetch (runs in service worker, not content script)
      case "fetchUrl": {
        try {
          const fetchTimeout = payload.timeout || 30000;
          const fetchHeaders = payload.headers || {};
          const fetchResponse = await fetch(payload.url, {
            headers: fetchHeaders,
            signal: AbortSignal.timeout(fetchTimeout),
          });

          const contentType = fetchResponse.headers.get("content-type") || "";

          if (contentType.includes("application/pdf") || contentType.includes("application/octet-stream")) {
            const buffer = await fetchResponse.arrayBuffer();
            const bytes = new Uint8Array(buffer);
            // Chunked base64 encoding to avoid stack overflow on large files
            let binary = "";
            const chunkSize = 8192;
            for (let i = 0; i < bytes.length; i += chunkSize) {
              const chunk = bytes.subarray(i, i + chunkSize);
              binary += String.fromCharCode.apply(null, chunk);
            }
            result = {
              ok: true,
              contentType,
              body: btoa(binary),
              encoding: "base64",
              statusCode: fetchResponse.status,
            };
          } else {
            const text = await fetchResponse.text();
            result = {
              ok: true,
              contentType,
              body: text,
              encoding: "utf-8",
              statusCode: fetchResponse.status,
            };
          }
        } catch (fetchErr) {
          result = { ok: false, error: fetchErr.message };
        }
        break;
      }

      // Google Search extraction
      case "webSearch": {
        const query = payload.query;
        const numResults = payload.numResults || 10;
        const background = payload.background !== false; // default true for research
        const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}&udm=14&pws=0&num=${numResults}`;

        // Create a background tab for the search (doesn't steal focus)
        const searchTab = await createGroupedTab(searchUrl, { active: !background });
        await waitForTabLoad(searchTab.id, 15000);

        // Wait for SERP JS rendering
        await new Promise(r => setTimeout(r, 500));

        const searchResponse = await sendMessageToTab(searchTab.id, { action: "searchGoogle", payload });

        // Clean up the search tab if running in background
        if (background) {
          try { await chrome.tabs.remove(searchTab.id); } catch {}
        }

        result = searchResponse;
        break;
      }

      // Batch extraction across multiple URLs
      case "batchExtract": {
        const urls = payload.urls || [];
        const concurrency = Math.min(payload.concurrency || 3, 5);
        const extractAction = payload.extractAction || "extractArticle";
        const perUrlTimeout = payload.timeout || 20000;
        const results = [];

        for (let i = 0; i < urls.length; i += concurrency) {
          const batch = urls.slice(i, i + concurrency);
          const batchResults = await Promise.allSettled(
            batch.map(async (url) => {
              let tab = null;
              try {
                tab = await createGroupedTab(url, { active: false });
                await waitForTabLoad(tab.id, perUrlTimeout);
                await new Promise(r => setTimeout(r, 300));
                const extractResult = await sendMessageToTab(tab.id, { action: extractAction, payload: {} });
                return { url, ...extractResult };
              } catch (err) {
                return { url, ok: false, error: err.message };
              } finally {
                if (tab) {
                  try { await chrome.tabs.remove(tab.id); } catch {}
                }
              }
            })
          );

          for (const r of batchResults) {
            results.push(r.status === "fulfilled" ? r.value : { ok: false, error: r.reason?.message || "Unknown error" });
          }
        }

        result = { ok: true, results, count: results.length };
        break;
      }

      default:
        result = { ok: false, error: `Unknown action: ${action}` };
    }

    // Send result back to bridge
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ id, result }));
    }

  } catch (error) {
    console.error(`[Pi Chrome] Error executing ${action}:`, error);
    
    // Send error response back to bridge
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ 
        id, 
        result: { ok: false, error: error.message } 
      }));
    }
  }
}

// Helper function to send messages to content script with promise
function sendMessageToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response || { ok: false, error: "No response from content script" });
      }
    });
  });
}

// Initialize connection when service worker starts
connect();

// Handle service worker lifecycle
chrome.runtime.onStartup.addListener(() => {
  console.log("[Pi Chrome] Service worker starting up");
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    connect();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("[Pi Chrome] Extension installed/updated");
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    connect();
  }
});