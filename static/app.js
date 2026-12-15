(() => {
  "use strict";

  const STORAGE_KEY = "service_map_positions_v1";
  const NODE_WIDTH = 224;
  const NODE_HEIGHT = 68;

  const isMobile = () => window.matchMedia("(max-width: 768px)").matches;

  const state = {
    topology: null,
    cronJobs: [],
    activeView: isMobile() ? "list" : "map",
    inspectorTab: "overview",
    positions: {},
    selectedId: null,
    hoveredId: null,
    activeCategory: "all",
    searchQuery: "",
    showLabels: false,
    showFlow: true,
    transform: { x: 24, y: 20, scale: 0.84 },
    autoRefreshTimer: null,
    initialFitDone: false,
  };

  const els = {
    loginOverlay: document.getElementById("loginOverlay"),
    loginForm: document.getElementById("loginForm"),
    loginUsername: document.getElementById("loginUsername"),
    loginPassword: document.getElementById("loginPassword"),
    loginError: document.getElementById("loginError"),
    logoutBtn: document.getElementById("logoutBtn"),
    tabMap: document.getElementById("tabMap"),
    tabCron: document.getElementById("tabCron"),
    mapView: document.getElementById("mapView"),
    cronView: document.getElementById("cronView"),
    filterBar: document.getElementById("filterBar"),
    cronTableBody: document.getElementById("cronTableBody"),
    cronLogPanel: document.getElementById("cronLogPanel"),
    cronLogTitle: document.getElementById("cronLogTitle"),
    cronLogContent: document.getElementById("cronLogContent"),
    closeCronLogBtn: document.getElementById("closeCronLogBtn"),
    hostMeta: document.getElementById("hostMeta"),
    onlineCount: document.getElementById("onlineCount"),
    issuesCount: document.getElementById("issuesCount"),
    issuesPill: document.getElementById("issuesPill"),
    edgesCount: document.getElementById("edgesCount"),
    searchInput: document.getElementById("searchInput"),
    categoryChips: document.getElementById("categoryChips"),
    lastUpdated: document.getElementById("lastUpdated"),
    autoRefreshChk: document.getElementById("autoRefreshChk"),
    toggleLabelsBtn: document.getElementById("toggleLabelsBtn"),
    toggleFlowBtn: document.getElementById("toggleFlowBtn"),
    fitViewBtn: document.getElementById("fitViewBtn"),
    resetLayoutBtn: document.getElementById("resetLayoutBtn"),
    refreshBtn: document.getElementById("refreshBtn"),
    viewport: document.getElementById("viewport"),
    stage: document.getElementById("stage"),
    edgesSvg: document.getElementById("edgesSvg"),
    nodesLayer: document.getElementById("nodesLayer"),
    zoomInBtn: document.getElementById("zoomInBtn"),
    zoomOutBtn: document.getElementById("zoomOutBtn"),
    zoomReadout: document.getElementById("zoomReadout"),
    edgeLegend: document.getElementById("edgeLegend"),
    inspector: document.getElementById("inspector"),
    inspCategory: document.getElementById("inspCategory"),
    inspTitle: document.getElementById("inspTitle"),
    inspectorBody: document.getElementById("inspectorBody"),
    closeInspectorBtn: document.getElementById("closeInspectorBtn"),
    listView: document.getElementById("listView"),
    mobileListContainer: document.getElementById("mobileListContainer"),
    mobileSearchBtn: document.getElementById("mobileSearchBtn"),
    mobileSearchBar: document.getElementById("mobileSearchBar"),
    mobileSearchInput: document.getElementById("mobileSearchInput"),
    mobileSearchClearBtn: document.getElementById("mobileSearchClearBtn"),
    mobileRefreshBtn: document.getElementById("mobileRefreshBtn"),
    mobileMenuBtn: document.getElementById("mobileMenuBtn"),
    mobileMenuBackdrop: document.getElementById("mobileMenuBackdrop"),
    closeMobileMenuBtn: document.getElementById("closeMobileMenuBtn"),
    mobileHostCard: document.getElementById("mobileHostCard"),
    mToggleLabelsBtn: document.getElementById("mToggleLabelsBtn"),
    mToggleFlowBtn: document.getElementById("mToggleFlowBtn"),
    mFitViewBtn: document.getElementById("mFitViewBtn"),
    mResetLayoutBtn: document.getElementById("mResetLayoutBtn"),
    mAutoRefreshChk: document.getElementById("mAutoRefreshChk"),
    mLogoutBtn: document.getElementById("mLogoutBtn"),
    mTabList: document.getElementById("mTabList"),
    mTabMap: document.getElementById("mTabMap"),
    mTabCron: document.getElementById("mTabCron"),
  };

  function showLogin(msg = "") {
    els.loginOverlay.classList.remove("hidden");
    if (msg) {
      els.loginError.textContent = msg;
      els.loginError.classList.remove("hidden");
    } else {
      els.loginError.classList.add("hidden");
    }
    setTimeout(() => els.loginUsername.focus(), 50);
  }

  function hideLogin() {
    els.loginOverlay.classList.add("hidden");
    els.loginUsername.value = "";
    els.loginPassword.value = "";
    els.loginError.classList.add("hidden");
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, { cache: "no-store", ...options });
    if (res.status === 401 && !url.includes("/api/login")) {
      showLogin();
      throw new Error("UNAUTHORIZED");
    }
    return res;
  }

  function loadSavedPositions() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      state.positions = raw ? JSON.parse(raw) : {};
    } catch {
      state.positions = {};
    }
  }

  function savePositions() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.positions));
    } catch {
      // ignore quota
    }
  }

  function getNodePos(node) {
    const saved = state.positions[node.id];
    return saved ? { x: saved.x, y: saved.y } : { x: node.x, y: node.y };
  }

  function applyTransform() {
    const { x, y, scale } = state.transform;
    els.stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    els.zoomReadout.textContent = `${Math.round(scale * 100)}%`;
  }

  function zoomAt(factor, clientX, clientY) {
    const rect = els.viewport.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const oldScale = state.transform.scale;
    const newScale = Math.min(1.8, Math.max(0.35, oldScale * factor));
    if (newScale === oldScale) return;

    const worldX = (px - state.transform.x) / oldScale;
    const worldY = (py - state.transform.y) / oldScale;
    state.transform.scale = newScale;
    state.transform.x = px - worldX * newScale;
    state.transform.y = py - worldY * newScale;
    applyTransform();
  }

  function fitToScreen() {
    if (!state.topology || !state.topology.nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of state.topology.nodes) {
      const p = getNodePos(node);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + NODE_WIDTH);
      maxY = Math.max(maxY, p.y + NODE_HEIGHT);
    }
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pad = 48;
    const contentW = Math.max(200, maxX - minX);
    const contentH = Math.max(200, maxY - minY);
    const scale = Math.min(
      1.1,
      Math.max(0.35, Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH))
    );
    state.transform.scale = scale;
    state.transform.x = (rect.width - contentW * scale) / 2 - minX * scale;
    state.transform.y = (rect.height - contentH * scale) / 2 - minY * scale;
    applyTransform();
  }

  function nodeMatchesFilter(node) {
    if (state.activeCategory !== "all" && node.category !== state.activeCategory) {
      return false;
    }
    if (!state.searchQuery) return true;
    const q = state.searchQuery.toLowerCase();
    const hay = [
      node.name,
      node.subtitle || "",
      node.container || "",
      node.unit || "",
      ...(node.ports || []),
      ...(node.domains || []),
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  }

  function getConnectedSet(focusId) {
    if (!focusId || !state.topology) return null;
    const connectedNodes = new Set([focusId]);
    const connectedEdges = new Set();
    state.topology.edges.forEach((edge, idx) => {
      if (edge.source === focusId || edge.target === focusId) {
        connectedEdges.add(idx);
        connectedNodes.add(edge.source);
        connectedNodes.add(edge.target);
      }
    });
    return { connectedNodes, connectedEdges };
  }

  function renderHeaderAndFilters() {
    const { host, summary, categories, edge_types, generated_at, elapsed_ms } = state.topology;
    els.hostMeta.textContent =
      `${host.hostname} · Load ${host.load} · RAM ${host.mem_used_gb}/${host.mem_total_gb}G (${host.mem_pct}%) · Disk ${host.disk_pct}% · up ${host.uptime}`;
    els.onlineCount.textContent = summary.online;
    els.edgesCount.textContent = summary.total_edges;
    if (summary.issues > 0) {
      els.issuesCount.textContent = summary.issues;
      els.issuesPill.classList.remove("hidden");
    } else {
      els.issuesPill.classList.add("hidden");
    }

    const dt = new Date(generated_at);
    els.lastUpdated.textContent = `${dt.toLocaleTimeString("ru-RU")} (${elapsed_ms}мс)`;

    els.categoryChips.innerHTML = "";
    const allBtn = document.createElement("button");
    allBtn.className = `chip ${state.activeCategory === "all" ? "active" : ""}`;
    allBtn.textContent = `Все (${summary.total_nodes})`;
    allBtn.addEventListener("click", () => {
      state.activeCategory = "all";
      renderAll();
    });
    els.categoryChips.appendChild(allBtn);

    for (const [key, cat] of Object.entries(categories)) {
      const count = state.topology.nodes.filter((n) => n.category === key).length;
      const chip = document.createElement("button");
      chip.className = `chip ${state.activeCategory === key ? "active" : ""}`;
      chip.style.setProperty("--chip-color", cat.color);
      chip.innerHTML = `<span class="chip-swatch"></span>${cat.label} (${count})`;
      chip.addEventListener("click", () => {
        state.activeCategory = state.activeCategory === key ? "all" : key;
        renderAll();
      });
      els.categoryChips.appendChild(chip);
    }

    if (summary.hidden > 0) {
      const restoreChip = document.createElement("button");
      restoreChip.className = "chip";
      restoreChip.textContent = `Скрытые (${summary.hidden}) — вернуть`;
      restoreChip.addEventListener("click", async () => {
        await apiFetch("./api/node/restore-hidden", { method: "POST" });
        await fetchTopology(false);
      });
      els.categoryChips.appendChild(restoreChip);
    }

    els.edgeLegend.innerHTML = "";
    for (const et of Object.values(edge_types)) {
      const item = document.createElement("div");
      item.className = "legend-item";
      item.innerHTML = `<span class="legend-line" style="background:${et.color}"></span><span>${et.label}</span>`;
      els.edgeLegend.appendChild(item);
    }
  }

  function computeEdgeGeometry(srcPos, dstPos) {
    const sx = srcPos.x + NODE_WIDTH;
    const sy = srcPos.y + NODE_HEIGHT / 2;
    const tx = dstPos.x;
    const ty = dstPos.y + NODE_HEIGHT / 2;

    if (dstPos.x >= srcPos.x + NODE_WIDTH * 0.45) {
      const dx = Math.max(60, Math.abs(tx - sx) * 0.5);
      const d = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
      return { d, lx: (sx + tx) / 2, ly: (sy + ty) / 2 };
    }

    const s2x = srcPos.x + NODE_WIDTH / 2;
    const s2y = srcPos.y + (dstPos.y >= srcPos.y ? NODE_HEIGHT : 0);
    const t2x = dstPos.x + NODE_WIDTH / 2;
    const t2y = dstPos.y + (dstPos.y >= srcPos.y ? 0 : NODE_HEIGHT);
    const dy = Math.max(50, Math.abs(t2y - s2y) * 0.45);
    const c1y = dstPos.y >= srcPos.y ? s2y + dy : s2y - dy;
    const c2y = dstPos.y >= srcPos.y ? t2y - dy : t2y + dy;
    const d = `M ${s2x} ${s2y} C ${s2x} ${c1y}, ${t2x} ${c2y}, ${t2x} ${t2y}`;
    return { d, lx: (s2x + t2x) / 2, ly: (s2y + t2y) / 2 };
  }

  function renderEdges() {
    const { nodes, edges, edge_types } = state.topology;
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const focusId = state.hoveredId || state.selectedId;
    const focus = getConnectedSet(focusId);

    const svgNS = "http://www.w3.org/2000/svg";
    els.edgesSvg.innerHTML = "";

    const defs = document.createElementNS(svgNS, "defs");
    for (const [etype, meta] of Object.entries(edge_types)) {
      const marker = document.createElementNS(svgNS, "marker");
      marker.setAttribute("id", `arrow-${etype}`);
      marker.setAttribute("viewBox", "0 0 10 10");
      marker.setAttribute("refX", "8");
      marker.setAttribute("refY", "5");
      marker.setAttribute("markerWidth", "6");
      marker.setAttribute("markerHeight", "6");
      marker.setAttribute("orient", "auto-start-reverse");
      const poly = document.createElementNS(svgNS, "path");
      poly.setAttribute("d", "M 0 1.5 L 8.5 5 L 0 8.5 z");
      poly.setAttribute("fill", meta.color);
      marker.appendChild(poly);
      defs.appendChild(marker);
    }
    els.edgesSvg.appendChild(defs);

    edges.forEach((edge, idx) => {
      const src = nodeMap.get(edge.source);
      const dst = nodeMap.get(edge.target);
      if (!src || !dst) return;

      const srcVisible = nodeMatchesFilter(src);
      const dstVisible = nodeMatchesFilter(dst);
      const etype = edge_types[edge.type] ? edge.type : "api";
      const color = edge_types[etype].color;

      const g = document.createElementNS(svgNS, "g");
      g.setAttribute("class", "edge-group");
      if (!srcVisible && !dstVisible) {
        g.classList.add("dimmed");
      } else if (focus) {
        if (focus.connectedEdges.has(idx)) {
          g.classList.add("highlighted");
        } else {
          g.classList.add("dimmed");
        }
      }

      const geom = computeEdgeGeometry(getNodePos(src), getNodePos(dst));

      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("class", "edge-path");
      path.setAttribute("d", geom.d);
      path.setAttribute("stroke", color);
      path.setAttribute("marker-end", `url(#arrow-${etype})`);
      g.appendChild(path);

      if (state.showFlow && (!focus || focus.connectedEdges.has(idx))) {
        const flow = document.createElementNS(svgNS, "path");
        flow.setAttribute("class", "edge-flow");
        flow.setAttribute("d", geom.d);
        flow.setAttribute("stroke", "#ffffff");
        g.appendChild(flow);
      }

      const showThisLabel =
        edge.label && (state.showLabels || (focus && focus.connectedEdges.has(idx)));
      if (showThisLabel) {
        const textLen = edge.label.length * 6.2 + 12;
        const bg = document.createElementNS(svgNS, "rect");
        bg.setAttribute("class", "edge-label-bg");
        bg.setAttribute("x", String(geom.lx - textLen / 2));
        bg.setAttribute("y", String(geom.ly - 9));
        bg.setAttribute("width", String(textLen));
        bg.setAttribute("height", "18");
        bg.setAttribute("rx", "4");
        g.appendChild(bg);

        const txt = document.createElementNS(svgNS, "text");
        txt.setAttribute("class", "edge-label-text");
        txt.setAttribute("x", String(geom.lx));
        txt.setAttribute("y", String(geom.ly));
        txt.textContent = edge.label;
        g.appendChild(txt);
      }

      els.edgesSvg.appendChild(g);
    });
  }

  function formatHttpBadge(http) {
    if (!http) return "";
    if (!http.code) {
      return `<span class="http-badge http-err" title="${escapeHtml(http.error || "Нет ответа")}">ERR</span>`;
    }
    const cls = http.code < 400 ? "http-ok" : http.code < 500 ? "http-warn" : "http-err";
    const sslText = http.ssl_days !== null && http.ssl_days !== undefined ? ` · SSL ${http.ssl_days}д` : "";
    return `<span class="http-badge ${cls}">${http.code} · ${http.latency_ms}мс${sslText}</span>`;
  }

  function renderNodes() {
    const { nodes, categories } = state.topology;
    const focusId = state.hoveredId || state.selectedId;
    const focus = getConnectedSet(focusId);

    els.nodesLayer.innerHTML = "";
    const layerHeaders = [
      { x: 60, y: 0, text: "1. Вход и сеть" },
      { x: 630, y: 0, text: "2. Веб-сервисы" },
      { x: 960, y: 0, text: "3. Движки, боты, ИИ и БД" },
      { x: 1270, y: 0, text: "4. Инфра и охрана" },
    ];
    for (const lh of layerHeaders) {
      const h = document.createElement("div");
      h.className = "layer-header";
      h.style.left = `${lh.x}px`;
      h.style.top = `${lh.y}px`;
      h.textContent = lh.text;
      els.nodesLayer.appendChild(h);
    }

    for (const node of nodes) {
      const cat = categories[node.category] || { color: "#38bdf8", bg: "#11192b" };
      const pos = getNodePos(node);
      const visible = nodeMatchesFilter(node);

      const el = document.createElement("div");
      el.className = "service-node";
      el.dataset.id = node.id;
      el.style.left = `${pos.x}px`;
      el.style.top = `${pos.y}px`;
      el.style.setProperty("--node-color", cat.color);
      el.style.setProperty("--node-bg", cat.bg);

      if (state.selectedId === node.id) el.classList.add("selected");
      if (!visible || (focus && !focus.connectedNodes.has(node.id))) {
        el.classList.add("dimmed");
      }

      const dotClass =
        node.status === "running"
          ? "dot-online"
          : node.status === "warning"
          ? "dot-warning"
          : "dot-stopped";

      el.innerHTML = `
        <div class="node-top">
          <div class="node-title-wrap">
            <span class="dot ${dotClass}" title="${escapeHtml(node.status_detail || node.status)}"></span>
            <span class="node-title" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
          </div>
          <span class="node-cat-dot" title="${escapeHtml(cat.label || "")}"></span>
        </div>
        <div class="node-subtitle" title="${escapeHtml(node.subtitle || "")}">${escapeHtml(node.subtitle || "—")}</div>
      `;

      attachNodeInteractions(el, node);
      els.nodesLayer.appendChild(el);
    }
  }

  async function loadNodeLogs(nodeId) {
    const box = document.getElementById("inspLogBox");
    if (!box) return;
    box.textContent = "Загрузка логов…";
    try {
      const res = await apiFetch(`./api/logs?id=${encodeURIComponent(nodeId)}&lines=80`);
      const data = await res.json();
      box.textContent = data.log || data.error || "(пусто)";
      box.scrollTop = box.scrollHeight;
    } catch (err) {
      if (err.message !== "UNAUTHORIZED") box.textContent = `Ошибка: ${err.message}`;
    }
  }

  async function runControlAction(nodeId, action) {
    if (action === "stop" && !confirm("Остановить этот сервис?")) return;
    const fb = document.getElementById("controlFeedback");
    if (fb) fb.textContent = `Выполняется ${action}…`;
    try {
      const res = await apiFetch("./api/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: nodeId, action }),
      });
      const data = await res.json();
      if (fb) fb.textContent = data.message || (data.ok ? "Готово" : data.error);
      await fetchTopology(false);
    } catch (err) {
      if (err.message !== "UNAUTHORIZED" && fb) fb.textContent = `Ошибка: ${err.message}`;
    }
  }

  function renderInspector() {
    if (!state.selectedId || !state.topology) {
      els.inspector.classList.add("hidden");
      return;
    }
    const node = state.topology.nodes.find((n) => n.id === state.selectedId);
    if (!node) {
      els.inspector.classList.add("hidden");
      return;
    }

    const cat = state.topology.categories[node.category] || { label: node.category, color: "#38bdf8" };
    els.inspector.classList.remove("hidden");
    els.inspCategory.textContent = cat.label;
    els.inspCategory.style.color = cat.color;
    els.inspTitle.textContent = node.name;

    const nodeMap = new Map(state.topology.nodes.map((n) => [n.id, n]));
    const incoming = state.topology.edges.filter((e) => e.target === node.id);
    const outgoing = state.topology.edges.filter((e) => e.source === node.id);

    const statusLabel =
      node.status === "running" ? "Работает" : node.status === "warning" ? "Внимание" : "Остановлен";

    const domainsHtml = (node.domains || []).length
      ? `<div>
           <div class="insp-section-title">Домены / URL</div>
           ${node.domains
             .map((d) => {
               const href = d.startsWith("http") ? d : `https://${d}`;
               return `<a class="domain-link" href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(d)} ↗</a>`;
             })
             .join("")}
         </div>`
      : "";

    const controlHtml = node.controllable
      ? `<div>
           <div class="insp-section-title">Управление</div>
           <div class="control-bar">
             <button class="btn" data-action="restart">Restart</button>
             <button class="btn" data-action="start">Start</button>
             <button class="btn btn-danger" data-action="stop">Stop</button>
           </div>
           <div class="control-feedback" id="controlFeedback"></div>
         </div>`
      : "";

    const httpInfo = node.http
      ? `<span class="insp-k">HTTP / SSL</span><span class="insp-v">${
          node.http.code ? `HTTP ${node.http.code} (${node.http.latency_ms}мс)` : escapeHtml(node.http.error || "Ошибка")
        }${node.http.ssl_days !== null && node.http.ssl_days !== undefined ? ` · SSL ${node.http.ssl_days} дн.` : ""}</span>`
      : "";

    const metricsInfo = node.metrics
      ? `<span class="insp-k">Ресурсы</span><span class="insp-v">CPU ${node.metrics.cpu_pct}% · RAM ${node.metrics.mem_mb} MB</span>`
      : "";

    const renderChainPill = (peer, edgeLabel) => {
      const pcat = state.topology.categories[peer.category] || { color: "#38bdf8" };
      const dot = peer.status === "running" ? "dot-online" : peer.status === "warning" ? "dot-warning" : "dot-stopped";
      return `<button class="chain-pill" data-jump="${escapeHtml(peer.id)}" title="${escapeHtml(edgeLabel || "")}">
                <span class="dot ${dot}"></span>
                <span>${escapeHtml(peer.name)}</span>
                <span class="node-cat-dot" style="background:${pcat.color}"></span>
              </button>`;
    };

    const inPills = incoming
      .map((e) => {
        const peer = nodeMap.get(e.source);
        return peer ? renderChainPill(peer, e.label) : "";
      })
      .filter(Boolean);

    const outPills = outgoing
      .map((e) => {
        const peer = nodeMap.get(e.target);
        return peer ? renderChainPill(peer, e.label) : "";
      })
      .filter(Boolean);

    const chainHtml = `
      <div>
        <div class="insp-section-title">Цепочка связей</div>
        <div class="chain-box">
          ${inPills.length ? `<div class="chain-row">${inPills.join("")}<span class="chain-arrow">↓</span></div>` : ""}
          <div class="chain-row">
            <span class="chain-pill current">${escapeHtml(node.name)}</span>
          </div>
          ${outPills.length ? `<div class="chain-row"><span class="chain-arrow">↓</span>${outPills.join("")}</div>` : ""}
        </div>
      </div>
    `;

    const isOverview = state.inspectorTab !== "logs";
    const tabsHtml = `
      <div class="insp-tabs">
        <button class="insp-tab ${isOverview ? "active" : ""}" data-insp-tab="overview">Обзор и управление</button>
        <button class="insp-tab ${!isOverview ? "active" : ""}" data-insp-tab="logs">Логи</button>
      </div>
    `;

    const oldTabs = els.inspector.querySelector(".insp-tabs");
    if (oldTabs) oldTabs.remove();
    els.inspector.querySelector(".inspector-header").insertAdjacentHTML("afterend", tabsHtml);
    els.inspector.querySelectorAll("[data-insp-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.inspectorTab = btn.dataset.inspTab;
        renderInspector();
      });
    });

    if (isOverview) {
      const catOptions = Object.entries(state.topology.categories)
        .map(([k, c]) => `<option value="${escapeHtml(k)}" ${k === node.category ? "selected" : ""}>${escapeHtml(c.label)}</option>`)
        .join("");

      els.inspectorBody.innerHTML = `
        ${chainHtml}
        <div>
          <div class="insp-section-title" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Описание</span>
            <span style="display:flex;gap:6px;">
              <button class="btn" id="editNodeBtn" style="height:24px;padding:0 8px;font-size:11px;">Редактировать</button>
              <button class="btn btn-danger" id="hideNodeBtn" style="height:24px;padding:0 8px;font-size:11px;">Скрыть</button>
            </span>
          </div>
          <p class="insp-desc" id="inspDescText">${escapeHtml(node.description || node.subtitle || "—")}</p>
          <form class="insp-edit-form hidden" id="editNodeForm">
            <label>Название<input type="text" id="editNodeName" value="${escapeHtml(node.name)}" required /></label>
            <label>Короткое описание (на карточке)<input type="text" id="editNodeSub" value="${escapeHtml(node.subtitle || "")}" /></label>
            <label>Категория (цвет и колонка)<select id="editNodeCat">${catOptions}</select></label>
            <div style="display:flex;gap:8px;">
              <button type="submit" class="btn btn-primary">Сохранить</button>
              <button type="button" class="btn" id="cancelEditBtn">Отмена</button>
            </div>
          </form>
        </div>
        ${controlHtml}
        <div>
          <div class="insp-section-title">Состояние</div>
          <div class="insp-kv">
            <span class="insp-k">Статус</span><span class="insp-v">${statusLabel} (${escapeHtml(node.status_detail || "")})</span>
            ${metricsInfo}
            ${httpInfo}
            <span class="insp-k">Тип</span><span class="insp-v">${escapeHtml(node.kind)}</span>
            ${node.container ? `<span class="insp-k">Контейнер</span><span class="insp-v">${escapeHtml(node.container)}</span>` : ""}
            ${node.unit ? `<span class="insp-k">Unit</span><span class="insp-v">${escapeHtml(node.unit)}</span>` : ""}
            ${(node.ports || []).length ? `<span class="insp-k">Порты</span><span class="insp-v">${escapeHtml(node.ports.join(", "))}</span>` : ""}
            ${node.path ? `<span class="insp-k">Путь</span><span class="insp-v">${escapeHtml(node.path)}</span>` : ""}
          </div>
        </div>
        ${domainsHtml}
      `;

      const editBtn = document.getElementById("editNodeBtn");
      const hideBtn = document.getElementById("hideNodeBtn");
      const editForm = document.getElementById("editNodeForm");
      const descText = document.getElementById("inspDescText");
      const cancelBtn = document.getElementById("cancelEditBtn");

      editBtn.addEventListener("click", () => {
        editForm.classList.toggle("hidden");
        descText.classList.toggle("hidden");
      });
      cancelBtn.addEventListener("click", () => {
        editForm.classList.add("hidden");
        descText.classList.remove("hidden");
      });
      editForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        await apiFetch("./api/node/override", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: node.id,
            name: document.getElementById("editNodeName").value,
            subtitle: document.getElementById("editNodeSub").value,
            category: document.getElementById("editNodeCat").value,
          }),
        });
        await fetchTopology(false);
      });
      hideBtn.addEventListener("click", async () => {
        if (!confirm(`Скрыть «${node.name}» с карты?`)) return;
        await apiFetch("./api/node/override", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: node.id, hidden: true }),
        });
        state.selectedId = null;
        await fetchTopology(false);
      });
    } else {
      els.inspectorBody.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="insp-section-title" style="margin:0;">Последние 80 строк</span>
          <button class="btn" id="refreshLogsBtn">Обновить</button>
        </div>
        <pre class="log-box" id="inspLogBox">Загрузка логов…</pre>
      `;
      const refreshLogsBtn = document.getElementById("refreshLogsBtn");
      if (refreshLogsBtn) {
        refreshLogsBtn.addEventListener("click", () => loadNodeLogs(node.id));
      }
      loadNodeLogs(node.id);
    }

    els.inspectorBody.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedId = btn.dataset.jump;
        renderAll();
      });
    });

    els.inspectorBody.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => runControlAction(node.id, btn.dataset.action));
    });
  }

  function attachNodeInteractions(el, node) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;
    let touchTapX = 0;
    let touchTapY = 0;

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.pointerType === "touch" || isMobile()) {
        touchTapX = e.clientX;
        touchTapY = e.clientY;
        return; // Allow 1-finger pan on canvas
      }
      e.stopPropagation();
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const pos = getNodePos(node);
      origX = pos.x;
      origY = pos.y;
      el.classList.add("dragging");
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = (e.clientX - startX) / state.transform.scale;
      const dy = (e.clientY - startY) / state.transform.scale;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      const nx = Math.max(0, Math.round(origX + dx));
      const ny = Math.max(0, Math.round(origY + dy));
      state.positions[node.id] = { x: nx, y: ny };
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
      renderEdges();
    });

    el.addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch" || isMobile()) {
        if (Math.abs(e.clientX - touchTapX) < 8 && Math.abs(e.clientY - touchTapY) < 8) {
          e.stopPropagation();
          state.selectedId = state.selectedId === node.id ? null : node.id;
          renderAll();
        }
        return;
      }
      if (!dragging) return;
      dragging = false;
      el.classList.remove("dragging");
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (moved) {
        savePositions();
      } else {
        state.selectedId = state.selectedId === node.id ? null : node.id;
        renderAll();
      }
    });

    el.addEventListener("mouseenter", () => {
      if (dragging) return;
      state.hoveredId = node.id;
      renderEdges();
      renderNodesHighlightOnly();
    });

    el.addEventListener("mouseleave", () => {
      if (state.hoveredId === node.id) {
        state.hoveredId = null;
        renderEdges();
        renderNodesHighlightOnly();
      }
    });
  }

  function renderNodesHighlightOnly() {
    const focusId = state.hoveredId || state.selectedId;
    const focus = getConnectedSet(focusId);
    const nodeMap = new Map(state.topology.nodes.map((n) => [n.id, n]));
    els.nodesLayer.querySelectorAll(".service-node").forEach((el) => {
      const node = nodeMap.get(el.dataset.id);
      if (!node) return;
      const visible = nodeMatchesFilter(node);
      el.classList.toggle("dimmed", !visible || (focus !== null && !focus.connectedNodes.has(node.id)));
      el.classList.toggle("selected", state.selectedId === node.id);
    });
  }

  function renderCronTable() {
    const q = state.searchQuery.toLowerCase();
    const filtered = state.cronJobs.filter((j) => {
      if (!q) return true;
      return `${j.schedule_human} ${j.schedule} ${j.command} ${j.source}`.toLowerCase().includes(q);
    });

    els.cronTableBody.innerHTML = filtered
      .map((j) => {
        const dotCls = j.status === "ok" ? "dot-online" : j.status === "error" ? "dot-stopped" : "dot-warning";
        const logBtn = j.log_path
          ? `<button class="btn" data-cron-log="${escapeHtml(j.log_path)}">Лог</button>`
          : `<span style="color:var(--text-muted)">—</span>`;
        return `
          <tr>
            <td><span class="dot ${dotCls}" title="${escapeHtml(j.status)}"></span></td>
            <td>${escapeHtml(j.schedule_human)}</td>
            <td><code>${escapeHtml(j.schedule)}</code></td>
            <td class="cron-cmd">${escapeHtml(j.command)}</td>
            <td><code>${escapeHtml(j.last_run)}</code></td>
            <td>${logBtn}</td>
          </tr>
        `;
      })
      .join("");

    els.cronTableBody.querySelectorAll("[data-cron-log]").forEach((btn) => {
      btn.addEventListener("click", () => openCronLog(btn.dataset.cronLog));
    });
  }

  async function openCronLog(path) {
    els.cronLogPanel.classList.remove("hidden");
    els.cronLogTitle.textContent = path;
    els.cronLogContent.textContent = "Загрузка…";
    try {
      const res = await apiFetch(`./api/cron/log?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      els.cronLogContent.textContent = data.log || data.error || "(пусто)";
      els.cronLogContent.scrollTop = els.cronLogContent.scrollHeight;
    } catch (err) {
      if (err.message !== "UNAUTHORIZED") els.cronLogContent.textContent = `Ошибка: ${err.message}`;
    }
  }

  function renderMobileList() {
    if (!state.topology) return;
    const { nodes, edges, categories, host } = state.topology;
    els.mobileHostCard.textContent =
      `${host.hostname} · Load ${host.load} · RAM ${host.mem_used_gb}/${host.mem_total_gb}G (${host.mem_pct}%) · Disk ${host.disk_pct}% · up ${host.uptime}`;

    const inCount = new Map();
    const outCount = new Map();
    for (const e of edges) {
      outCount.set(e.source, (outCount.get(e.source) || 0) + 1);
      inCount.set(e.target, (inCount.get(e.target) || 0) + 1);
    }

    const filtered = nodes.filter(nodeMatchesFilter);
    const byCat = new Map();
    for (const n of filtered) {
      if (!byCat.has(n.category)) byCat.set(n.category, []);
      byCat.get(n.category).push(n);
    }

    if (!filtered.length) {
      els.mobileListContainer.innerHTML = `<p style="color:var(--text-muted);text-align:center;padding:24px 0;">Ничего не найдено</p>`;
      return;
    }

    let html = "";
    for (const [catKey, cat] of Object.entries(categories)) {
      const list = byCat.get(catKey);
      if (!list || !list.length) continue;
      const cardsHtml = list
        .map((node) => {
          const dotClass =
            node.status === "running" ? "dot-online" : node.status === "warning" ? "dot-warning" : "dot-stopped";
          const totalLinks = (inCount.get(node.id) || 0) + (outCount.get(node.id) || 0);
          return `
            <button class="mobile-card" data-mobile-node="${escapeHtml(node.id)}" style="--node-color:${cat.color};--node-bg:${cat.bg};">
              <div class="mobile-card-main">
                <div class="mobile-card-title">
                  <span class="dot ${dotClass}"></span>
                  <span>${escapeHtml(node.name)}</span>
                </div>
                <div class="mobile-card-sub">${escapeHtml(node.subtitle || "—")}</div>
              </div>
              <div class="mobile-card-right">
                ${totalLinks ? `<span>${totalLinks}</span>` : ""}
                <span class="mobile-card-chevron">›</span>
              </div>
            </button>
          `;
        })
        .join("");

      html += `
        <div class="mobile-group">
          <div class="mobile-group-title">
            <span class="mobile-group-dot" style="background:${cat.color}"></span>
            <span>${escapeHtml(cat.label)} (${list.length})</span>
          </div>
          <div class="mobile-cards-grid">${cardsHtml}</div>
        </div>
      `;
    }

    els.mobileListContainer.innerHTML = html;
    els.mobileListContainer.querySelectorAll("[data-mobile-node]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedId = btn.dataset.mobileNode;
        renderInspector();
      });
    });
  }

  function switchView(view) {
    state.activeView = view;
    const isList = view === "list";
    const isMap = view === "map";
    const isCron = view === "cron";

    els.tabMap.classList.toggle("active", isMap || isList);
    els.tabCron.classList.toggle("active", isCron);
    els.mTabList.classList.toggle("active", isList);
    els.mTabMap.classList.toggle("active", isMap);
    els.mTabCron.classList.toggle("active", isCron);

    els.listView.classList.toggle("hidden", !isList);
    els.mapView.classList.toggle("hidden", !isMap);
    els.filterBar.classList.toggle("hidden", isCron);
    els.cronView.classList.toggle("hidden", !isCron);
    document.querySelectorAll(".map-only").forEach((el) => el.classList.toggle("hidden", !isMap));

    if (isCron) {
      fetchCronJobs();
    } else if (isMap && state.topology) {
      renderAll();
      if (!state.initialFitDone) {
        state.initialFitDone = true;
        fitToScreen();
      }
    } else if (isList && state.topology) {
      renderAll();
    }
  }

  function renderAll() {
    if (state.activeView === "cron") {
      renderCronTable();
      return;
    }
    if (!state.topology) return;
    renderHeaderAndFilters();
    if (state.activeView === "list") {
      renderMobileList();
    } else {
      renderNodes();
      renderEdges();
    }
    renderInspector();
  }

  function setupViewportPanZoom() {
    const pointers = new Map();
    let panning = false;
    let panStartX = 0;
    let panStartY = 0;
    let origTx = 0;
    let origTy = 0;
    let lastPinchDist = 0;

    function getPinchPair() {
      const pts = Array.from(pointers.values());
      if (pts.length < 2) return null;
      const [a, b] = pts;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      return { dist, midX, midY };
    }

    els.viewport.addEventListener("pointerdown", (e) => {
      if (e.target !== els.viewport && e.target !== els.stage && e.target !== els.nodesLayer) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        els.viewport.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (pointers.size === 1) {
        panning = true;
        panStartX = e.clientX;
        panStartY = e.clientY;
        origTx = state.transform.x;
        origTy = state.transform.y;
        els.viewport.classList.add("panning");
      } else if (pointers.size === 2) {
        panning = false;
        const pair = getPinchPair();
        lastPinchDist = pair ? pair.dist : 0;
      }
    });

    els.viewport.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size >= 2) {
        const pair = getPinchPair();
        if (pair && lastPinchDist > 0) {
          const factor = pair.dist / lastPinchDist;
          if (Math.abs(factor - 1) > 0.005) {
            zoomAt(factor, pair.midX, pair.midY);
            lastPinchDist = pair.dist;
          }
        }
        return;
      }

      if (!panning) return;
      state.transform.x = origTx + (e.clientX - panStartX);
      state.transform.y = origTy + (e.clientY - panStartY);
      applyTransform();
    });

    const endPointer = (e) => {
      const wasSingleTap =
        panning &&
        pointers.size === 1 &&
        Math.abs(e.clientX - panStartX) < 5 &&
        Math.abs(e.clientY - panStartY) < 5;
      pointers.delete(e.pointerId);
      try {
        els.viewport.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (pointers.size === 1) {
        const [rem] = Array.from(pointers.values());
        panning = true;
        panStartX = rem.x;
        panStartY = rem.y;
        origTx = state.transform.x;
        origTy = state.transform.y;
        lastPinchDist = 0;
      } else {
        panning = false;
        lastPinchDist = 0;
        els.viewport.classList.remove("panning");
      }
      if (wasSingleTap && state.selectedId) {
        state.selectedId = null;
        renderAll();
      }
    };

    els.viewport.addEventListener("pointerup", endPointer);
    els.viewport.addEventListener("pointercancel", endPointer);

    els.viewport.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        zoomAt(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );
  }

  async function fetchTopology(fitAfter = false) {
    try {
      const res = await apiFetch("./api/topology");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.topology = await res.json();
      hideLogin();
      renderAll();
      if (fitAfter && !state.initialFitDone) {
        state.initialFitDone = true;
        fitToScreen();
      }
    } catch (err) {
      if (err.message !== "UNAUTHORIZED") {
        els.hostMeta.textContent = `Ошибка загрузки: ${err.message}`;
      }
    }
  }

  async function fetchCronJobs() {
    try {
      const res = await apiFetch("./api/cron");
      const data = await res.json();
      state.cronJobs = data.jobs || [];
      renderCronTable();
    } catch {
      // handled in apiFetch
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function setupControls() {
    els.loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await fetch("./api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: els.loginUsername.value.trim(),
            password: els.loginPassword.value,
          }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          hideLogin();
          await fetchTopology(true);
        } else {
          showLogin(data.error || "Неверный пароль");
        }
      } catch (err) {
        showLogin(`Ошибка сети: ${err.message}`);
      }
    });

    els.logoutBtn.addEventListener("click", async () => {
      await fetch("./api/logout", { method: "POST" });
      showLogin();
    });

    els.tabMap.addEventListener("click", () => switchView("map"));
    els.tabCron.addEventListener("click", () => switchView("cron"));
    els.mTabList.addEventListener("click", () => switchView("list"));
    els.mTabMap.addEventListener("click", () => switchView("map"));
    els.mTabCron.addEventListener("click", () => switchView("cron"));
    els.closeCronLogBtn.addEventListener("click", () => els.cronLogPanel.classList.add("hidden"));

    els.mobileSearchBtn.addEventListener("click", () => {
      els.mobileSearchBar.classList.toggle("hidden");
      if (!els.mobileSearchBar.classList.contains("hidden")) {
        els.mobileSearchInput.focus();
      }
    });
    els.mobileSearchClearBtn.addEventListener("click", () => {
      els.mobileSearchInput.value = "";
      state.searchQuery = "";
      els.mobileSearchBar.classList.add("hidden");
      renderAll();
    });
    els.mobileSearchInput.addEventListener("input", () => {
      state.searchQuery = els.mobileSearchInput.value.trim();
      els.searchInput.value = els.mobileSearchInput.value;
      renderAll();
    });

    els.mobileRefreshBtn.addEventListener("click", () => {
      if (state.activeView === "cron") fetchCronJobs();
      else fetchTopology(false);
    });

    els.mobileMenuBtn.addEventListener("click", () => els.mobileMenuBackdrop.classList.remove("hidden"));
    els.closeMobileMenuBtn.addEventListener("click", () => els.mobileMenuBackdrop.classList.add("hidden"));
    els.mobileMenuBackdrop.addEventListener("click", (e) => {
      if (e.target === els.mobileMenuBackdrop) els.mobileMenuBackdrop.classList.add("hidden");
    });

    els.mToggleLabelsBtn.addEventListener("click", () => {
      els.toggleLabelsBtn.click();
      els.mobileMenuBackdrop.classList.add("hidden");
    });
    els.mToggleFlowBtn.addEventListener("click", () => {
      els.toggleFlowBtn.click();
      els.mobileMenuBackdrop.classList.add("hidden");
    });
    els.mFitViewBtn.addEventListener("click", () => {
      switchView("map");
      fitToScreen();
      els.mobileMenuBackdrop.classList.add("hidden");
    });
    els.mResetLayoutBtn.addEventListener("click", () => {
      els.resetLayoutBtn.click();
      els.mobileMenuBackdrop.classList.add("hidden");
    });
    els.mAutoRefreshChk.addEventListener("change", () => {
      els.autoRefreshChk.checked = els.mAutoRefreshChk.checked;
      els.autoRefreshChk.dispatchEvent(new Event("change"));
    });
    els.mLogoutBtn.addEventListener("click", () => {
      els.mobileMenuBackdrop.classList.add("hidden");
      els.logoutBtn.click();
    });

    els.searchInput.addEventListener("input", () => {
      state.searchQuery = els.searchInput.value.trim();
      renderAll();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== els.searchInput && els.loginOverlay.classList.contains("hidden")) {
        e.preventDefault();
        els.searchInput.focus();
      } else if (e.key === "Escape") {
        if (state.selectedId) {
          state.selectedId = null;
          renderAll();
        } else if (document.activeElement === els.searchInput) {
          els.searchInput.blur();
        }
      }
    });

    els.toggleLabelsBtn.addEventListener("click", () => {
      state.showLabels = !state.showLabels;
      els.toggleLabelsBtn.setAttribute("aria-pressed", String(state.showLabels));
      renderEdges();
    });

    els.toggleFlowBtn.addEventListener("click", () => {
      state.showFlow = !state.showFlow;
      els.toggleFlowBtn.setAttribute("aria-pressed", String(state.showFlow));
      renderEdges();
    });

    els.fitViewBtn.addEventListener("click", fitToScreen);

    els.resetLayoutBtn.addEventListener("click", () => {
      state.positions = {};
      localStorage.removeItem(STORAGE_KEY);
      renderAll();
      fitToScreen();
    });

    els.refreshBtn.addEventListener("click", () => {
      if (state.activeView === "cron") fetchCronJobs();
      else fetchTopology(false);
    });

    els.closeInspectorBtn.addEventListener("click", () => {
      state.selectedId = null;
      renderAll();
    });

    els.zoomInBtn.addEventListener("click", () => {
      const r = els.viewport.getBoundingClientRect();
      zoomAt(1.18, r.left + r.width / 2, r.top + r.height / 2);
    });

    els.zoomOutBtn.addEventListener("click", () => {
      const r = els.viewport.getBoundingClientRect();
      zoomAt(0.84, r.left + r.width / 2, r.top + r.height / 2);
    });

    const resetTimer = () => {
      if (state.autoRefreshTimer) clearInterval(state.autoRefreshTimer);
      if (els.autoRefreshChk.checked) {
        state.autoRefreshTimer = setInterval(() => {
          if (els.loginOverlay.classList.contains("hidden") && state.activeView !== "cron") {
            fetchTopology(false);
          }
        }, 15000);
      }
    };
    els.autoRefreshChk.addEventListener("change", resetTimer);
    resetTimer();
  }

  loadSavedPositions();
  setupViewportPanZoom();
  setupControls();
  switchView(state.activeView);
  applyTransform();
  fetchTopology(true);
})();
