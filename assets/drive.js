(() => {
  const {
    initTheme, syncNavLinks, getApiUrl, isPlaceholderApi, getToken, clearToken,
    authHeaders, fileViewUrl, fileDownloadUrl, formatBytes, formatDate,
    fileExtension, showToast, pageHref, verifyApiConnection
  } = window.PiDrive;

  const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogv"]);
  const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"]);
  const TEXT_EXTS = new Set([
    ".txt", ".md", ".json", ".csv", ".log", ".py", ".js", ".ts", ".html",
    ".css", ".yml", ".yaml", ".sh", ".xml", ".ini", ".conf", ".env", ".sql"
  ]);

  const $ = id => document.getElementById(id);

  const state = {
    items: [],
    filter: "all",
    sort: "newest",
    view: localStorage.getItem("drive_view") || "grid",
    search: "",
    selectMode: false,
    selected: new Set(),
    lightboxNames: [],
    lightboxIndex: -1,
    pendingDeleteNames: [],
    activeUploadXhr: null
  };

  function extLower(name) {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot).toLowerCase() : "";
  }

  function fileCategory(item) {
    if (item.is_img) return "images";
    const ext = extLower(item.name);
    if (VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext)) return "media";
    return "docs";
  }

  function canPreviewNonImage(name) {
    const ext = extLower(name);
    return VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext) || ext === ".pdf" || TEXT_EXTS.has(ext);
  }

  async function loadFiles() {
    const token = getToken();
    const api = getApiUrl();
    if (!token || isPlaceholderApi(api)) {
      window.location.replace(pageHref("login"));
      return;
    }

    $("offline-banner").hidden = true;
    try {
      state.items = await verifyApiConnection(token);
      $("drive-main").hidden = false;
      const validNames = new Set(state.items.map(i => i.name));
      state.selected.forEach(name => {
        if (!validNames.has(name)) state.selected.delete(name);
      });
      renderSummary();
      renderFiles();
    } catch (err) {
      if (err.code === "UNAUTHORIZED") {
        clearToken();
        window.location.replace(pageHref("login") + "?reason=expired");
        return;
      }
      $("drive-main").hidden = false;
      $("offline-message").textContent = err.message;
      $("offline-banner").hidden = false;
    }
  }

  function renderSummary() {
    const totalFiles = state.items.length;
    let totalBytes = 0;
    let imgBytes = 0;
    let mediaBytes = 0;
    let docBytes = 0;
    let imgCount = 0;

    state.items.forEach(item => {
      const sz = item.size || 0;
      totalBytes += sz;
      const cat = fileCategory(item);
      if (cat === "images") {
        imgBytes += sz;
        imgCount += 1;
      } else if (cat === "media") {
        mediaBytes += sz;
      } else {
        docBytes += sz;
      }
    });

    $("stat-total-files").textContent = String(totalFiles);
    $("stat-total-size").textContent = formatBytes(totalBytes);
    $("stat-images-count").textContent = String(imgCount);
    $("stat-other-count").textContent = String(totalFiles - imgCount);
    $("drive-endpoint-pill").textContent = getApiUrl().replace(/^https?:\/\//, "");

    const denom = totalBytes || 1;
    $("ratio-img").style.width = ((imgBytes / denom) * 100).toFixed(1) + "%";
    $("ratio-media").style.width = ((mediaBytes / denom) * 100).toFixed(1) + "%";
    $("ratio-doc").style.width = ((docBytes / denom) * 100).toFixed(1) + "%";
  }

  function getVisibleItems() {
    const query = state.search.trim().toLowerCase();
    const list = state.items.filter(item => {
      if (state.filter !== "all" && fileCategory(item) !== state.filter) return false;
      if (query && !item.name.toLowerCase().includes(query)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (state.sort === "oldest") return a.mtime - b.mtime;
      if (state.sort === "name") return a.name.localeCompare(b.name);
      if (state.sort === "largest") return b.size - a.size;
      return b.mtime - a.mtime;
    });
    return list;
  }

  function createFileBadge(name) {
    const wrap = document.createElement("div");
    wrap.className = "file-badge";
    wrap.innerHTML = '<svg class="icon" style="width:28px;height:28px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>';
    const ext = document.createElement("span");
    ext.className = "ext-tag";
    ext.textContent = fileExtension(name);
    wrap.appendChild(ext);
    return wrap;
  }

  function createThumbnail(item, imageNames) {
    const img = document.createElement("img");
    img.className = "thumb-img";
    img.loading = "lazy";
    img.alt = item.name;
    img.src = fileViewUrl(item.name);
    img.onerror = () => {
      const parent = img.closest(".thumb-wrap, .list-thumb");
      if (parent) {
        parent.textContent = "";
        parent.appendChild(createFileBadge(item.name));
      }
    };

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thumb-btn";
    btn.title = "View " + item.name;
    btn.onclick = () => openLightbox(item.name, imageNames);
    btn.appendChild(img);
    return btn;
  }

  function syncBatchBar() {
    $("batch-bar").hidden = !state.selectMode;
    $("select-mode-btn").classList.toggle("btn-primary", state.selectMode);
    $("select-mode-btn").textContent = state.selectMode ? "Done" : "Select";
    const count = state.selected.size;
    $("batch-count").textContent = count + (count === 1 ? " file selected" : " files selected");
    $("batch-delete-btn").disabled = count === 0;
  }

  function toggleSelection(name, checked) {
    if (checked) state.selected.add(name);
    else state.selected.delete(name);
    syncBatchBar();
  }

  function renderFiles() {
    const container = $("files-container");
    const empty = $("empty-state");
    const visible = getVisibleItems();
    const visibleImages = visible.filter(i => i.is_img).map(i => i.name);

    syncBatchBar();
    container.textContent = "";
    container.className = state.view === "list" ? "files-list" : "files-grid";

    if (!visible.length) {
      empty.hidden = false;
      empty.textContent = "";
      const h3 = document.createElement("h3");
      const p = document.createElement("p");
      if (!state.items.length) {
        h3.textContent = "Your Raspberry Pi drive is empty";
        p.textContent = "Drag files into the dropzone above or paste an image with Ctrl+V to get started.";
        empty.append(h3, p);
      } else {
        h3.textContent = "No matching files";
        p.textContent = "No files match the current search or filter.";
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "btn";
        clearBtn.textContent = "Reset Filters";
        clearBtn.onclick = () => {
          state.search = "";
          state.filter = "all";
          $("search-input").value = "";
          $("search-clear-btn").hidden = true;
          syncFilterPills();
          renderFiles();
        };
        empty.append(h3, p, clearBtn);
      }
      return;
    }

    empty.hidden = true;

    visible.forEach(item => {
      const isSelected = state.selected.has(item.name);
      const previewable = canPreviewNonImage(item.name);

      if (state.view === "list") {
        const row = document.createElement("div");
        row.className = "list-row" + (isSelected ? " selected" : "");

        if (state.selectMode) {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = isSelected;
          cb.style.width = "18px";
          cb.style.height = "18px";
          cb.style.accentColor = "var(--accent)";
          cb.onchange = () => {
            toggleSelection(item.name, cb.checked);
            row.classList.toggle("selected", cb.checked);
          };
          row.appendChild(cb);
        }

        const thumb = document.createElement("div");
        thumb.className = "list-thumb";
        if (item.is_img) {
          thumb.appendChild(createThumbnail(item, visibleImages));
        } else {
          const ext = document.createElement("span");
          ext.className = "ext-tag";
          ext.textContent = fileExtension(item.name);
          thumb.appendChild(ext);
        }

        const info = document.createElement("div");
        info.className = "list-info";
        const nameEl = document.createElement("div");
        nameEl.className = "file-name";
        nameEl.title = item.name;
        nameEl.textContent = item.name;
        const metaEl = document.createElement("div");
        metaEl.className = "list-meta";
        metaEl.textContent = formatBytes(item.size) + " · " + formatDate(item.mtime);
        info.append(nameEl, metaEl);

        const actions = document.createElement("div");
        actions.className = "list-actions";

        if (item.is_img || previewable) {
          const viewBtn = document.createElement("button");
          viewBtn.type = "button";
          viewBtn.className = "btn btn-sm";
          viewBtn.textContent = item.is_img ? "View" : "Preview";
          viewBtn.onclick = () => item.is_img ? openLightbox(item.name, visibleImages) : openUniversalPreview(item);
          actions.appendChild(viewBtn);
        }

        const dl = document.createElement("a");
        dl.className = "btn btn-sm";
        dl.href = fileDownloadUrl(item.name);
        dl.textContent = "Download";

        const del = document.createElement("button");
        del.type = "button";
        del.className = "btn btn-sm btn-danger";
        del.textContent = "Delete";
        del.onclick = () => requestDelete([item.name]);

        actions.append(dl, del);
        row.append(thumb, info, actions);
        container.appendChild(row);
        return;
      }

      const card = document.createElement("article");
      card.className = "card" + (isSelected ? " selected" : "");

      if (state.selectMode) {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "select-check";
        cb.checked = isSelected;
        cb.setAttribute("aria-label", "Select " + item.name);
        cb.onchange = () => {
          toggleSelection(item.name, cb.checked);
          card.classList.toggle("selected", cb.checked);
        };
        card.appendChild(cb);
      }

      const thumbWrap = document.createElement("div");
      thumbWrap.className = "thumb-wrap";
      if (item.is_img) {
        thumbWrap.appendChild(createThumbnail(item, visibleImages));
      } else if (previewable) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "thumb-btn";
        btn.title = "Preview " + item.name;
        btn.onclick = () => openUniversalPreview(item);
        btn.appendChild(createFileBadge(item.name));
        thumbWrap.appendChild(btn);
      } else {
        thumbWrap.appendChild(createFileBadge(item.name));
      }

      const body = document.createElement("div");
      body.className = "card-body";

      const nameEl = document.createElement("div");
      nameEl.className = "file-name";
      nameEl.title = item.name;
      nameEl.textContent = item.name;

      const metaEl = document.createElement("div");
      metaEl.className = "file-meta";
      const sSpan = document.createElement("span");
      sSpan.textContent = formatBytes(item.size);
      const dSpan = document.createElement("span");
      dSpan.textContent = formatDate(item.mtime);
      metaEl.append(sSpan, dSpan);

      const actions = document.createElement("div");
      actions.className = "card-actions";

      const dl = document.createElement("a");
      dl.className = "btn";
      dl.href = fileDownloadUrl(item.name);
      dl.textContent = "Download";

      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-danger";
      del.textContent = "Delete";
      del.onclick = () => requestDelete([item.name]);

      actions.append(dl, del);
      body.append(nameEl, metaEl, actions);
      card.append(thumbWrap, body);
      container.appendChild(card);
    });
  }

  function uploadFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    if (state.activeUploadXhr) {
      showToast("Wait for the current upload to finish or cancel it.", "error");
      return;
    }

    const fd = new FormData();
    let totalSize = 0;
    files.forEach(file => {
      fd.append("files", file);
      totalSize += file.size || 0;
    });

    const xhr = new XMLHttpRequest();
    state.activeUploadXhr = xhr;
    const startedAt = Date.now();

    $("upload-progress").hidden = false;
    $("progress-fill").style.width = "0%";
    $("progress-label").textContent = files.length === 1 ? "Uploading " + files[0].name : "Uploading " + files.length + " files";
    $("progress-meta").textContent = "0% · 0 B / " + formatBytes(totalSize);

    xhr.open("POST", getApiUrl() + "/api/upload");
    xhr.setRequestHeader("Authorization", "Bearer " + getToken());

    xhr.upload.onprogress = event => {
      if (!event.lengthComputable) return;
      const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
      const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
      const bytesPerSec = event.loaded / elapsedSec;
      const remainingBytes = Math.max(0, event.total - event.loaded);
      const etaSec = bytesPerSec > 0 ? Math.ceil(remainingBytes / bytesPerSec) : 0;
      const etaLabel = etaSec > 0 && pct < 100 ? " · ~" + etaSec + "s left" : "";

      $("progress-fill").style.width = pct + "%";
      $("progress-meta").textContent =
        pct + "% · " + formatBytes(event.loaded) + " / " + formatBytes(event.total) +
        " · " + formatBytes(bytesPerSec) + "/s" + etaLabel;
    };

    const cleanup = () => {
      state.activeUploadXhr = null;
      $("upload-progress").hidden = true;
      $("file-input").value = "";
    };

    xhr.onload = () => {
      const status = xhr.status;
      cleanup();
      if (status === 401) {
        clearToken();
        window.location.replace(pageHref("login") + "?reason=expired");
        return;
      }
      if (status === 413) {
        showToast("Upload exceeds the 1 GB per-request limit.", "error");
        return;
      }
      if (status < 200 || status >= 300) {
        showToast("Upload failed (HTTP " + status + ").", "error");
        return;
      }
      showToast(files.length === 1 ? "Uploaded " + files[0].name : "Uploaded " + files.length + " files", "success");
      loadFiles();
    };

    xhr.onerror = () => {
      cleanup();
      showToast("Upload failed due to a network or CORS error.", "error");
    };

    xhr.onabort = () => {
      cleanup();
      showToast("Upload cancelled.");
    };

    xhr.send(fd);
  }

  function openLightbox(name, imageNames) {
    state.lightboxNames = imageNames;
    state.lightboxIndex = imageNames.indexOf(name);
    if (state.lightboxIndex < 0) return;
    $("lb-img").classList.remove("zoomed");
    $("lb-zoom").textContent = "Zoom";
    $("lightbox").hidden = false;
    document.body.style.overflow = "hidden";
    updateLightbox();
  }

  function updateLightbox() {
    const name = state.lightboxNames[state.lightboxIndex];
    if (!name) {
      closeLightbox();
      return;
    }
    const item = state.items.find(x => x.name === name);
    const counter = (state.lightboxIndex + 1) + " of " + state.lightboxNames.length;
    $("lb-title").textContent = name;
    $("lb-sub").textContent = item ? counter + " · " + formatBytes(item.size) + " · " + formatDate(item.mtime) : counter;
    $("lb-img").src = fileViewUrl(name);
    $("lb-img").alt = name;
    $("lb-download").href = fileDownloadUrl(name);
    $("lb-prev").disabled = state.lightboxIndex <= 0;
    $("lb-next").disabled = state.lightboxIndex >= state.lightboxNames.length - 1;
  }

  function stepLightbox(delta) {
    const next = state.lightboxIndex + delta;
    if (next < 0 || next >= state.lightboxNames.length) return;
    state.lightboxIndex = next;
    $("lb-img").classList.remove("zoomed");
    $("lb-zoom").textContent = "Zoom";
    updateLightbox();
  }

  function closeLightbox() {
    $("lightbox").hidden = true;
    $("lb-img").removeAttribute("src");
    document.body.style.overflow = "";
  }

  async function openUniversalPreview(item) {
    const ext = extLower(item.name);
    const body = $("preview-body");
    body.textContent = "";
    $("preview-title").textContent = item.name;
    $("preview-sub").textContent = formatBytes(item.size) + " · " + formatDate(item.mtime);
    $("preview-download").href = fileDownloadUrl(item.name);
    $("preview-modal").hidden = false;
    document.body.style.overflow = "hidden";

    if (VIDEO_EXTS.has(ext)) {
      const video = document.createElement("video");
      video.controls = true;
      video.playsInline = true;
      video.src = fileViewUrl(item.name);
      body.appendChild(video);
      return;
    }

    if (AUDIO_EXTS.has(ext)) {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = fileViewUrl(item.name);
      body.appendChild(audio);
      return;
    }

    if (ext === ".pdf") {
      const frame = document.createElement("iframe");
      frame.title = item.name;
      frame.src = fileViewUrl(item.name);
      body.appendChild(frame);
      return;
    }

    if (TEXT_EXTS.has(ext)) {
      if (item.size > 524288) {
        const note = document.createElement("p");
        note.textContent = "File is larger than 512 KB. Use Download to inspect it locally.";
        body.appendChild(note);
        return;
      }
      const pre = document.createElement("pre");
      pre.className = "preview-text";
      pre.textContent = "Loading text preview...";
      body.appendChild(pre);

      try {
        const res = await fetch(getApiUrl() + "/api/file/" + encodeURIComponent(item.name), {
          headers: authHeaders()
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        pre.textContent = await res.text();
      } catch (err) {
        pre.textContent = "Could not load text preview: " + err.message;
      }
    }
  }

  function closeUniversalPreview() {
    $("preview-modal").hidden = true;
    $("preview-body").textContent = "";
    document.body.style.overflow = "";
  }

  function requestDelete(names) {
    state.pendingDeleteNames = names;
    $("confirm-title").textContent = names.length === 1 ? "Delete file?" : "Delete " + names.length + " files?";
    $("confirm-message").textContent = names.length === 1
      ? 'Permanently delete "' + names[0] + '" from your Raspberry Pi storage?'
      : "Permanently delete " + names.length + " selected files from your Raspberry Pi storage?";
    $("confirm-modal").hidden = false;
    $("confirm-ok").disabled = false;
    $("confirm-ok").textContent = "Delete";
  }

  function closeConfirmModal() {
    state.pendingDeleteNames = [];
    $("confirm-modal").hidden = true;
  }

  async function confirmDelete() {
    const targets = [...state.pendingDeleteNames];
    if (!targets.length) return;

    $("confirm-ok").disabled = true;
    $("confirm-ok").textContent = "Deleting...";

    try {
      for (const name of targets) {
        const res = await fetch(getApiUrl() + "/api/file/" + encodeURIComponent(name), {
          method: "DELETE",
          headers: authHeaders()
        });
        if (res.status === 401) {
          clearToken();
          window.location.replace(pageHref("login") + "?reason=expired");
          return;
        }
        if (!res.ok) throw new Error("Failed deleting " + name + " (HTTP " + res.status + ")");
        state.selected.delete(name);
      }

      closeConfirmModal();
      showToast(targets.length === 1 ? "Deleted " + targets[0] : "Deleted " + targets.length + " files", "success");
      await loadFiles();

      if (!$("lightbox").hidden) {
        const remaining = getVisibleItems().filter(i => i.is_img).map(i => i.name);
        if (!remaining.length) {
          closeLightbox();
        } else {
          state.lightboxNames = remaining;
          state.lightboxIndex = Math.min(state.lightboxIndex, remaining.length - 1);
          updateLightbox();
        }
      }
    } catch (err) {
      $("confirm-ok").disabled = false;
      $("confirm-ok").textContent = "Delete";
      showToast(err.message, "error");
    }
  }

  function syncFilterPills() {
    document.querySelectorAll(".pill-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.filter === state.filter);
    });
  }

  function syncViewToggle() {
    document.querySelectorAll(".view-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.view === state.view);
    });
  }

  function init() {
    initTheme();
    syncNavLinks();
    syncViewToggle();

    $("logout-btn").onclick = () => {
      clearToken();
      window.location.href = pageHref("login");
    };

    $("refresh-btn").onclick = async () => {
      await loadFiles();
      showToast("Refreshed file list.");
    };

    $("retry-connect-btn").onclick = loadFiles;

    const dropzone = $("dropzone");
    const fileInput = $("file-input");

    $("choose-files-btn").onclick = event => {
      event.stopPropagation();
      fileInput.click();
    };
    dropzone.onclick = () => fileInput.click();
    dropzone.onkeydown = event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        fileInput.click();
      }
    };
    fileInput.onchange = event => uploadFiles(event.target.files);

    dropzone.ondragover = event => {
      event.preventDefault();
      dropzone.classList.add("over");
    };
    dropzone.ondragleave = () => dropzone.classList.remove("over");
    dropzone.ondrop = event => {
      event.preventDefault();
      dropzone.classList.remove("over");
      uploadFiles(event.dataTransfer.files);
    };

    window.addEventListener("dragover", event => event.preventDefault());
    window.addEventListener("drop", event => {
      event.preventDefault();
      const dropped = event.dataTransfer && event.dataTransfer.files;
      if (dropped && dropped.length && !dropzone.contains(event.target)) {
        uploadFiles(dropped);
      }
    });

    $("cancel-upload-btn").onclick = () => {
      if (state.activeUploadXhr) state.activeUploadXhr.abort();
    };

    $("search-input").oninput = event => {
      state.search = event.target.value;
      $("search-clear-btn").hidden = !state.search;
      renderFiles();
    };
    $("search-clear-btn").onclick = () => {
      state.search = "";
      $("search-input").value = "";
      $("search-clear-btn").hidden = true;
      renderFiles();
      $("search-input").focus();
    };

    document.querySelectorAll(".pill-btn").forEach(btn => {
      btn.onclick = () => {
        state.filter = btn.dataset.filter;
        syncFilterPills();
        renderFiles();
      };
    });

    $("sort-select").onchange = event => {
      state.sort = event.target.value;
      renderFiles();
    };

    document.querySelectorAll(".view-btn").forEach(btn => {
      btn.onclick = () => {
        state.view = btn.dataset.view;
        localStorage.setItem("drive_view", state.view);
        syncViewToggle();
        renderFiles();
      };
    });

    $("select-mode-btn").onclick = () => {
      state.selectMode = !state.selectMode;
      if (!state.selectMode) state.selected.clear();
      renderFiles();
    };
    $("batch-all-btn").onclick = () => {
      getVisibleItems().forEach(i => state.selected.add(i.name));
      renderFiles();
    };
    $("batch-clear-btn").onclick = () => {
      state.selected.clear();
      renderFiles();
    };
    $("batch-delete-btn").onclick = () => {
      if (state.selected.size) requestDelete([...state.selected]);
    };

    $("lb-prev").onclick = () => stepLightbox(-1);
    $("lb-next").onclick = () => stepLightbox(1);
    $("lb-close").onclick = closeLightbox;
    $("lb-zoom").onclick = () => {
      const zoomed = $("lb-img").classList.toggle("zoomed");
      $("lb-zoom").textContent = zoomed ? "Fit" : "Zoom";
    };
    $("lb-img").onclick = () => {
      if ($("lb-img").classList.contains("zoomed")) $("lb-zoom").click();
    };
    $("lb-stage").onclick = event => {
      if (event.target === $("lb-stage")) closeLightbox();
    };
    $("lb-delete").onclick = () => {
      const name = state.lightboxNames[state.lightboxIndex];
      if (name) requestDelete([name]);
    };

    let touchStartX = 0;
    $("lb-stage").addEventListener("touchstart", e => {
      if (e.touches.length === 1) touchStartX = e.touches[0].clientX;
    }, { passive: true });
    $("lb-stage").addEventListener("touchend", e => {
      if (e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) > 48) stepLightbox(dx < 0 ? 1 : -1);
    }, { passive: true });

    $("preview-close").onclick = closeUniversalPreview;
    $("preview-modal").onclick = event => {
      if (event.target === $("preview-modal")) closeUniversalPreview();
    };

    $("confirm-cancel").onclick = closeConfirmModal;
    $("confirm-ok").onclick = confirmDelete;
    $("confirm-modal").onclick = event => {
      if (event.target === $("confirm-modal")) closeConfirmModal();
    };

    document.addEventListener("paste", event => {
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const pasted = event.clipboardData && event.clipboardData.files;
      if (pasted && pasted.length) uploadFiles(pasted);
    });

    document.addEventListener("keydown", event => {
      if (!$("confirm-modal").hidden) {
        if (event.key === "Escape") closeConfirmModal();
        return;
      }
      if (!$("preview-modal").hidden) {
        if (event.key === "Escape") closeUniversalPreview();
        return;
      }
      if (!$("lightbox").hidden) {
        if (event.key === "Escape") closeLightbox();
        else if (event.key === "ArrowLeft") stepLightbox(-1);
        else if (event.key === "ArrowRight") stepLightbox(1);
        return;
      }
      if (event.key === "/" && document.activeElement !== $("search-input")) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (tag !== "INPUT" && tag !== "SELECT" && tag !== "TEXTAREA") {
          event.preventDefault();
          $("search-input").focus();
        }
      }
    });

    loadFiles();
  }

  init();
})();

