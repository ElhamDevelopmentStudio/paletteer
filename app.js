(() => {
  "use strict";

  const STORAGE_KEY = "paletteer:v1";
  const MAX_COLORS = 10;
  const MIN_COLORS = 2;

  // ---------- Color utilities ----------
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  const normalizeHex = (v) => {
    if (!v) return null;
    let s = String(v).trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(s)) s = s.split("").map((c) => c + c).join("");
    if (/^[0-9a-f]{6}$/i.test(s)) return "#" + s.toLowerCase();
    return null;
  };

  const hexToRgb = (hex) => {
    const h = normalizeHex(hex);
    if (!h) return null;
    const n = parseInt(h.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  };

  const rgbToHex = ({ r, g, b }) =>
    "#" + [r, g, b].map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")).join("");

  const rgbToHsl = ({ r, g, b }) => {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break;
        case gn: h = (bn - rn) / d + 2; break;
        case bn: h = (rn - gn) / d + 4; break;
      }
      h /= 6;
    }
    return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
  };

  const hslToRgb = ({ h, s, l }) => {
    const hn = (h % 360 + 360) % 360 / 360;
    const sn = clamp(s, 0, 100) / 100;
    const ln = clamp(l, 0, 100) / 100;
    if (sn === 0) {
      const v = Math.round(ln * 255);
      return { r: v, g: v, b: v };
    }
    const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
    const p = 2 * ln - q;
    const hueToRgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return {
      r: Math.round(hueToRgb(hn + 1 / 3) * 255),
      g: Math.round(hueToRgb(hn) * 255),
      b: Math.round(hueToRgb(hn - 1 / 3) * 255),
    };
  };

  const relLuminance = ({ r, g, b }) => {
    const channel = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };

  const contrastRatio = (a, b) => {
    const la = relLuminance(a), lb = relLuminance(b);
    const light = Math.max(la, lb), dark = Math.min(la, lb);
    return (light + 0.05) / (dark + 0.05);
  };

  const formatRgb = ({ r, g, b }) => `rgb(${r}, ${g}, ${b})`;
  const formatHsl = ({ h, s, l }) => `hsl(${h}, ${s}%, ${l}%)`;

  // ---------- State ----------
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  const defaultColors = () => [
    { id: uid(), hex: "#0f172a" },
    { id: uid(), hex: "#6366f1" },
    { id: uid(), hex: "#f472b6" },
    { id: uid(), hex: "#fbbf24" },
    { id: uid(), hex: "#f8fafc" },
  ];

  const createPalette = (overrides = {}) => ({
    id: uid(),
    name: "",
    colors: defaultColors(),
    gradient: { type: "linear", angle: 135 },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  });

  const state = {
    library: [],
    currentId: null,
    current: createPalette(),
    dirty: false,
    exportFormat: "css",
    dragIndex: null,
  };

  // ---------- Storage ----------
  const load = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data?.library)) {
        state.library = data.library.filter((p) => p && Array.isArray(p.colors) && p.colors.length >= MIN_COLORS);
      }
    } catch (err) {
      console.warn("Failed to load storage", err);
    }
  };

  const persist = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ library: state.library }));
    } catch (err) {
      toast("Could not save to local storage", "error");
    }
  };

  // ---------- DOM refs ----------
  const $ = (id) => document.getElementById(id);
  const swatchesEl = $("swatches");
  const libraryListEl = $("libraryList");
  const libraryEmptyEl = $("libraryEmpty");
  const libraryCountEl = $("libraryCount");
  const librarySearchEl = $("librarySearch");
  const paletteNameEl = $("paletteName");
  const paletteMetaEl = $("paletteMeta");
  const gradientPreviewEl = $("gradientPreview");
  const gradientTypeEl = $("gradientType");
  const gradientAngleEl = $("gradientAngle");
  const angleValueEl = $("angleValue");
  const angleFieldEl = $("angleField");
  const exportTabsEl = $("exportTabs");
  const exportCodeEl = $("exportCode");
  const a11yGridEl = $("a11yGrid");
  const toastStackEl = $("toastStack");
  const confirmModal = $("confirmModal");
  const confirmOkBtn = $("confirmOk");
  const confirmTitleEl = $("confirmTitle");
  const confirmBodyEl = $("confirmBody");

  // ---------- Toast ----------
  const toast = (msg, type = "info") => {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    const icon = type === "success"
      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
      : type === "error"
      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
      : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    el.innerHTML = `<span class="toast-icon">${icon}</span><span>${escapeHtml(msg)}</span>`;
    toastStackEl.appendChild(el);
    setTimeout(() => {
      el.classList.add("leaving");
      setTimeout(() => el.remove(), 200);
    }, 2200);
  };

  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- Confirm modal ----------
  let confirmResolver = null;
  const confirm = ({ title = "Are you sure?", body = "", okText = "Confirm", danger = false } = {}) =>
    new Promise((resolve) => {
      confirmTitleEl.textContent = title;
      confirmBodyEl.textContent = body;
      confirmOkBtn.textContent = okText;
      confirmOkBtn.classList.toggle("btn-danger", danger);
      confirmOkBtn.classList.toggle("btn-primary", !danger);
      if (danger) {
        confirmOkBtn.classList.add("btn-primary"); // ensures filled style for danger confirm
      }
      confirmModal.hidden = false;
      confirmResolver = resolve;
    });

  const closeConfirm = (result) => {
    confirmModal.hidden = true;
    if (confirmResolver) {
      confirmResolver(result);
      confirmResolver = null;
    }
  };

  confirmModal.addEventListener("click", (e) => {
    if (e.target.matches("[data-close]")) closeConfirm(false);
  });
  confirmOkBtn.addEventListener("click", () => closeConfirm(true));
  document.addEventListener("keydown", (e) => {
    if (!confirmModal.hidden && e.key === "Escape") closeConfirm(false);
  });

  // ---------- Dirty tracking ----------
  const markDirty = () => {
    state.dirty = true;
    updateMeta();
  };

  const updateMeta = () => {
    if (state.currentId && !state.dirty) {
      paletteMetaEl.textContent = "saved";
      paletteMetaEl.classList.add("saved");
    } else if (state.currentId && state.dirty) {
      paletteMetaEl.textContent = "unsaved changes";
      paletteMetaEl.classList.remove("saved");
    } else {
      paletteMetaEl.textContent = "unsaved";
      paletteMetaEl.classList.remove("saved");
    }
  };

  // ---------- Render swatches ----------
  const renderSwatches = () => {
    swatchesEl.innerHTML = "";
    state.current.colors.forEach((color, index) => {
      const rgb = hexToRgb(color.hex) || { r: 0, g: 0, b: 0 };
      const hsl = rgbToHsl(rgb);

      const card = document.createElement("div");
      card.className = "swatch";
      card.draggable = true;
      card.dataset.index = String(index);

      card.innerHTML = `
        <div class="swatch-color" style="background:${color.hex}">
          <input type="color" value="${color.hex}" data-action="pick" aria-label="Pick color" />
          <div class="swatch-drag" title="Drag to reorder" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/></svg>
          </div>
          ${state.current.colors.length > MIN_COLORS ? `
          <button class="swatch-remove" data-action="remove" aria-label="Remove color" title="Remove">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>` : ""}
        </div>
        <div class="swatch-info">
          <input type="text" class="swatch-hex" value="${color.hex.toUpperCase()}" data-action="hex" maxlength="7" spellcheck="false" />
          <div class="swatch-formats">
            <div class="swatch-format" data-action="copy" data-value="${formatRgb(rgb)}" title="Copy">
              <span class="label">rgb</span>
              <span class="value">${rgb.r}, ${rgb.g}, ${rgb.b}</span>
            </div>
            <div class="swatch-format" data-action="copy" data-value="${formatHsl(hsl)}" title="Copy">
              <span class="label">hsl</span>
              <span class="value">${hsl.h}, ${hsl.s}%, ${hsl.l}%</span>
            </div>
          </div>
        </div>
      `;
      swatchesEl.appendChild(card);
    });
  };

  swatchesEl.addEventListener("input", (e) => {
    const action = e.target.dataset.action;
    if (action === "pick") {
      const card = e.target.closest(".swatch");
      const idx = parseInt(card.dataset.index, 10);
      state.current.colors[idx].hex = e.target.value;
      const colorEl = card.querySelector(".swatch-color");
      colorEl.style.background = e.target.value;
      const hexInput = card.querySelector(".swatch-hex");
      hexInput.value = e.target.value.toUpperCase();
      markDirty();
      renderGradient();
      renderExport();
      renderA11y();
      renderSwatchFormats(card, e.target.value);
    }
  });

  swatchesEl.addEventListener("change", (e) => {
    if (e.target.dataset.action === "hex") {
      const card = e.target.closest(".swatch");
      const idx = parseInt(card.dataset.index, 10);
      const hex = normalizeHex(e.target.value);
      if (hex) {
        state.current.colors[idx].hex = hex;
      } else {
        toast("Invalid hex color", "error");
      }
      renderSwatches();
      markDirty();
      renderGradient();
      renderExport();
      renderA11y();
    }
  });

  swatchesEl.addEventListener("click", (e) => {
    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action === "remove") {
      const card = actionEl.closest(".swatch");
      const idx = parseInt(card.dataset.index, 10);
      if (state.current.colors.length <= MIN_COLORS) return;
      state.current.colors.splice(idx, 1);
      renderAll();
      markDirty();
    } else if (action === "copy") {
      copyToClipboard(actionEl.dataset.value);
    }
  });

  const renderSwatchFormats = (card, hex) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return;
    const hsl = rgbToHsl(rgb);
    const formats = card.querySelectorAll(".swatch-format");
    formats[0].dataset.value = formatRgb(rgb);
    formats[0].querySelector(".value").textContent = `${rgb.r}, ${rgb.g}, ${rgb.b}`;
    formats[1].dataset.value = formatHsl(hsl);
    formats[1].querySelector(".value").textContent = `${hsl.h}, ${hsl.s}%, ${hsl.l}%`;
  };

  // ---------- Drag & drop swatches ----------
  swatchesEl.addEventListener("dragstart", (e) => {
    const card = e.target.closest(".swatch");
    if (!card) return;
    state.dragIndex = parseInt(card.dataset.index, 10);
    card.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", String(state.dragIndex)); } catch {}
  });
  swatchesEl.addEventListener("dragend", (e) => {
    const card = e.target.closest(".swatch");
    if (card) card.classList.remove("dragging");
    swatchesEl.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
    state.dragIndex = null;
  });
  swatchesEl.addEventListener("dragover", (e) => {
    const card = e.target.closest(".swatch");
    if (!card || state.dragIndex === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    swatchesEl.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
    card.classList.add("drag-over");
  });
  swatchesEl.addEventListener("drop", (e) => {
    const card = e.target.closest(".swatch");
    if (!card || state.dragIndex === null) return;
    e.preventDefault();
    const targetIdx = parseInt(card.dataset.index, 10);
    const fromIdx = state.dragIndex;
    if (fromIdx === targetIdx) return;
    const [moved] = state.current.colors.splice(fromIdx, 1);
    state.current.colors.splice(targetIdx, 0, moved);
    renderAll();
    markDirty();
  });

  // ---------- Gradient ----------
  const buildGradientCss = () => {
    const stops = state.current.colors.map((c) => c.hex).join(", ");
    const { type, angle } = state.current.gradient;
    if (type === "radial") return `radial-gradient(circle at center, ${stops})`;
    if (type === "conic") return `conic-gradient(from ${angle}deg at 50% 50%, ${stops})`;
    return `linear-gradient(${angle}deg, ${stops})`;
  };

  const renderGradient = () => {
    gradientPreviewEl.style.background = buildGradientCss();
    angleValueEl.textContent = `${state.current.gradient.angle}°`;
    gradientTypeEl.value = state.current.gradient.type;
    gradientAngleEl.value = state.current.gradient.angle;
    angleFieldEl.style.display = state.current.gradient.type === "radial" ? "none" : "";
  };

  gradientTypeEl.addEventListener("change", () => {
    state.current.gradient.type = gradientTypeEl.value;
    renderGradient();
    renderExport();
    markDirty();
  });
  gradientAngleEl.addEventListener("input", () => {
    state.current.gradient.angle = parseInt(gradientAngleEl.value, 10);
    renderGradient();
    renderExport();
    markDirty();
  });

  // ---------- Export ----------
  const slugify = (s) =>
    (s || "palette")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "palette";

  const buildCss = () => {
    const slug = slugify(state.current.name);
    const vars = state.current.colors.map((c, i) => `  --${slug}-${i + 1}: ${c.hex};`).join("\n");
    return `:root {\n${vars}\n  --${slug}-gradient: ${buildGradientCss()};\n}`;
  };

  const buildScss = () => {
    const slug = slugify(state.current.name);
    const vars = state.current.colors.map((c, i) => `$${slug}-${i + 1}: ${c.hex};`).join("\n");
    return `${vars}\n$${slug}-gradient: ${buildGradientCss()};`;
  };

  const buildTailwind = () => {
    const slug = slugify(state.current.name);
    const entries = state.current.colors
      .map((c, i) => `        "${slug}-${i + 1}": "${c.hex}",`)
      .join("\n");
    return `// tailwind.config.js\nmodule.exports = {\n  theme: {\n    extend: {\n      colors: {\n${entries}\n      },\n      backgroundImage: {\n        "${slug}-gradient": "${buildGradientCss()}",\n      },\n    },\n  },\n};`;
  };

  const buildJson = () => {
    const data = {
      name: state.current.name || "Untitled palette",
      colors: state.current.colors.map((c) => {
        const rgb = hexToRgb(c.hex);
        const hsl = rgb ? rgbToHsl(rgb) : { h: 0, s: 0, l: 0 };
        return { hex: c.hex, rgb, hsl };
      }),
      gradient: { ...state.current.gradient, css: buildGradientCss() },
    };
    return JSON.stringify(data, null, 2);
  };

  const buildSvg = () => {
    const w = 100, h = 100;
    const total = state.current.colors.length;
    const rects = state.current.colors
      .map((c, i) => `  <rect x="${(i * w) / total}" y="0" width="${w / total}" height="${h}" fill="${c.hex}" />`)
      .join("\n");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w * 4}" height="${h * 4}">\n${rects}\n</svg>`;
  };

  const exportBuilders = {
    css: buildCss,
    scss: buildScss,
    tailwind: buildTailwind,
    json: buildJson,
    svg: buildSvg,
  };

  const renderExport = () => {
    const builder = exportBuilders[state.exportFormat] || buildCss;
    exportCodeEl.textContent = builder();
  };

  exportTabsEl.addEventListener("click", (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    exportTabsEl.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    state.exportFormat = tab.dataset.format;
    renderExport();
  });

  // ---------- Accessibility grid ----------
  const renderA11y = () => {
    a11yGridEl.innerHTML = "";
    state.current.colors.forEach((c) => {
      const rgb = hexToRgb(c.hex);
      if (!rgb) return;
      const white = { r: 255, g: 255, b: 255 };
      const black = { r: 0, g: 0, b: 0 };
      const whiteRatio = contrastRatio(rgb, white);
      const blackRatio = contrastRatio(rgb, black);

      const pairHtml = (label, ratio, fg, bg) => {
        const aaNormal = ratio >= 4.5;
        const aaLarge = ratio >= 3;
        return `
        <div class="a11y-pair" style="background:${bg};color:${fg};">
          <span class="label">${label}</span>
          <span class="a11y-badges">
            <span class="badge ${aaNormal ? "pass" : "fail"}">AA</span>
            <span class="badge ${aaLarge ? "pass" : "fail"}">AA-LG</span>
          </span>
          <span class="ratio">${ratio.toFixed(2)}</span>
        </div>`;
      };

      const row = document.createElement("div");
      row.className = "a11y-row";
      row.innerHTML = `
        <div class="a11y-head">
          <div class="a11y-chip" style="background:${c.hex}"></div>
          <span class="a11y-hex">${c.hex.toUpperCase()}</span>
        </div>
        <div class="a11y-pairs">
          ${pairHtml("on white", whiteRatio, c.hex, "#fff")}
          ${pairHtml("on black", blackRatio, c.hex, "#000")}
        </div>
      `;
      a11yGridEl.appendChild(row);
    });
  };

  // ---------- Library ----------
  const renderLibrary = () => {
    const q = (librarySearchEl.value || "").trim().toLowerCase();
    const items = state.library
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((p) => {
        if (!q) return true;
        return (p.name || "").toLowerCase().includes(q) ||
               p.colors.some((c) => c.hex.toLowerCase().includes(q));
      });
    libraryListEl.innerHTML = "";
    items.forEach((p) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.className = "library-item" + (p.id === state.currentId ? " active" : "");
      btn.dataset.id = p.id;
      btn.type = "button";
      const swatches = p.colors
        .slice(0, 8)
        .map((c) => `<div class="library-item-swatch" style="background:${c.hex}"></div>`)
        .join("");
      btn.innerHTML = `
        <div class="library-item-name">${escapeHtml(p.name || "Untitled palette")}</div>
        <div class="library-item-swatches">${swatches}</div>
      `;
      li.appendChild(btn);
      libraryListEl.appendChild(li);
    });
    libraryCountEl.textContent = String(state.library.length);
    libraryEmptyEl.classList.toggle("show", state.library.length === 0);
  };

  libraryListEl.addEventListener("click", (e) => {
    const item = e.target.closest(".library-item");
    if (!item) return;
    const id = item.dataset.id;
    openFromLibrary(id);
  });

  librarySearchEl.addEventListener("input", renderLibrary);

  const openFromLibrary = async (id) => {
    if (state.dirty && state.currentId !== id) {
      const ok = await confirm({
        title: "Discard unsaved changes?",
        body: "You have unsaved changes on the current palette. Opening another will discard them.",
        okText: "Discard & open",
        danger: true,
      });
      if (!ok) return;
    }
    const p = state.library.find((x) => x.id === id);
    if (!p) return;
    state.current = JSON.parse(JSON.stringify(p));
    state.currentId = p.id;
    state.dirty = false;
    paletteNameEl.value = p.name || "";
    renderAll();
  };

  // ---------- Actions ----------
  const newPalette = async () => {
    if (state.dirty) {
      const ok = await confirm({
        title: "Discard unsaved changes?",
        body: "Your current palette has unsaved changes.",
        okText: "Discard & continue",
        danger: true,
      });
      if (!ok) return;
    }
    state.current = createPalette();
    state.currentId = null;
    state.dirty = false;
    paletteNameEl.value = "";
    renderAll();
    paletteNameEl.focus();
  };

  const savePalette = () => {
    if (!state.current.colors.length) return;
    const name = (paletteNameEl.value || "").trim() || "Untitled palette";
    state.current.name = name;
    state.current.updatedAt = Date.now();
    if (state.currentId) {
      const i = state.library.findIndex((p) => p.id === state.currentId);
      if (i >= 0) {
        state.library[i] = JSON.parse(JSON.stringify(state.current));
        state.library[i].id = state.currentId;
      } else {
        state.current.id = state.currentId;
        state.library.push(JSON.parse(JSON.stringify(state.current)));
      }
    } else {
      const copy = JSON.parse(JSON.stringify(state.current));
      copy.createdAt = Date.now();
      state.library.push(copy);
      state.currentId = copy.id;
    }
    state.dirty = false;
    persist();
    renderLibrary();
    updateMeta();
    toast("Palette saved", "success");
  };

  const duplicatePalette = () => {
    const copy = JSON.parse(JSON.stringify(state.current));
    copy.id = uid();
    copy.name = (copy.name || "Untitled palette") + " copy";
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    copy.colors = copy.colors.map((c) => ({ ...c, id: uid() }));
    state.library.push(copy);
    state.current = JSON.parse(JSON.stringify(copy));
    state.currentId = copy.id;
    state.dirty = false;
    paletteNameEl.value = copy.name;
    persist();
    renderAll();
    toast("Palette duplicated", "success");
  };

  const deletePalette = async () => {
    if (!state.currentId) {
      newPalette();
      return;
    }
    const ok = await confirm({
      title: "Delete palette?",
      body: `“${state.current.name || "Untitled palette"}” will be removed from your library. This can't be undone.`,
      okText: "Delete",
      danger: true,
    });
    if (!ok) return;
    state.library = state.library.filter((p) => p.id !== state.currentId);
    persist();
    state.current = createPalette();
    state.currentId = null;
    state.dirty = false;
    paletteNameEl.value = "";
    renderAll();
    toast("Palette deleted");
  };

  const addColor = () => {
    if (state.current.colors.length >= MAX_COLORS) {
      toast(`Max ${MAX_COLORS} colors per palette`, "error");
      return;
    }
    const last = state.current.colors[state.current.colors.length - 1];
    const rgb = hexToRgb(last?.hex || "#888888") || { r: 136, g: 136, b: 136 };
    const hsl = rgbToHsl(rgb);
    const newHsl = { h: (hsl.h + 30) % 360, s: hsl.s, l: hsl.l };
    const newHex = rgbToHex(hslToRgb(newHsl));
    state.current.colors.push({ id: uid(), hex: newHex });
    renderAll();
    markDirty();
  };

  const randomize = () => {
    const baseHue = Math.floor(Math.random() * 360);
    const count = state.current.colors.length;
    const schemes = [
      { offsets: [-30, 0, 30, 60, 120, 150, 180, 210, 240, 300], sat: 70, light: [25, 40, 55, 70, 85] },
      { offsets: [0, 180, 90, 270, 45, 135, 225, 315, 60, 240], sat: 65, light: [30, 50, 70, 45, 80] },
      { offsets: [0, 15, -15, 30, -30, 45, -45, 60, -60, 90], sat: 60, light: [20, 35, 50, 65, 80] },
    ];
    const scheme = schemes[Math.floor(Math.random() * schemes.length)];
    for (let i = 0; i < count; i++) {
      const h = (baseHue + scheme.offsets[i % scheme.offsets.length] + 360) % 360;
      const l = scheme.light[i % scheme.light.length];
      const s = scheme.sat + Math.floor(Math.random() * 20) - 10;
      state.current.colors[i].hex = rgbToHex(hslToRgb({ h, s: clamp(s, 0, 100), l }));
    }
    renderAll();
    markDirty();
  };

  const copyToClipboard = async (text) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      toast("Copied to clipboard", "success");
    } catch (err) {
      toast("Couldn't copy — select and copy manually", "error");
    }
  };

  document.addEventListener("click", (e) => {
    const copyBtn = e.target.closest(".copy-btn");
    if (!copyBtn) return;
    const which = copyBtn.dataset.copy;
    if (which === "gradient-css") copyToClipboard(buildGradientCss());
    else if (which === "export") copyToClipboard(exportCodeEl.textContent);
  });

  // ---------- Import / Export all ----------
  const exportAll = () => {
    if (!state.library.length) {
      toast("Library is empty", "error");
      return;
    }
    const blob = new Blob([JSON.stringify({ version: 1, palettes: state.library }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `paletteer-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Exported library", "success");
  };

  const importFromFile = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const incoming = Array.isArray(data) ? data : data.palettes;
        if (!Array.isArray(incoming)) throw new Error("Invalid format");
        let added = 0;
        for (const p of incoming) {
          if (!p || !Array.isArray(p.colors)) continue;
          const clean = {
            id: uid(),
            name: String(p.name || "Imported").slice(0, 80),
            colors: p.colors
              .map((c) => ({ id: uid(), hex: normalizeHex(c?.hex || c) }))
              .filter((c) => c.hex),
            gradient: {
              type: ["linear", "radial", "conic"].includes(p.gradient?.type) ? p.gradient.type : "linear",
              angle: clamp(parseInt(p.gradient?.angle ?? 135, 10) || 135, 0, 360),
            },
            createdAt: Number(p.createdAt) || Date.now(),
            updatedAt: Date.now(),
          };
          if (clean.colors.length >= MIN_COLORS) {
            state.library.push(clean);
            added++;
          }
        }
        persist();
        renderLibrary();
        toast(added ? `Imported ${added} palette${added === 1 ? "" : "s"}` : "Nothing valid to import", added ? "success" : "error");
      } catch (err) {
        toast("Invalid JSON file", "error");
      }
    };
    reader.readAsText(file);
  };

  $("importInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) importFromFile(file);
    e.target.value = "";
  });

  // ---------- Bind top-level ----------
  $("newPaletteBtn").addEventListener("click", newPalette);
  $("saveBtn").addEventListener("click", savePalette);
  $("duplicateBtn").addEventListener("click", duplicatePalette);
  $("deleteBtn").addEventListener("click", deletePalette);
  $("addColorBtn").addEventListener("click", addColor);
  $("randomizeBtn").addEventListener("click", randomize);
  $("exportAllBtn").addEventListener("click", exportAll);
  $("importBtn").addEventListener("click", () => $("importInput").click());

  paletteNameEl.addEventListener("input", () => {
    state.current.name = paletteNameEl.value;
    markDirty();
    renderExport();
  });

  // ---------- Keyboard shortcuts ----------
  document.addEventListener("keydown", (e) => {
    const target = e.target;
    const isTyping = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      savePalette();
      return;
    }
    if (isTyping) return;
    if (e.key.toLowerCase() === "n" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      newPalette();
    } else if (e.key.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      randomize();
    }
  });

  // ---------- Warn on unsaved changes ----------
  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // ---------- Initial render ----------
  const renderAll = () => {
    renderSwatches();
    renderGradient();
    renderExport();
    renderA11y();
    renderLibrary();
    updateMeta();
  };

  load();
  // Seed with an example palette on very first use so the library isn't empty
  if (state.library.length === 0) {
    const seed = createPalette({
      name: "Sunset",
      colors: [
        { id: uid(), hex: "#1e1b4b" },
        { id: uid(), hex: "#7c3aed" },
        { id: uid(), hex: "#ec4899" },
        { id: uid(), hex: "#f59e0b" },
        { id: uid(), hex: "#fef3c7" },
      ],
      gradient: { type: "linear", angle: 135 },
    });
    state.library.push(seed);
    persist();
  }
  renderAll();
})();
