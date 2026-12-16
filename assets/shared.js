(() => {
  const SUN_SVG = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  const MOON_SVG = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

  const DEFAULT_API = ((window.PI_DRIVE_CONFIG && window.PI_DRIVE_CONFIG.DEFAULT_API) || "https://YOUR-PI-URL").replace(/\/+$/, "");

  function getCustomApiUrl() {
    return (localStorage.getItem("pi_drive_custom_api") || "").trim().replace(/\/+$/, "");
  }

  function setCustomApiUrl(url) {
    const cleaned = (url || "").trim().replace(/\/+$/, "");
    if (!cleaned || cleaned === DEFAULT_API) {
      localStorage.removeItem("pi_drive_custom_api");
    } else {
      localStorage.setItem("pi_drive_custom_api", cleaned);
    }
  }

  function getApiUrl() {
    return getCustomApiUrl() || DEFAULT_API;
  }

  function isPlaceholderApi(url) {
    return !url || url.includes("YOUR-PI-URL");
  }

  function getToken() {
    return localStorage.getItem("tok") || sessionStorage.getItem("tok") || "";
  }

  function setToken(token, remember = true) {
    localStorage.removeItem("tok");
    sessionStorage.removeItem("tok");
    if (token) {
      (remember ? localStorage : sessionStorage).setItem("tok", token);
    }
  }

  function clearToken() {
    setToken("", true);
  }

  function authHeaders(token = getToken()) {
    return { Authorization: "Bearer " + token };
  }

  function fileViewUrl(name, token = getToken()) {
    return getApiUrl() + "/api/file/" + encodeURIComponent(name) + "?t=" + encodeURIComponent(token);
  }

  function fileDownloadUrl(name, token = getToken()) {
    return getApiUrl() + "/api/download/" + encodeURIComponent(name) + "?t=" + encodeURIComponent(token);
  }

  function applyTheme(theme) {
    const resolved = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", resolved);
    localStorage.setItem("drive_theme", resolved);
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
      btn.innerHTML = resolved === "dark" ? SUN_SVG : MOON_SVG;
      btn.setAttribute("aria-label", resolved === "dark" ? "Switch to light mode" : "Switch to dark mode");
    });
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(current === "dark" ? "light" : "dark");
  }

  function initTheme() {
    applyTheme(localStorage.getItem("drive_theme") || "dark");
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
      btn.addEventListener("click", toggleTheme);
    });
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return value + " B";
    if (value < 1048576) return (value / 1024).toFixed(1) + " KB";
    if (value < 1073741824) return (value / 1048576).toFixed(2) + " MB";
    return (value / 1073741824).toFixed(2) + " GB";
  }

  function formatDate(mtimeSeconds) {
    if (!mtimeSeconds) return "";
    return new Date(mtimeSeconds * 1000).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
  }

  function fileExtension(name) {
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || dot === name.length - 1) return "FILE";
    return name.slice(dot + 1, dot + 7).toUpperCase();
  }

  function showToast(message, type = "") {
    let stack = document.getElementById("toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "toast-stack";
      stack.className = "toast-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    const el = document.createElement("div");
    el.className = "toast" + (type ? " " + type : "");
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function useHtmlExtensions() {
    return (
      location.protocol === "file:" ||
      location.pathname.endsWith(".html") ||
      location.hostname.endsWith("github.io") ||
      location.hostname === "127.0.0.1" ||
      location.hostname === "localhost"
    );
  }

  function pageHref(name) {
    if (useHtmlExtensions()) {
      if (name === "drive" || name === "index") return "./";
      return name + ".html";
    }
    if (name === "drive" || name === "index") return "/";
    return "/" + name;
  }

  function syncNavLinks() {
    document.querySelectorAll("[data-page-link]").forEach(link => {
      link.setAttribute("href", pageHref(link.dataset.pageLink));
    });
  }

  async function verifyApiConnection(token) {
    const api = getApiUrl();
    if (isPlaceholderApi(api)) {
      const err = new Error("Replace https://YOUR-PI-URL in assets/config.js (or set a custom endpoint in Advanced).");
      err.code = "PLACEHOLDER";
      throw err;
    }

    let response;
    try {
      response = await fetch(api + "/api/files", {
        headers: token ? authHeaders(token) : {}
      });
    } catch (_networkErr) {
      const err = new Error(
        "Cannot reach " + api + ". Confirm your Pi is powered on, Tailscale Funnel is active, and ALLOWED_ORIGIN is set to " + window.location.origin + "."
      );
      err.code = "NETWORK";
      throw err;
    }

    if (response.status === 401) {
      const err = new Error("Invalid access token.");
      err.code = "UNAUTHORIZED";
      throw err;
    }
    if (!response.ok) {
      const err = new Error("Pi API returned HTTP " + response.status + ".");
      err.code = "HTTP_" + response.status;
      throw err;
    }
    return response.json();
  }

  window.PiDrive = {
    DEFAULT_API,
    getApiUrl,
    getCustomApiUrl,
    setCustomApiUrl,
    isPlaceholderApi,
    getToken,
    setToken,
    clearToken,
    authHeaders,
    fileViewUrl,
    fileDownloadUrl,
    applyTheme,
    toggleTheme,
    initTheme,
    formatBytes,
    formatDate,
    fileExtension,
    showToast,
    pageHref,
    syncNavLinks,
    verifyApiConnection
  };
})();

