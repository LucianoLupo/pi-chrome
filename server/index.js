import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { createInterface } from "node:readline";
import { URL } from "node:url";

const PORT = 3773;

// Auth token for bridge requests (set by pi-deep-research when spawning this process)
const BRIDGE_TOKEN = process.env.PI_CHROME_BRIDGE_TOKEN || null;

// Track connections and state
let browserWs = null; // Chrome extension background service worker
let piProcess = null; // Spawned pi RPC process
let piReadline = null; // Readline interface for pi stdout
const pendingRequests = new Map(); // Track pending HTTP requests waiting for browser responses

const http = createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  
  if (req.method === 'GET' && url.pathname === '/status') {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ 
      chromeConnected: browserWs !== null && browserWs.readyState === browserWs.OPEN 
    }));
    return;
  }
  
  if (req.method === 'POST' && url.pathname === '/action') {
    // Validate auth token if one was configured
    if (BRIDGE_TOKEN) {
      const auth = req.headers['authorization'];
      if (auth !== `Bearer ${BRIDGE_TOKEN}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
    }

    let body = '';
    req.on('data', chunk => body += chunk.toString());
    req.on('end', () => {
      try {
        const { id, action, payload } = JSON.parse(body);
        
        if (!id || !action) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Missing required fields: id, action" }));
          return;
        }
        
        if (!browserWs || browserWs.readyState !== browserWs.OPEN) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Chrome extension not connected" }));
          return;
        }
        
        // Set up timeout for this request (configurable via payload, default 30s)
        const requestTimeout = payload?.timeout || 30000;
        const timeout = setTimeout(() => {
          if (pendingRequests.has(id)) {
            pendingRequests.delete(id);
            res.writeHead(408, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Request timeout" }));
          }
        }, requestTimeout);
        
        // Store the response handler
        pendingRequests.set(id, { res, timeout });
        
        // Forward to Chrome extension
        browserWs.send(JSON.stringify({ id, action, payload }));
        
      } catch (error) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid JSON body" }));
      }
    });
    return;
  }
  
  // Default response
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("pi-chrome bridge running");
});

const wss = new WebSocketServer({ server: http });

function cleanupPiProcess() {
  if (piProcess) {
    console.log("[bridge] cleaning up pi process");
    piProcess.kill("SIGTERM");
    piProcess = null;
  }
  if (piReadline) {
    piReadline.close();
    piReadline = null;
  }
}

function spawnPiProcess() {
  if (piProcess) {
    console.log("[bridge] pi process already running");
    return;
  }
  
  console.log("[bridge] spawning pi process");
  piProcess = spawn("pi", ["--mode", "rpc", "--no-session"], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  console.log(`[bridge] spawned pi (pid ${piProcess.pid})`);

  piReadline = createInterface({ input: piProcess.stdout });

  piReadline.on("line", (line) => {
    try {
      const event = JSON.parse(line);
      // Forward pi events to all connected chat clients
      wss.clients.forEach(ws => {
        if (ws.clientType === 'chat' && ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify(event));
        }
      });
    } catch {
      // non-JSON output from pi, ignore
    }
  });

  piProcess.stderr.on("data", (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.log(`[pi stderr] ${text}`);
  });

  piProcess.on("close", (code) => {
    console.log(`[bridge] pi exited (code ${code})`);
    // Notify chat clients that pi exited
    wss.clients.forEach(ws => {
      if (ws.clientType === 'chat' && ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: "bridge_event", event: "pi_exited", code }));
      }
    });
    piProcess = null;
    piReadline = null;
  });
}

wss.on("connection", (ws) => {
  console.log("[bridge] WebSocket client connected");
  
  ws.on("message", (data) => {
    const msg = data.toString();
    try {
      const message = JSON.parse(msg);
      
      // Handle client registration
      if (message.type === 'register') {
        if (message.client === 'browser') {
          console.log("[bridge] Chrome extension background registered");
          ws.clientType = 'browser';
          browserWs = ws;
        } else if (message.client === 'chat') {
          console.log("[bridge] Chat client registered");
          ws.clientType = 'chat';
          // Spawn pi process if not already running
          if (!piProcess) {
            spawnPiProcess();
          }
        }
        return;
      }
      
      // Handle response from Chrome extension
      if (ws.clientType === 'browser' && message.id && pendingRequests.has(message.id)) {
        const { res, timeout } = pendingRequests.get(message.id);
        clearTimeout(timeout);
        pendingRequests.delete(message.id);
        
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(message.result || message));
        return;
      }
      
      // Handle pi commands from chat clients
      if (ws.clientType === 'chat' && piProcess) {
        piProcess.stdin.write(JSON.stringify(message) + "\n");
      }
      
    } catch (error) {
      console.error("[bridge] invalid JSON from client:", error.message);
    }
  });

  ws.on("close", () => {
    console.log(`[bridge] WebSocket client disconnected (type: ${ws.clientType})`);
    
    if (ws.clientType === 'browser') {
      browserWs = null;
      // Cancel any pending requests
      pendingRequests.forEach(({ res, timeout }, id) => {
        clearTimeout(timeout);
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Chrome extension disconnected" }));
      });
      pendingRequests.clear();
    } else if (ws.clientType === 'chat') {
      // Check if there are any other chat clients connected
      const chatClientsConnected = Array.from(wss.clients).some(client => 
        client.clientType === 'chat' && client !== ws && client.readyState === client.OPEN
      );
      
      if (!chatClientsConnected) {
        console.log("[bridge] no more chat clients, cleaning up pi process");
        cleanupPiProcess();
      }
    }
  });
});

// Cleanup on process exit
process.on('SIGINT', () => {
  console.log("[bridge] shutting down...");
  cleanupPiProcess();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log("[bridge] shutting down...");
  cleanupPiProcess();
  process.exit(0);
});

http.listen(PORT, () => {
  console.log(`[bridge] listening on ws://localhost:${PORT}`);
  console.log(`[bridge] HTTP endpoints: GET /status, POST /action`);
});