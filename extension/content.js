// Deep shadow DOM query helpers
function deepQueryAll(selector, root = document) {
  const results = [...root.querySelectorAll(selector)];
  const allElements = root.querySelectorAll("*");
  for (const el of allElements) {
    if (el.shadowRoot) {
      results.push(...deepQueryAll(selector, el.shadowRoot));
    }
  }
  return results;
}

function deepQuery(selector) {
  if (!selector) return null;
  const results = deepQueryAll(selector);
  return results[0] || null;
}

function deepQueryByText(text) {
  if (!text) return null;
  const lowerText = text.toLowerCase();
  
  function search(root) {
    const all = root.querySelectorAll("input, textarea, [contenteditable], [role=textbox]");
    for (const el of all) {
      const placeholder = (el.placeholder || el.getAttribute("aria-label") || el.getAttribute("aria-placeholder") || "").toLowerCase();
      if (placeholder.includes(lowerText)) return el;
    }
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) {
        const found = search(el.shadowRoot);
        if (found) return found;
      }
    }
    return null;
  }
  
  return search(document);
}

function deepQueryClickableByText(text) {
  if (!text) return null;
  const lowerText = text.toLowerCase();
  
  function search(root) {
    const clickables = root.querySelectorAll("button, a, [role=button], sp-button, sp-action-button, [clickable]");
    for (const el of clickables) {
      const elText = (el.textContent || el.getAttribute("aria-label") || "").trim().toLowerCase();
      if (elText === lowerText || elText.includes(lowerText)) return el;
    }
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) {
        const found = search(el.shadowRoot);
        if (found) return found;
      }
    }
    return null;
  }
  
  return search(document);
}

// Console capture storage
let consoleLogs = [];
const MAX_CONSOLE_LOGS = 100;

// Override console methods to capture logs
(function setupConsoleCapture() {
  const originalLog = console.log;
  const originalWarn = console.warn;
  const originalError = console.error;
  const originalInfo = console.info;

  function captureLog(level, args) {
    const timestamp = new Date().toISOString();
    const message = Array.from(args).map(arg => 
      typeof arg === 'object' ? JSON.stringify(arg, null, 2) : String(arg)
    ).join(' ');
    
    consoleLogs.push({ level, message, timestamp });
    
    // Keep only last MAX_CONSOLE_LOGS entries
    if (consoleLogs.length > MAX_CONSOLE_LOGS) {
      consoleLogs = consoleLogs.slice(-MAX_CONSOLE_LOGS);
    }
  }

  console.log = function(...args) {
    captureLog('log', args);
    return originalLog.apply(console, args);
  };

  console.warn = function(...args) {
    captureLog('warn', args);
    return originalWarn.apply(console, args);
  };

  console.error = function(...args) {
    captureLog('error', args);
    return originalError.apply(console, args);
  };

  console.info = function(...args) {
    captureLog('info', args);
    return originalInfo.apply(console, args);
  };
})();

// Helper function to get simplified element info
function getElementInfo(element) {
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id || null,
    classes: element.className ? element.className.split(' ').filter(c => c) : [],
    text: element.textContent?.trim().slice(0, 100) || null,
    href: element.href || null,
    type: element.type || null,
    value: element.value || null,
    placeholder: element.placeholder || null,
    selector: getUniqueSelector(element)
  };
}

// Generate a unique CSS selector for an element
function getUniqueSelector(element) {
  if (element.id) {
    return `#${element.id}`;
  }
  
  let path = [];
  while (element && element.nodeType === Node.ELEMENT_NODE) {
    let selector = element.nodeName.toLowerCase();
    
    if (element.className) {
      selector += '.' + element.className.split(' ').filter(c => c).join('.');
    }
    
    // Add nth-child if needed to make unique
    let siblings = Array.from(element.parentNode?.children || []);
    let sameTagSiblings = siblings.filter(s => s.nodeName === element.nodeName);
    if (sameTagSiblings.length > 1) {
      let index = sameTagSiblings.indexOf(element) + 1;
      selector += `:nth-of-type(${index})`;
    }
    
    path.unshift(selector);
    element = element.parentElement;
    
    // Stop at body or after 5 levels to keep selector manageable
    if (!element || element.nodeName === 'BODY' || path.length >= 5) {
      break;
    }
  }
  
  return path.join(' > ');
}

// Wait for selector helper function
function waitForSelector(selector, timeout = 5000) {
  return new Promise((resolve) => {
    const element = document.querySelector(selector);
    if (element) {
      resolve({ ok: true, found: true });
      return;
    }

    const startTime = Date.now();
    const interval = setInterval(() => {
      const element = document.querySelector(selector);
      if (element) {
        clearInterval(interval);
        resolve({ ok: true, found: true });
        return;
      }

      if (Date.now() - startTime >= timeout) {
        clearInterval(interval);
        resolve({ ok: true, found: false, error: `Timeout waiting for ${selector}` });
      }
    }, 100);
  });
}

// Convert HTML element to markdown
function htmlToMarkdown(element) {
  function isHidden(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    try {
      const style = window.getComputedStyle(el);
      return style.display === "none" || style.visibility === "hidden";
    } catch { return false; }
  }

  function convertNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent.replace(/\s+/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    if (isHidden(node)) return "";

    const tag = node.tagName.toLowerCase();
    const children = Array.from(node.childNodes).map(convertNode).join("");

    switch (tag) {
      case "h1": return `\n# ${children.trim()}\n\n`;
      case "h2": return `\n## ${children.trim()}\n\n`;
      case "h3": return `\n### ${children.trim()}\n\n`;
      case "h4": return `\n#### ${children.trim()}\n\n`;
      case "h5": return `\n##### ${children.trim()}\n\n`;
      case "h6": return `\n###### ${children.trim()}\n\n`;
      case "p": return `\n${children.trim()}\n\n`;
      case "br": return "\n";
      case "hr": return "\n---\n\n";
      case "strong": case "b": return `**${children.trim()}**`;
      case "em": case "i": return `*${children.trim()}*`;
      case "code": return `\`${children.trim()}\``;
      case "pre": return `\n\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`;
      case "blockquote": return `\n> ${children.trim().replace(/\n/g, "\n> ")}\n\n`;
      case "a": {
        const href = node.getAttribute("href");
        if (!href || href.startsWith("javascript:")) return children;
        const absUrl = new URL(href, window.location.href).href;
        return `[${children.trim()}](${absUrl})`;
      }
      case "img": {
        const src = node.getAttribute("src");
        const alt = node.getAttribute("alt") || "";
        if (!src) return "";
        const absUrl = new URL(src, window.location.href).href;
        return `![${alt}](${absUrl})`;
      }
      case "ul": return `\n${Array.from(node.children).map(li => `- ${convertNode(li).trim()}`).join("\n")}\n\n`;
      case "ol": return `\n${Array.from(node.children).map((li, i) => `${i + 1}. ${convertNode(li).trim()}`).join("\n")}\n\n`;
      case "li": return children;
      case "table": {
        const rows = Array.from(node.querySelectorAll("tr"));
        if (rows.length === 0) return children;
        const tableRows = rows.map(row => {
          const cells = Array.from(row.querySelectorAll("td, th"));
          return `| ${cells.map(c => c.textContent.trim().replace(/\|/g, "\\|")).join(" | ")} |`;
        });
        if (tableRows.length > 0) {
          const firstRow = node.querySelector("tr");
          const colCount = firstRow ? firstRow.querySelectorAll("td, th").length : 1;
          const separator = `| ${Array(colCount).fill("---").join(" | ")} |`;
          tableRows.splice(1, 0, separator);
        }
        return `\n${tableRows.join("\n")}\n\n`;
      }
      case "script": case "style": case "noscript": case "iframe": return "";
      default: return children;
    }
  }

  let md = convertNode(element);
  md = md.replace(/\n{3,}/g, "\n\n").trim();
  return md;
}

// Extract metadata from page
function extractMetadata() {
  const meta = { title: document.title, url: window.location.href, author: null, date: null };

  // Try JSON-LD first
  try {
    const ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of ldScripts) {
      const data = JSON.parse(script.textContent);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (["Article", "NewsArticle", "BlogPosting", "WebPage"].includes(item["@type"])) {
          if (item.headline) meta.title = item.headline;
          if (item.author) meta.author = typeof item.author === "string" ? item.author : item.author.name || (Array.isArray(item.author) ? item.author.map(a => a.name || a).join(", ") : null);
          if (item.datePublished) meta.date = item.datePublished;
          break;
        }
      }
    }
  } catch {}

  // Fallback: OG tags
  if (!meta.author) {
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle && ogTitle.content) meta.title = meta.title || ogTitle.content;
  }

  // Fallback: meta author
  if (!meta.author) {
    const authorMeta = document.querySelector('meta[name="author"]');
    if (authorMeta) meta.author = authorMeta.content;
  }
  if (!meta.author) {
    const authorEl = document.querySelector('[rel="author"], .byline, .author, [itemprop="author"]');
    if (authorEl) meta.author = authorEl.textContent.trim();
  }

  // Fallback: date
  if (!meta.date) {
    const timeMeta = document.querySelector('meta[property="article:published_time"]');
    if (timeMeta) meta.date = timeMeta.content;
  }
  if (!meta.date) {
    const timeEl = document.querySelector("time[datetime]");
    if (timeEl) meta.date = timeEl.getAttribute("datetime");
  }

  return meta;
}

// Extract article content (Readability-style)
function extractArticleContent() {
  try {
    const clone = document.body.cloneNode(true);

    // Remove noise elements
    const noiseSelectors = "nav, footer, header, aside, .sidebar, .ad, .ads, .advertisement, .comments, .comment-section, [role='navigation'], [role='banner'], [role='complementary'], [role='contentinfo'], script, style, noscript, iframe, .cookie-banner, .modal, .popup, .social-share, .related-posts, .newsletter-signup";
    clone.querySelectorAll(noiseSelectors).forEach(el => el.remove());

    // Score candidate containers
    const candidates = clone.querySelectorAll("article, main, [role='main'], .post, .article, .entry, .content, .post-content, .article-content, .entry-content, .story-body, section, div");
    let bestScore = -Infinity;
    let bestCandidate = null;

    for (const candidate of candidates) {
      let score = 0;
      const paragraphs = candidate.querySelectorAll("p");
      score += paragraphs.length * 3;

      const textLength = candidate.textContent.trim().length;
      score += Math.min(textLength / 100, 50);

      const parentTag = candidate.tagName.toLowerCase();
      if (parentTag === "article") score += 30;
      else if (parentTag === "main" || candidate.getAttribute("role") === "main") score += 25;

      const idClass = (candidate.id + " " + candidate.className).toLowerCase();
      if (/article|post|entry|content|story|body|text/.test(idClass)) score += 15;

      if (textLength < 200) score -= 20;

      // Penalize link-heavy containers
      const linkText = Array.from(candidate.querySelectorAll("a")).reduce((sum, a) => sum + (a.textContent || "").length, 0);
      if (textLength > 0 && linkText / textLength > 0.5) score -= 30;

      if (score > bestScore) {
        bestScore = score;
        bestCandidate = candidate;
      }
    }

    if (!bestCandidate || bestScore < 5) {
      bestCandidate = clone;
    }

    const content = htmlToMarkdown(bestCandidate);
    const metadata = extractMetadata();
    const wordCount = content.split(/\s+/).filter(Boolean).length;
    const excerpt = content.slice(0, 300).replace(/\n/g, " ").trim();

    return {
      ok: true,
      title: metadata.title,
      url: metadata.url,
      author: metadata.author,
      date: metadata.date,
      content,
      wordCount,
      excerpt,
    };
  } catch (err) {
    // Fallback to basic extraction
    return {
      ok: true,
      title: document.title,
      url: window.location.href,
      author: null,
      date: null,
      content: document.body.innerText.slice(0, 50000),
      wordCount: document.body.innerText.split(/\s+/).length,
      excerpt: document.body.innerText.slice(0, 300).trim(),
      fallback: true,
    };
  }
}

// Extract Google Search results
function extractGoogleResults() {
  const results = [];
  const seen = new Set();

  // Strategy 1: Structural (durable) — find h3 elements within #rso
  const rso = document.querySelector("#rso");
  if (rso) {
    const h3s = rso.querySelectorAll("h3");
    for (const h3 of h3s) {
      // Walk up to find the result container
      let container = h3.parentElement;
      for (let i = 0; i < 5 && container && container !== rso; i++) {
        container = container.parentElement;
      }
      if (!container) continue;

      const link = h3.closest("a") || container.querySelector("a[href]");
      const href = link?.href;
      if (!href || seen.has(href) || href.includes("google.com/search")) continue;

      // Find snippet text — look for text nodes with substantial content
      let snippet = "";
      const textNodes = container.querySelectorAll("span, div");
      for (const node of textNodes) {
        const text = node.textContent.trim();
        if (text.length > 40 && text !== h3.textContent.trim() && !node.querySelector("h3")) {
          snippet = text;
          break;
        }
      }

      seen.add(href);
      results.push({
        title: h3.textContent.trim(),
        url: href,
        snippet: snippet.slice(0, 300),
      });
    }
  }

  // Strategy 2: Class-based fallback (fragile)
  if (results.length === 0) {
    const containers = document.querySelectorAll(".tF2Cxc, .g");
    for (const container of containers) {
      const h3 = container.querySelector("h3");
      const link = container.querySelector("a[href]");
      const snippetEl = container.querySelector(".VwiC3b, .IsZvec, [data-sncf]");

      const href = link?.href;
      if (!h3 || !href || seen.has(href) || href.includes("google.com/search")) continue;

      seen.add(href);
      results.push({
        title: h3.textContent.trim(),
        url: href,
        snippet: (snippetEl?.textContent || "").trim().slice(0, 300),
      });
    }
  }

  return { ok: true, results, count: results.length };
}

// Message handler
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const { action, payload } = msg;

  try {
    switch (action) {
      case "extract": {
        const title = document.title;
        const url = window.location.href;
        const meta = document.querySelector('meta[name="description"]')?.content || "";
        const text = document.body.innerText.slice(0, 12000);
        sendResponse({ ok: true, data: { title, url, meta, text } });
        break;
      }

      case "click": {
        const el =
          document.querySelector(payload.selector) ||
          [...document.querySelectorAll("a, button, [role=button]")].find(
            (e) => e.textContent.trim().toLowerCase().includes(payload.selector.toLowerCase())
          );
        if (el) {
          el.click();
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: `Element not found: ${payload.selector}` });
        }
        break;
      }

      case "type": {
        const el = document.querySelector(payload.selector);
        if (el) {
          el.focus();
          el.value = payload.text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: `Input not found: ${payload.selector}` });
        }
        break;
      }

      case "navigate": {
        window.location.href = payload.url;
        sendResponse({ ok: true });
        break;
      }

      case "scroll": {
        const dir = payload.direction || "down";
        const amount = payload.amount || 500;
        window.scrollBy(0, dir === "up" ? -amount : amount);
        sendResponse({ ok: true });
        break;
      }

      case "getConsole": {
        sendResponse({ ok: true, logs: [...consoleLogs] });
        break;
      }

      case "getElements": {
        // Get interactive elements that Pi can work with
        const interactiveSelectors = [
          'button', 'input', 'select', 'textarea', 'a[href]', 
          '[role="button"]', '[onclick]', '[role="link"]',
          '[tabindex]', 'form'
        ];
        
        const elements = [];
        interactiveSelectors.forEach(selector => {
          const found = document.querySelectorAll(selector);
          found.forEach(el => {
            // Filter out hidden elements
            const styles = window.getComputedStyle(el);
            if (styles.display !== 'none' && styles.visibility !== 'hidden') {
              elements.push(getElementInfo(el));
            }
          });
        });
        
        sendResponse({ ok: true, elements });
        break;
      }

      case "waitForSelector": {
        const selector = payload.selector;
        const timeout = payload.timeout || 5000;
        
        // Use async/await pattern but handle response properly
        waitForSelector(selector, timeout).then(result => {
          sendResponse(result);
        });
        
        // Return true to indicate we'll respond asynchronously
        return true;
      }

      case "deepClick": {
        const el = deepQuery(payload.selector) || deepQueryClickableByText(payload.text) || deepQueryByText(payload.text);
        if (el) {
          el.click();
          sendResponse({ ok: true, tag: el.tagName, text: (el.textContent || "").trim().slice(0, 50) });
        } else {
          sendResponse({ ok: false, error: `Deep element not found: ${payload.selector || payload.text}` });
        }
        break;
      }

      case "deepType": {
        const el = deepQuery(payload.selector) || deepQueryByText(payload.placeholder);
        if (el) {
          el.focus();
          el.value = payload.text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          // Also try simulating keystrokes for contenteditable / web components
          if (el.isContentEditable || el.getAttribute("contenteditable")) {
            el.textContent = payload.text;
            el.dispatchEvent(new InputEvent("input", { bubbles: true, data: payload.text }));
          }
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: `Deep element not found: ${payload.selector || payload.placeholder}` });
        }
        break;
      }

      case "execJS": {
        try {
          const result = eval(payload.code);
          sendResponse({ ok: true, result: String(result) });
        } catch (e) {
          sendResponse({ ok: false, error: e.message });
        }
        break;
      }

      case "uploadFile": {
        // Find a file input in shadow DOM and set a file via DataTransfer
        function findFileInput(root) {
          const inputs = root.querySelectorAll("input[type=file]");
          if (inputs.length) return inputs[0];
          for (const el of root.querySelectorAll("*")) {
            if (el.shadowRoot) {
              const found = findFileInput(el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }
        
        // Find a drop zone (the dashed reference area or main drop area)
        function findDropZone(root) {
          const zones = root.querySelectorAll("[data-dropzone], [class*=drop], [class*=upload], [class*=reference]");
          if (zones.length) return zones[0];
          for (const el of root.querySelectorAll("*")) {
            if (el.shadowRoot) {
              const found = findDropZone(el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }
        
        const fileInput = findFileInput(document);
        if (fileInput && payload.base64 && payload.filename) {
          // Convert base64 to File
          const binary = atob(payload.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const file = new File([bytes], payload.filename, { type: payload.mimeType || "image/png" });
          
          const dt = new DataTransfer();
          dt.items.add(file);
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event("change", { bubbles: true }));
          fileInput.dispatchEvent(new Event("input", { bubbles: true }));
          sendResponse({ ok: true, msg: "File set on input" });
        } else if (!fileInput) {
          sendResponse({ ok: false, error: "No file input found in DOM/shadow DOM" });
        } else {
          sendResponse({ ok: false, error: "Missing base64 or filename in payload" });
        }
        break;
      }

      case "extractArticle": {
        const articleResult = extractArticleContent();
        sendResponse(articleResult);
        break;
      }

      case "searchGoogle": {
        const searchResult = extractGoogleResults();
        sendResponse(searchResult);
        break;
      }

      case "deepScan": {
        const results = [];
        function scan(root, depth = 0) {
          if (depth > 6) return;
          const all = root.querySelectorAll("button, [role=button], sp-button, sp-action-button, sp-clear-button, [clickable], sp-icon, overlay-trigger");
          for (const el of all) {
            results.push({
              tag: el.tagName.toLowerCase(),
              text: (el.textContent || "").trim().slice(0, 60),
              ariaLabel: el.getAttribute("aria-label") || "",
              className: (el.className || "").toString().slice(0, 80),
              selector: el.tagName.toLowerCase(),
              shadow: depth > 0
            });
          }
          for (const el of root.querySelectorAll("*")) {
            if (el.shadowRoot) scan(el.shadowRoot, depth + 1);
          }
        }
        scan(document);
        sendResponse({ ok: true, elements: results });
        break;
      }

      default:
        sendResponse({ ok: false, error: `Unknown action: ${action}` });
    }
  } catch (err) {
    sendResponse({ ok: false, error: err.message });
  }

  return true;
});