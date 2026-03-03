const WS_URL = "ws://localhost:3773";

let ws = null;
let streaming = false;
let streamEl = null;
let streamText = "";

const messagesEl = document.getElementById("messages");
const promptEl = document.getElementById("prompt");
const sendBtn = document.getElementById("send");
const statusEl = document.getElementById("status");

// --- WebSocket ---

function connect() {
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    statusEl.textContent = "connected";
    statusEl.className = "connected";
    addMessage("system", "Connected to Pi bridge");
    // Register as chat client
    ws.send(JSON.stringify({ type: "register", client: "chat" }));
  };

  ws.onclose = () => {
    statusEl.textContent = "disconnected";
    statusEl.className = "";
    addMessage("system", "Disconnected — restart bridge server");
    ws = null;
    setTimeout(connect, 3000);
  };

  ws.onerror = () => {
    // onclose will fire after this
  };

  ws.onmessage = (e) => {
    const event = JSON.parse(e.data);
    handleEvent(event);
  };
}

// --- Event handling ---

function handleEvent(event) {
  switch (event.type) {
    case "message_update": {
      const delta = event.assistantMessageEvent;
      if (!delta) break;

      if (delta.type === "text_start" || (delta.type === "text_delta" && !streaming)) {
        streaming = true;
        streamText = "";
        streamEl = addMessage("assistant streaming", "");
      }

      if (delta.type === "text_delta") {
        streamText += delta.delta;
        streamEl.textContent = streamText;
        scrollDown();
      }

      if (delta.type === "text_end" || delta.type === "done") {
        if (streamEl) streamEl.classList.remove("streaming");
        streaming = false;
        streamEl = null;
        streamText = "";
      }
      break;
    }

    case "agent_end":
      streaming = false;
      if (streamEl) streamEl.classList.remove("streaming");
      streamEl = null;
      streamText = "";
      sendBtn.disabled = false;
      break;

    case "agent_start":
      sendBtn.disabled = true;
      break;

    case "response":
      if (!event.success) {
        addMessage("system", `Error: ${event.error}`);
        sendBtn.disabled = false;
      }
      break;

    case "bridge_event":
      addMessage("system", `Bridge: ${event.event}`);
      break;
  }
}

// --- UI helpers ---

function addMessage(cls, text) {
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  div.textContent = text;
  messagesEl.appendChild(div);
  scrollDown();
  return div;
}

function scrollDown() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function sendPrompt(text) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    addMessage("system", "Not connected");
    return;
  }
  if (!text.trim()) return;

  addMessage("user", text);
  ws.send(JSON.stringify({ type: "prompt", message: text }));
}

// --- Page interaction via content script ---

async function getPageContent() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tab.id, { action: "extract" }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        resolve(null);
      } else {
        resolve(res.data);
      }
    });
  });
}

// --- Quick actions ---

document.getElementById("btn-summarize").addEventListener("click", async () => {
  const page = await getPageContent();
  if (!page) return addMessage("system", "Cannot read page — try refreshing");
  sendPrompt(
    `Summarize this web page concisely:\n\nTitle: ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 6000)}`
  );
});

document.getElementById("btn-extract").addEventListener("click", async () => {
  const page = await getPageContent();
  if (!page) return addMessage("system", "Cannot read page — try refreshing");
  sendPrompt(
    `Extract the key information (names, dates, numbers, links) from this page:\n\nTitle: ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 6000)}`
  );
});

document.getElementById("btn-ask").addEventListener("click", async () => {
  const page = await getPageContent();
  if (!page) return addMessage("system", "Cannot read page — try refreshing");
  sendPrompt(
    `I'm on this page. Answer my next question based on it.\n\nTitle: ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 6000)}`
  );
});

// --- Send ---

sendBtn.addEventListener("click", () => {
  sendPrompt(promptEl.value);
  promptEl.value = "";
});

promptEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendBtn.click();
  }
});

// --- Init ---
connect();
