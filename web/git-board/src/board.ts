import { anchor, designPreview, nearestSide, sides } from "./design-preview.ts";
import { renderPawHistory } from "./paw-history.ts";
import { outlineRows, readViews } from "./board-navigation.ts";

const NS = "http://www.w3.org/2000/svg";
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string | number): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text as string;
  return n;
};
const svg = (tag) => document.createElementNS(NS, tag);
const uid = () => crypto.randomUUID();
const clean = (item) => {
  const { replies, version, ownerId, ...rest } = item;
  return rest;
};

export function mountBoard(container, {
  boardId = "main", viewScope, apiRoot = "/api/git-boards",
  allowGitImport = false, allowLocalGitSync = true,
}: {
  boardId?: string; viewScope?: string; apiRoot?: string;
  allowGitImport?: boolean; allowLocalGitSync?: boolean;
} = {}) {
  const base = `${apiRoot}/${encodeURIComponent(boardId)}`;
  let snapshot: { revision: number; items: any[]; conflicts: any[]; git: any; viewerId?: string } = { revision: 0, items: [], conflicts: [], git: null };
  let commits = [],
    refs = [],
    tags = [],
    nextOffset = null,
    selected = null,
    mode = "select",
    arrowStart = null,
    filter = "",
    scale = 1,
    pan = { x: 160, y: 120 },
    gesture = null,
    undo = [],
    localDraft = null,
    gitGeneration = 0,
    graphOrigin = null,
    cameraInitialized = false,
    graphModel = null,
    graphRemote = null,
    commitDetails = null,
    graphFocused = false,
    nextDesignFrom = null;
  const cardTypes = ["note", "section", "commit", "design"];
  const graphCoats = new Map();
  const graphSelection: { ref?: string; sha?: string } = {};
  const root = el("section", "gb");
  root.lang = "zh-Hant";
  root.setAttribute("aria-label", "Git 白板");
  root.innerHTML = `<header class="gb-header"><div><strong>Git 白板</strong><span class="gb-sub">Git 倉庫尚未載入</span></div><div class="gb-status" role="status" aria-live="polite">連線中…</div></header><div class="gb-toolbar" role="toolbar" aria-label="畫布工具"><div class="gb-tools"></div><span class="gb-divider"></span><button type="button" data-action="undo">復原</button><button type="button" data-action="zoomout" aria-label="縮小">−</button><span class="gb-zoom">100%</span><button type="button" data-action="zoomin" aria-label="放大">＋</button><button type="button" data-action="home">重設視角</button><label class="gb-filter">標籤篩選 <select><option value="">全部標籤</option></select></label></div><div class="gb-offline" hidden role="status"></div><div class="gb-layout"><div class="gb-stage" tabindex="0" aria-label="白板畫布，拖曳空白處平移，滾輪縮放"><div class="gb-world"><div class="gb-git-tree" aria-label="畫布上的 Git 樹"></div><svg class="gb-lines" aria-hidden="true"></svg><div class="gb-items"></div></div><div class="gb-hint">貓掌：分支最新提交　·　虛線：參考關係　·　滾輪縮放</div></div><aside class="gb-side"><div class="gb-inspector"></div><div class="gb-git"></div><div class="gb-conflicts"></div></aside></div>`;
  container.replaceChildren(root);
  // The canvas remains the central work surface; side panels can be collapsed independently.
  const layout = root.querySelector<HTMLElement>(".gb-layout");
  const side = root.querySelector<HTMLElement>(".gb-side");
  const gitSide = el("aside", "gb-git-side");
  const gitContent = root.querySelector<HTMLElement>(".gb-git");
  const outline = el("div", "gb-outline");
  outline.hidden = true;
  gitSide.setAttribute("aria-label", "Git 歷史");
  gitSide.append(gitContent, outline);
  layout.prepend(gitSide);
  side.setAttribute("aria-label", "物件詳情與討論");
  const header = root.querySelector<HTMLElement>(".gb-header");
  const controls = el("div", "gb-panel-controls");
  const toggleOutline = el("button", "gb-panel-toggle", "大綱");
  const toggleGit = el("button", "gb-panel-toggle", "Git 歷史");
  const toggleInspector = el("button", "gb-panel-toggle", "物件詳情");
  toggleOutline.type = toggleGit.type = toggleInspector.type = "button";
  controls.append(toggleOutline, toggleGit, toggleInspector);
  header.append(controls);
  const panelId = `gb-panel-${uid()}`;
  gitSide.id = `${panelId}-git`;
  gitContent.id = `${panelId}-git-content`;
  side.id = `${panelId}-inspector`;
  outline.id = `${panelId}-outline`;
  toggleOutline.setAttribute("aria-controls", outline.id);
  toggleGit.setAttribute("aria-controls", gitContent.id);
  toggleInspector.setAttribute("aria-controls", side.id);
  const narrow = () => root.clientWidth < 1050;
  function panelState(which, open) {
    if (which === "inspector") {
      side.hidden = !open;
      toggleInspector.setAttribute("aria-expanded", String(open));
      if (open && narrow()) panelState("left", false);
      return;
    }
    const showOutline = open && which === "outline";
    gitSide.hidden = !open;
    gitSide.dataset.panel = showOutline ? "outline" : "git";
    outline.hidden = !showOutline;
    gitContent.hidden = !open || showOutline;
    gitSide.setAttribute("aria-label", showOutline ? "白板大綱" : "Git 歷史");
    toggleOutline.setAttribute("aria-expanded", String(showOutline));
    toggleGit.setAttribute("aria-expanded", String(open && !showOutline));
    if (open && narrow()) panelState("inspector", false);
  }
  toggleGit.addEventListener("click", () =>
    panelState("git", gitSide.hidden || gitContent.hidden),
  );
  toggleInspector.addEventListener("click", () =>
    panelState("inspector", side.hidden),
  );
  panelState("inspector", false);
  panelState("git", false);
  const panelObserver = new ResizeObserver(() => {
    if (narrow() && !gitSide.hidden && !side.hidden) {
      panelState(selected ? "inspector" : outline.hidden ? "git" : "outline", true);
    }
  });
  panelObserver.observe(root);
  const toolbarShell = root.querySelector<HTMLElement>(".gb-toolbar");
  const viewControls = el("div", "gb-view-controls");
  for (const node of [...toolbarShell.children]) {
    if (node.matches("[data-action], .gb-zoom")) viewControls.append(node);
  }
  layout.append(viewControls);
  header.append(root.querySelector(".gb-filter"));
  const $ = (s) => root.querySelector(s),
    stage = $(".gb-stage"),
    world = $(".gb-world"),
    gitTree = $(".gb-git-tree"),
    lines = $(".gb-lines"),
    items = $(".gb-items"),
    inspector = $(".gb-inspector"),
    gitPanel = $(".gb-git"),
    conflicts = $(".gb-conflicts"),
    status = $(".gb-status"),
    select = $(".gb-filter select");
  const say = (t) => {
    status.textContent = t;
  };
  const offline = $(".gb-offline");
  const serverUnavailable = () => {
    offline.hidden = false;
    offline.textContent =
      "無法連接白板伺服器。未儲存內容只留在目前頁面，重新整理或關閉頁面會遺失；不會自動重送。";
  };
  const btn = (text, fn, cls = "") => {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  };
  const outlineSearch = el("input");
  outlineSearch.type = "search";
  outlineSearch.placeholder = "文字、標籤或 SHA";
  const searchLabel = el("label", "gb-outline-search", "搜尋白板");
  searchLabel.append(outlineSearch);
  const results = el("ul", "gb-outline-results");
  const resultStatus = el("p", "gb-muted");
  resultStatus.setAttribute("role", "status");
  const viewHeader = el("h3", "", "儲存的視角");
  const viewList = el("ul", "gb-view-list");
  const viewStatus = el("p", "gb-muted");
  viewStatus.setAttribute("role", "status");
  const viewForm = el("form", "gb-view-form");
  const nameInput = el("input");
  nameInput.required = true;
  nameInput.maxLength = 50;
  nameInput.placeholder = "視角名稱";
  nameInput.setAttribute("aria-label", "視角名稱");
  const saveView = el("button", "", "儲存");
  saveView.type = "submit";
  viewForm.append(nameInput, saveView);
  outline.append(
    el("h2", "", "白板大綱"), searchLabel, resultStatus, results,
    viewHeader, viewStatus, viewForm, viewList,
  );
  const viewPrefix = typeof viewScope === "string" && viewScope
    ? `git-board-view:${encodeURIComponent(viewScope)}:${encodeURIComponent(boardId)}:`
    : null;

  toggleOutline.addEventListener("click", () => {
    const open = outline.hidden;
    panelState("outline", open);
    if (open) {
      renderOutline();
      renderViews();
      const previous = results.querySelector<HTMLElement>('[aria-current="true"]');
      (previous || outlineSearch).focus();
    }
  });
  outlineSearch.addEventListener("input", renderOutline);
  results.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const rows = [...results.querySelectorAll("button")];
    const index = rows.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = {
      ArrowDown: Math.min(rows.length - 1, index + 1),
      ArrowUp: Math.max(0, index - 1),
      Home: 0,
      End: rows.length - 1,
    }[event.key];
    rows[next].focus();
  });

  function renderOutline() {
    const rows = outlineRows(snapshot.items, outlineSearch.value);
    const focusedId = results.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.itemId
      : null;
    const isSearch = Boolean(outlineSearch.value.trim());
    resultStatus.textContent = isSearch
      ? rows.length ? `找到 ${rows.length} 個物件` : "沒有符合的物件"
      : rows.length ? "" : "這張白板還沒有物件";
    const fragment = document.createDocumentFragment();
    let focusedButton;
    for (const { item, depth, kind, title, heading } of rows) {
      const li = el("li");
      if (heading) {
        li.append(el("span", "gb-outline-group", heading));
      } else {
        const hiddenByTag = !visible(item);
        const button = btn("", () => jumpToItem(item), "gb-outline-row");
        button.dataset.itemId = item.id;
        if (item.id === focusedId) focusedButton = button;
        if (item.id === selected) button.setAttribute("aria-current", "true");
        button.style.setProperty("--outline-depth", String(Math.min(depth, 5)));
        button.append(el("span", "gb-outline-kind", kind), el("span", "gb-outline-title", title));
        if (hiddenByTag) button.append(el("small", "", "清除標籤篩選並定位"));
        li.append(button);
      }
      fragment.append(li);
    }
    results.replaceChildren(fragment);
    if (focusedId) (focusedButton || outlineSearch).focus({ preventScroll: true });
  }

  function jumpToItem(item) {
    if (!canSelect(item.id)) return;
    if (![item.x, item.y, item.w, item.h].every(Number.isFinite)) {
      resultStatus.textContent = "無法定位這個物件";
      return;
    }
    if (!visible(item)) filter = "";
    selected = item.id;
    mode = "select";
    arrowStart = null;
    if (narrow()) {
      panelState("left", false);
    } else {
      panelState("inspector", true);
    }
    scale = Math.min(
      scale,
      (stage.clientWidth - 48) / Math.max(1, item.w),
      (stage.clientHeight - 96) / Math.max(1, item.h),
    );
    scale = Math.max(0.2, scale);
    centerOn(item.x + item.w / 2, item.y + item.h / 2);
    render();
    updateTools(false);
    if (narrow()) stage.focus({ preventScroll: true });
  }

  function centerOn(x, y) {
    pan = { x: stage.clientWidth / 2 - x * scale, y: stage.clientHeight / 2 - y * scale };
    transform();
  }

  function renderViews() {
    const active = viewList.contains(document.activeElement) ? document.activeElement : null;
    viewList.replaceChildren();
    viewForm.hidden = !viewPrefix;
    nameInput.disabled = saveView.disabled = !cameraInitialized;
    if (!viewPrefix) {
      viewStatus.textContent = "目前無法使用儲存視角";
      return;
    }
    try {
      const views = readViews(localStorage, viewPrefix);
      let focusedButton;
      viewStatus.textContent = views.length ? "儲存在此瀏覽器" : "以名稱儲存目前位置、縮放與標籤";
      for (const view of views) {
        const li = el("li");
        li.dataset.viewKey = view.key;
        const restore = btn(view.name, () => restoreView(view));
        restore.disabled = !cameraInitialized;
        const remove = btn("×", () => {
          try {
            localStorage.removeItem(view.key);
            renderViews();
            nameInput.focus();
          } catch {
            viewStatus.textContent = "無法刪除視角，請檢查瀏覽器的儲存設定";
          }
        });
        remove.setAttribute("aria-label", `刪除視角 ${view.name}`);
        if (active?.parentElement.dataset.viewKey === view.key)
          focusedButton = active === active.parentElement.firstElementChild ? restore : remove;
        li.append(restore, remove);
        viewList.append(li);
      }
      if (active) (focusedButton || nameInput).focus({ preventScroll: true });
    } catch {
      viewStatus.textContent = "無法讀取視角，請檢查瀏覽器的儲存設定";
    }
  }

  viewForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name || !viewPrefix || !cameraInitialized) return;
    const x = (stage.clientWidth / 2 - pan.x) / scale;
    const y = (stage.clientHeight / 2 - pan.y) / scale;
    try {
      localStorage.setItem(viewPrefix + uid(), JSON.stringify({ name, x, y, scale, filter }));
      nameInput.value = "";
      renderViews();
    } catch {
      viewStatus.textContent = "無法儲存視角，請檢查瀏覽器的儲存設定";
    }
  });

  function restoreView(view) {
    if (narrow()) panelState("left", false);
    const missingTag = view.filter && !snapshot.items.some((item) => item.tags?.includes(view.filter));
    filter = missingTag ? "" : view.filter;
    scale = view.scale;
    centerOn(view.x, view.y);
    render();
    say(missingTag ? "已還原視角，原標籤已移除" : "已還原視角");
    if (narrow()) stage.focus({ preventScroll: true });
  }

  function onViewStorage(event) {
    if (viewPrefix && (event.key === null || event.key.startsWith(viewPrefix)) && !outline.hidden)
      renderViews();
  }
  window.addEventListener("storage", onViewStorage);
  const tools = [
    ["select", "選取"],
    ["hand", "✋ 手形"],
    ["eraser", "橡皮擦"],
    ["note", "便貼"],
    ["section", "分區"],
    ["arrow", "箭頭"],
    ["draft", "草稿箭頭"],
    ["stroke", "畫線"],
  ];
  const toolbar = $(".gb-tools");
  for (const [id, label] of tools) {
    const b = btn(label, () => {
      mode = id;
      arrowStart = null;
      updateTools();
      say(
        id === "arrow" || id === "draft"
          ? "依序選取起點與終點"
          : `已選擇${label}`,
      );
    });
    const icons = {
      select: "M4 3l15 7-7 2-2 7z",
      hand: "M8 12V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 4-3 7-7 7h-1c-3 0-5-2-7-5l-2-3a1.5 1.5 0 0 1 2-2z",
      eraser:
        "M4 14 13 5a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-8 8H8l-4-4a2 2 0 0 1 0-2zm5-5 7 7m-4 4h9",
      note: "M5 3h10l4 4v14H5z M15 3v5h4 M8 12h8 M8 16h6",
      section:
        "M4 8V4h4 M16 4h4v4 M20 16v4h-4 M8 20H4v-4 M4 11v2 M20 11v2 M11 4h2 M11 20h2",
      arrow: "M4 17 19 5 M12 5h7v7",
      draft: "M4 17 8 14 M11 11l3-3 M16 6l3-1v7",
      stroke: "M4 18c3-10 5 3 8-6s4 4 8-7",
    };
    const icon = svg("svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("gb-tool-icon");
    const path = svg("path");
    path.setAttribute("d", icons[id]);
    icon.append(path);
    const labelNode = el("span", "gb-visually-hidden", label);
    b.replaceChildren(icon, labelNode);
    b.title = label;
    b.dataset.mode = id;
    if (id === "eraser" || id === "arrow") b.classList.add("gb-group-start");
    toolbar.append(b);
  }
  const designFile = el("input");
  designFile.type = "file";
  designFile.accept = "image/png,image/jpeg,image/webp";
  designFile.hidden = true;
  toolbar.append(btn("設計稿", () => chooseDesign(), "gb-add-design"));
  root.append(designFile);
  designFile.addEventListener("change", async () => {
    const file = designFile.files[0];
    designFile.value = "";
    const previousId = nextDesignFrom;
    if (!file || !canSelect(selected)) return;
    try {
      const image = await designPreview(file);
      const item = {
        id: uid(), type: "design", text: file.name.replace(/\.[^.]+$/, "").slice(0, 120),
        x: Math.round((stage.clientWidth / 2 - pan.x) / scale),
        y: Math.round((stage.clientHeight / 2 - pan.y) / scale),
        w: 252, h: 206, tags: [], version: 0,
        design: { image, series: uid(), version: 1, date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }), reason: "" },
      };
      const result = await op("design-add", { item, ...(previousId && { previousId }) });
      if (result) {
        selected = item.id;
        mode = "select";
        updateTools();
        renderInspector();
      }
    } catch (error) {
      say(error.message);
    }
  });
  function chooseDesign(previousId = null) {
    if (localDraft) {
      say("先儲存或放棄目前的編輯，再加入設計稿。");
      return;
    }
    nextDesignFrom = previousId;
    designFile.click();
  }
  function updateTools(redraw = true) {
    toolbar
      .querySelectorAll("button[data-mode]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.mode === mode)),
      );
    stage.dataset.mode = mode;
    if (redraw) renderCanvas();
  }
  function transform() {
    world.style.transform = `translate(${pan.x}px,${pan.y}px) scale(${scale})`;
    stage.style.backgroundPosition = `${pan.x}px ${pan.y}px`;
    stage.style.backgroundSize = `${22 * scale}px ${22 * scale}px`;
    $(".gb-zoom").textContent = `${Math.round(scale * 100)}%`;
  }
  function point(e) {
    const r = stage.getBoundingClientRect();
    return {
      x: (e.clientX - r.left - pan.x) / scale,
      y: (e.clientY - r.top - pan.y) / scale,
    };
  }
  function zoom(factor, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    const next = Math.max(0.2, Math.min(3, scale * factor));
    pan.x = x - ((x - pan.x) * next) / scale;
    pan.y = y - ((y - pan.y) * next) / scale;
    scale = next;
    transform();
  }
  // 收件匣或 Discord 的「到白板看」會帶 #item=<便利貼 id>：直接移到那張並選取它。
  function linkedItem() {
    const id = new URLSearchParams(location.hash.slice(1)).get("item");
    return (id && snapshot.items.find((i) => i.id === id)) || null;
  }
  function focusPrimaryNote() {
    const notes = snapshot.items.filter((i) => i.type === "note");
    if (!notes.length) return false;
    const focus = [...notes].sort(
      (a, b) => (b.replies?.length || 0) - (a.replies?.length || 0),
    )[0];
    scale = Math.min(1, Math.max(0.2, (stage.clientWidth - 48) / focus.w));
    pan = { x: 24 - focus.x * scale, y: 110 - focus.y * scale };
    transform();
    return true;
  }
  function setSnapshot(data) {
    if (
      !data ||
      !Array.isArray(data.items) ||
      data.revision < snapshot.revision
    )
      return;
    const oldGit = JSON.stringify(snapshot.git);
    snapshot = data;
    const firstSnapshot = !cameraInitialized;
    if (firstSnapshot) {
      cameraInitialized = true;
      focusPrimaryNote();
    }
    render();
    const linked = firstSnapshot && linkedItem();
    if (linked) jumpToItem(linked);
    if (firstSnapshot && !outline.hidden) renderViews();
    if (JSON.stringify(data.git) !== oldGit) refreshGit();
  }
  async function load() {
    try {
      const r = await fetch(base);
      if (!r.ok) throw Error(`HTTP ${r.status}`);
      setSnapshot(await r.json());
      offline.hidden = true;
      say("已連線");
    } catch (e) {
      serverUnavailable();
      say(`讀取失敗：${e.message}`);
    }
  }
  async function op(kind, data, remember = true) {
    const before = data.id
      ? snapshot.items.find((i) => i.id === data.id)
      : data.item && snapshot.items.find((i) => i.id === data.item.id);
    const payload = {
      opId: uid(),
      kind,
      baseRevision: snapshot.revision,
      ...data,
    };
    try {
      const r = await fetch(`${base}/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await r.json();
      if (r.status === 409 && Array.isArray(result.items)) {
        if (kind === "restore") {
          setSnapshot(result);
          say("復原發生衝突，物件沒有被覆蓋。");
          return false;
        }
        localDraft = data.item
          ? { ...data.item, version: data.expectedVersion }
          : { id: data.id, text: "刪除操作" };
        setSnapshot(result);
        renderInspector();
        say("發生衝突：本地內容已保留於編輯面板");
        return false;
      }
      if (!r.ok) throw Error(result.error || `HTTP ${r.status}`);
      setSnapshot(result);
      if (kind === "delete" && data.id === selected) {
        selected = null;
        localDraft = null;
        renderInspector();
      }
      if (remember && kind !== "reply")
        undo.push({
          before: before ? structuredClone(before) : null,
          id: data.id || data.item.id,
          ...(kind === "delete"
            ? {
                deleteOperationId: payload.opId,
                deleteVersion: data.expectedVersion,
              }
            : {}),
          afterVersion:
            result.items.find((i) => i.id === (data.id || data.item.id))
              ?.version || 0,
        });
      say("已儲存");
      return result;
    } catch (e) {
      if (data.item && kind !== "design-add") {
        localDraft = { ...data.item, version: data.expectedVersion };
        renderInspector();
      }
      if (e instanceof TypeError) serverUnavailable();
      say(`儲存失敗：${e.message}；請保留未送出的內容`);
      return false;
    }
  }
  async function upsert(item, remember = true) {
    return op(
      "upsert",
      { item: clean(item), expectedVersion: item.version || 0 },
      remember,
    );
  }
  function add(type, p) {
    const item = {
      id: uid(),
      type,
      x: Math.round(p.x),
      y: Math.round(p.y),
      w: type === "section" ? 520 : 220,
      h: type === "section" ? 280 : 150,
      text: type === "section" ? "新分區" : "新便貼",
      tags: [],
      version: 0,
    };
    selected = item.id;
    panelState("inspector", true);
    renderInspector();
    upsert(item);
  }
  function visible(i) {
    return !filter || i.tags?.includes(filter) || i.type === "section";
  }
  function render() {
    const allTags = [
      ...new Set(snapshot.items.flatMap((i) => i.tags || [])),
    ].sort();
    select.replaceChildren(
      new Option("全部標籤", ""),
      ...allTags.map((t) => new Option(t, t)),
    );
    select.value = filter;
    renderCanvas();
    if (!outline.hidden) renderOutline();
    if (
      !inspector.contains(document.activeElement) &&
      !inspector.querySelector(".gb-reply-form textarea")?.value
    )
      renderInspector();
    renderConflicts();
  }
  function edge(a, b, dashed = false) {
    const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 },
      bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const dx = bc.x - ac.x,
      dy = bc.y - ac.y,
      length = Math.hypot(dx, dy);
    if (!length) return;
    const boundary = (item) =>
      Math.min(
        dx ? item.w / 2 / Math.abs(dx) : Infinity,
        dy ? item.h / 2 / Math.abs(dy) : Infinity,
      );
    const start = boundary(a),
      end = boundary(b),
      gap = 6 / length;
    if (start + end + 2 * gap >= 1) return;
    line(
      ac.x + dx * (start + gap),
      ac.y + dy * (start + gap),
      bc.x - dx * (end + gap),
      bc.y - dy * (end + gap),
      dashed,
    );
  }
  function line(x1, y1, x2, y2, dashed = false, marker = true) {
    const l = svg("line");
    for (const [k, v] of Object.entries({ x1, y1, x2, y2 }))
      l.setAttribute(k, v);
    l.setAttribute("class", dashed ? "gb-edge gb-dashed" : "gb-edge");
    if (marker) l.setAttribute("marker-end", `url(#${markerId})`);
    lines.append(l);
    return l;
  }
  const markerId = `gb-arrow-${uid()}`;
  function showGitCommit(selection) {
    if (gesture?.type === "connect" && !gesture.pointerId && ["note", "design"].includes(gesture.item.type)) {
      return connectTo({ sha: selection.commit.id }, gesture.item, gesture.side);
    }
    commitDetails = selection;
    panelState("git", true);
    renderGitDetails();
  }
  function updatePawHistory(remote) {
    if (graphRemote !== remote) {
      graphRemote = remote;
      graphCoats.clear();
      graphSelection.ref = graphSelection.sha = undefined;
      commitDetails = null;
    }
    gitTree.replaceChildren();
    if (!commits.length) {
      graphModel = null;
      return;
    }
    const local = new Map(refs.filter(({ name }) => name.startsWith("refs/heads/"))
      .map(({ name, sha }) => [name.slice("refs/heads/".length), sha]));
    const branches = refs.flatMap(({ name, sha }) => {
      if (name.startsWith("refs/heads/")) return [{ ref: name, name: name.slice(11), tip: sha }];
      if (!name.startsWith("refs/remotes/") || name.endsWith("/HEAD")) return [];
      const remoteName = name.slice("refs/remotes/".length);
      const localName = remoteName.slice(remoteName.indexOf("/") + 1);
      return local.get(localName) === sha ? [] : [{ ref: name, name: remoteName, tip: sha }];
    });
    graphModel = renderPawHistory({
      branches,
      commits: commits.map(commit => ({ ...commit, id: commit.sha })),
    }, graphCoats, graphSelection, showGitCommit);
    if (!graphOrigin) {
      const occupied = snapshot.items.filter(item => cardTypes.includes(item.type));
      graphOrigin = {
        x: occupied.length ? Math.min(...occupied.map(item => item.x)) - graphModel.width - 56 : 0,
        y: occupied.length ? Math.min(...occupied.map(item => item.y)) - 20 : 0,
      };
    }
    gitTree.style.left = graphOrigin.x + "px";
    gitTree.style.top = graphOrigin.y + "px";
    gitTree.append(graphModel.element);
    if (!graphFocused) {
      graphFocused = true;
      if (stage.clientWidth >= 600 || !snapshot.items.some(item => item.type === "note")) focusGitTree();
    }
  }
  function focusGitTree() {
    if (!graphModel) return;
    const boardNote = snapshot.items.find(item => item.type === "note" && visible(item));
    const right = Math.max(
      graphOrigin.x + graphModel.width,
      boardNote ? boardNote.x + boardNote.w : graphOrigin.x,
    );
    const width = right - graphOrigin.x;
    scale = Math.min(1, Math.max(0.2, (stage.clientWidth - 64) / width));
    pan = { x: 32 - graphOrigin.x * scale, y: 95 - graphOrigin.y * scale };
    transform();
  }
  function contained(section) {
    return snapshot.items.filter(
      (i) =>
        i.id === section.id ||
        (cardTypes.includes(i.type) &&
          i.x >= section.x &&
          i.y >= section.y &&
          i.x + i.w <= section.x + section.w &&
          i.y + i.h <= section.y + section.h),
    );
  }
  async function moveSection(
    section,
    dx,
    dy,
    expectedVersions,
    remember = true,
    undoOf = null,
  ) {
    const operationId = uid();
    const versions =
      expectedVersions ||
      Object.fromEntries(contained(section).map((i) => [i.id, i.version]));
    try {
      const r = await fetch(`${base}/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          opId: operationId,
          ...(undoOf ? { undoOf } : {}),
          kind: "move-section",
          baseRevision: snapshot.revision,
          id: section.id,
          dx,
          dy,
          expectedVersions: versions,
        }),
      });
      const result = await r.json();
      if (r.status === 409) {
        setSnapshot(result);
        say("分區移動發生衝突，未覆蓋其他變更");
        return false;
      }
      if (!r.ok) throw Error(result.error || `HTTP ${r.status}`);
      setSnapshot(result);
      if (remember)
        undo.push({
          moveSection: true,
          opId: operationId,
          beforeVersions: { ...versions },
          id: section.id,
          dx,
          dy,
          versions: Object.fromEntries(
            Object.keys(versions).map((id) => [
              id,
              result.items.find((i) => i.id === id)?.version,
            ]),
          ),
        });
      say("已移動分區及其內容");
      return result;
    } catch (e) {
      if (e instanceof TypeError) serverUnavailable();
      say(`分區移動失敗：${e.message}`);
      return false;
    }
  }
  function moveItem(i, dx, dy, versions?) {
    if (i.type === "section") return moveSection(i, dx, dy, versions);
    return upsert({ ...i, x: i.x + dx, y: i.y + dy });
  }
  function canSelect(id) {
    if (localDraft && localDraft.id !== id) {
      panelState("inspector", true);
      renderInspector();
      say("目前物件有未儲存的變更，請先儲存或放棄變更。");
      return false;
    }
    return true;
  }
  function gitEndpoint(sha) {
    const position = graphModel?.points.get(sha);
    if (!position) return null;
    return { x: graphOrigin.x + position.x - 5, y: graphOrigin.y + position.y - 5, w: 10, h: 10 };
  }
  function renderLinks() {
    lines.replaceChildren();
    const defs = svg("defs"),
      marker = svg("marker"),
      path = svg("path");
    marker.id = markerId;
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "9");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "4");
    marker.setAttribute("markerHeight", "4");
    marker.setAttribute("orient", "auto-start-reverse");
    path.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    path.setAttribute("fill", "#74818b");
    marker.append(path);
    defs.append(marker);
    lines.append(defs);
    const byId = new Map(snapshot.items.map((item) => [item.id, movingBox(item)]));
    for (const i of snapshot.items) {
      if (i.type === "arrow") {
        const a = i.fromSha ? gitEndpoint(i.fromSha) : byId.get(i.fromId);
        const b = i.toSha ? gitEndpoint(i.toSha) : byId.get(i.toId);
        if (!a || !b || (!i.fromSha && !visible(a)) || (!i.toSha && !visible(b))) continue;
        if (i.fromSide || i.toSide) {
          const start = anchor(a, i.fromSide), end = anchor(b, i.toSide);
          const connector = line(start.x, start.y, end.x, end.y, i.dashed);
          if (i.relation) connector.classList.add("gb-link-" + i.relation);
          connector.dataset.arrowId = i.id;
        } else {
          edge(a, b, i.dashed);
        }
      } else if (i.type === "stroke" && i.points?.length) {
        const p = svg("polyline");
        p.setAttribute(
          "points",
          i.points.map((p) => `${p.x},${p.y}`).join(" "),
        );
        p.setAttribute("class", "gb-stroke");
        lines.append(p);
      }
    }
    if (graphModel) {
      for (const note of snapshot.items) {
        if (note.type !== "note" || !note.pinSha || !visible(note)) continue;
        const endpoint = gitEndpoint(note.pinSha);
        if (endpoint) edge(movingBox(note), endpoint, true);
      }
    }
    const placed = new Map(
      snapshot.items
        .filter((i) => i.type === "commit" && i.sha)
        .map((i) => [i.sha, movingBox(i)]),
    );
    for (const c of commits) {
      const a = placed.get(c.sha);
      if (!a) continue;
      for (const parent of c.parents || []) {
        const b = placed.get(parent);
        if (b) edge(a, b, false);
      }
    }
  }
  function movingBox(item) {
    if (!gesture?.item || gesture.item.id !== item.id) return item;
    return { ...item, x: item.x + gesture.last.x - gesture.start.x, y: item.y + gesture.last.y - gesture.start.y };
  }
  function renderCanvas() {
    if (gesture?.type === "connect") cancelConnection();
    renderLinks();
    items.replaceChildren();
    for (const i of snapshot.items.filter(item => cardTypes.includes(item.type) && visible(item))) {
      const card = el(
        "article",
        `gb-card gb-${i.type}${selected === i.id ? " is-selected" : ""}`,
      );
      card.dataset.card = i.id;
      card.style.cssText = `left:${i.x}px;top:${i.y}px;width:${i.w}px;height:${i.h}px`;
      const handle = btn(
        "⠿ 移動",
        () => {
          if (!canSelect(i.id)) return;
          selected = i.id;
          panelState("inspector", true);
          renderInspector();
        },
        "gb-handle",
      );
      handle.setAttribute("aria-label", `移動 ${i.text || i.type}，方向鍵移動`);
      handle.addEventListener("keydown", (e) => {
        const delta = {
          ArrowLeft: [-20, 0],
          ArrowRight: [20, 0],
          ArrowUp: [0, -20],
          ArrowDown: [0, 20],
        }[e.key];
        if (delta) {
          e.preventDefault();
          if (!canSelect(i.id)) return;
          moveItem(i, delta[0], delta[1]);
        }
      });
      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        if (!canSelect(i.id)) return;
        selected = i.id;
        gesture = {
          type: "move",
          item: i,
          start: point(e),
          last: point(e),
          versions:
            i.type === "section"
              ? Object.fromEntries(contained(i).map((v) => [v.id, v.version]))
              : undefined,
        };
        handle.setPointerCapture(e.pointerId);
      });
      handle.addEventListener("pointermove", (e) => {
        if (gesture?.type === "move" && gesture.item.id === i.id) {
          gesture.last = point(e);
          card.style.transform = `translate(${gesture.last.x - gesture.start.x}px,${gesture.last.y - gesture.start.y}px)`;
          renderLinks();
        }
      });
      handle.addEventListener("pointerup", (e) => {
        if (gesture?.type === "move" && gesture.item.id === i.id) {
          const g = gesture;
          gesture = null;
          if (
            Math.abs(g.last.x - g.start.x) + Math.abs(g.last.y - g.start.y) >
            2
          )
            moveItem(
              i,
              Math.round(g.last.x - g.start.x),
              Math.round(g.last.y - g.start.y),
              g.versions,
            );
          else render();
        }
      });
      handle.addEventListener("pointercancel", () => {
        gesture = null;
        render();
      });
      card.append(handle);
      const body = btn(
        i.text || (i.type === "commit" ? i.sha?.slice(0, 8) : "未命名"),
        () => {
          if (mode === "arrow" || mode === "draft") {
            if (!arrowStart) {
              arrowStart = i.id;
              say("請選取箭頭終點");
            } else if (arrowStart !== i.id) {
              const a = {
                id: uid(),
                type: "arrow",
                x: 0,
                y: 0,
                w: 0,
                h: 0,
                text: "",
                tags: [],
                fromId: arrowStart,
                toId: i.id,
                dashed: mode === "draft",
                version: 0,
              };
              arrowStart = null;
              upsert(a);
            }
          } else if (mode === "select") {
            if (gesture?.type === "connect" && !gesture.pointerId && gesture.item.id !== i.id) {
              return connectTo({ card: i, side: "left" }, gesture.item, gesture.side);
            }
            if (!canSelect(i.id)) return;
            selected = i.id;
            panelState("inspector", true);
            render();
          }
        },
        "gb-card-body",
      );
      if (i.type === "design") {
        const image = el("img", "gb-design-image");
        image.src = i.design.image;
        image.alt = i.text || "設計稿預覽";
        image.draggable = false;
        body.replaceChildren(el("strong", "gb-design-title", `V${i.design.version} · ${i.text}`),
          image, el("span", "gb-design-date", i.design.date));
      }
      if (i.type === "note") {
        const [first, ...rest] = (i.text || "未命名").split("\n");
        body.replaceChildren(el("span", "gb-note-title", first));
        if (rest.length)
          body.append(el("span", "gb-note-text", rest.join("\n")));
        let dragged = false;
        body.addEventListener("pointerdown", (e) => {
          if (mode !== "select" || e.button !== 0 || !canSelect(i.id)) return;
          e.stopPropagation();
          dragged = false;
          gesture = {
            type: "body-move",
            item: i,
            start: point(e),
            last: point(e),
          };
          body.setPointerCapture(e.pointerId);
        });
        body.addEventListener("pointermove", (e) => {
          if (gesture?.type !== "body-move" || gesture.item.id !== i.id) return;
          gesture.last = point(e);
          const dx = gesture.last.x - gesture.start.x,
            dy = gesture.last.y - gesture.start.y;
          if (Math.hypot(dx, dy) * scale > 4) {
            dragged = true;
            card.style.transform = `translate(${dx}px,${dy}px)`;
          }
        });
        body.addEventListener("pointerup", (e) => {
          if (gesture?.type !== "body-move" || gesture.item.id !== i.id) return;
          const g = gesture;
          gesture = null;
          if (dragged)
            moveItem(
              i,
              Math.round(g.last.x - g.start.x),
              Math.round(g.last.y - g.start.y),
            );
        });
        body.addEventListener("pointercancel", () => {
          gesture = null;
          dragged = false;
          renderCanvas();
        });
        body.addEventListener(
          "click",
          (e) => {
            if (dragged) {
              e.stopImmediatePropagation();
              e.preventDefault();
              dragged = false;
            }
          },
          true,
        );
      }
      card.append(body);
      if (selected === i.id && mode === "select") addConnectionHandles(card, i);
      if (i.pinSha || i.sha)
        card.append(
          el("div", "gb-pin", `⌁ ${(i.pinSha || i.sha).slice(0, 12)}`),
        );
      if (i.tags?.length)
        card.append(
          el("div", "gb-card-tags", i.tags.map((t) => `#${t}`).join("  ")),
        );
      items.append(card);
    }
  }
  function field(label: string, value: string, tag?: "input"): [HTMLLabelElement, HTMLInputElement];
  function field(label: string, value: string, tag: "textarea"): [HTMLLabelElement, HTMLTextAreaElement];
  function field(label: string, value: string, tag: "input" | "textarea" = "input"): [HTMLLabelElement, HTMLInputElement | HTMLTextAreaElement] {
    const wrap = el("label", "gb-field");
    wrap.append(el("span", "", label));
    const input = el(tag);
    input.value = value || "";
    wrap.append(input);
    return [wrap, input];
  }
  function renderInspector() {
    inspector.replaceChildren();
    const pinned = snapshot.items.filter(item => item.type === "note" && item.pinned);
    if (pinned.length) {
      const list = el("div", "gb-pinned");
      list.append(el("h3", "", "釘選便貼"));
      for (const note of pinned) list.append(btn(note.text.trim().split("\n")[0] || "未命名便貼", () => jumpToItem(note)));
      inspector.append(list);
    }
    inspector.append(el("h2", "", "物件詳情"));
    const i = snapshot.items.find((x) => x.id === selected);
    if (!i && !localDraft) {
      inspector.append(
        el("p", "gb-muted", "選取便貼、分區或提交以查看與編輯。"),
      );
      const drawn = snapshot.items.filter(
        (v) => v.type === "arrow" || v.type === "stroke",
      );
      if (drawn.length) {
        inspector.append(el("h3", "", "連線與畫線"));
        for (const v of drawn) {
          const row = el("div", "gb-drawn");
          row.append(
            el(
              "span",
              "",
              v.type === "stroke" ? "畫線" : v.dashed ? "草稿箭頭" : "有向箭頭",
            ),
            btn("刪除", () =>
              op("delete", { id: v.id, expectedVersion: v.version }),
            ),
          );
          inspector.append(row);
        }
      }
      return;
    }
    const d = localDraft || i;
    if (localDraft)
      inspector.append(
        el(
          "p",
          "gb-warning",
          "未儲存的本地內容：請複製或在確認目前版本後重新儲存。",
        ),
      );
    if (localDraft)
      inspector.append(
        btn("放棄未儲存變更", () => {
          localDraft = null;
          renderInspector();
        }),
      );
    const form = el("form", "gb-edit");
    form.setAttribute("aria-label", "編輯物件");
    const [tw, t] = field(d.type === "design" ? "設計稿名稱" : "內容", d.text, "textarea"),
      [tagw, tag] = field("標籤（以逗號分隔）", (d.tags || []).join(", ")),
      [pw, p] = field("釘選 SHA", d.pinSha);
    form.append(tw, tagw, pw);
    let designDate, designReason;
    if (d.type === "design") {
      const [dateField, dateInput] = field("日期", d.design.date);
      const [reasonField, reasonInput] = field("變更理由", d.design.reason, "textarea");
      dateInput.type = "date";
      dateInput.required = true;
      designDate = dateInput;
      designReason = reasonInput;
      form.append(dateField, reasonField);
      if (i) inspector.append(btn("新增下一版", () => chooseDesign(i.id)));
    }
    const designDraft = () => d.design && ({ ...d.design, date: designDate.value, reason: designReason.value });
    const [xw, x] = field("水平位置", String(d.x ?? 0)),
      [yw, y] = field("垂直位置", String(d.y ?? 0));
    x.type = y.type = "number";
    if (d.type === "section") {
      x.readOnly = y.readOnly = true;
      x.title = y.title = "使用分區移動把手以一併移動內容";
    }
    form.append(xw, yw);
    form.addEventListener("input", () => {
      localDraft = {
        ...d,
        text: t.value,
        tags: tag.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        pinSha: p.value.trim(),
        ...(d.type === "design" && { design: designDraft() }),
        x: Number(x.value),
        y: Number(y.value),
      };
    });
    const save = el("button", "gb-primary", "儲存變更");
    save.type = "submit";
    form.append(save);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const updated = {
        ...d,
        text: t.value,
        tags: tag.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        pinSha: p.value.trim(),
        ...(d.type === "design" && { design: designDraft() }),
        x: Number(x.value),
        y: Number(y.value),
        version: d.version || 0,
      };
      if (await upsert(updated)) {
        const replyDraft =
          inspector.querySelector(".gb-reply-form textarea")?.value || "";
        localDraft = null;
        selected = updated.id;
        render();
        renderInspector();
        const replyInput = inspector.querySelector(".gb-reply-form textarea");
        if (replyInput) replyInput.value = replyDraft;
      }
    });
    inspector.append(form);
    if (i) {
      if (i.type === "note") inspector.append(btn(i.pinned ? "解除釘選" : "釘選到側欄", () => {
        if (localDraft) return say("先儲存或放棄目前的編輯。");
        return upsert({ ...i, pinned: !i.pinned });
      }));
      if (i.type !== "note" || !i.ownerId || i.ownerId === snapshot.viewerId) inspector.append(
        btn(
          "刪除物件",
          () => op("delete", { id: i.id, expectedVersion: i.version }),
          "gb-danger",
        ),
      );
      const title = el("h3", "", "討論");
      inspector.append(title);
      const list = el("ul", "gb-replies");
      for (const reply of i.replies || []) {
        const li = el("li");
        li.append(
          el("strong", "", reply.authorName || reply.authorId),
          el("p", "", reply.body),
          el(
            "small",
            "gb-muted",
            reply.createdAt
              ? new Date(reply.createdAt).toLocaleString("zh-TW")
              : "",
          ),
        );
        list.append(li);
      }
      inspector.append(list);
      const f = el("form", "gb-reply-form");
      f.setAttribute("aria-label", "新增回覆");
      const [rw, r] = field("新增回覆", "", "textarea");
      r.required = true;
      const submit = el("button", "", "送出回覆");
      submit.type = "submit";
      f.append(rw, submit);
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (await op("reply", { id: i.id, body: r.value }, false))
          renderInspector();
      });
      inspector.append(f);
    }
  }
  function renderConflicts() {
    conflicts.replaceChildren();
    if (!snapshot.conflicts?.length) return;
    conflicts.append(el("h2", "", `衝突紀錄 (${snapshot.conflicts.length})`));
    for (const c of snapshot.conflicts) {
      const d = el("details", "gb-conflict");
      d.append(
        el(
          "summary",
          "",
          `${c.authorName || c.authorId || "成員"} · ${c.kind || "編輯"}`,
        ),
      );
      d.append(
        el(
          "p",
          "",
          `目前版本：${c.current?.items ? JSON.stringify(c.current.items) : (c.current?.text ?? "已刪除")}`,
        ),
        el(
          "p",
          "",
          `提議版本：${c.proposed?.items ? JSON.stringify(c.proposed.items) : (c.proposed?.text ?? "刪除")}`,
        ),
      );
      if (c.proposed && !c.proposed.items)
        d.append(
          btn("載入提議至編輯區", () => {
            selected = c.itemId;
            localDraft = {
              ...c.proposed,
              version:
                snapshot.items.find((i) => i.id === c.itemId)?.version || 0,
            };
            renderInspector();
          }),
        );
      conflicts.append(d);
    }
  }
  async function refreshGit() {
    const count = Math.max(commits.length, 1);
    const generation = ++gitGeneration;
    try {
      let offset = 0,
        all = [],
        data;
      do {
        const r = await fetch(`${base}/git?offset=${offset}&limit=200`);
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        data = await r.json();
        all.push(...data.commits);
        offset = data.nextOffset;
      } while (offset != null && all.length < count);
      if (generation !== gitGeneration) return;
      commits = all;
      refs = data.refs || [];
      tags = data.tags || [];
      nextOffset = data.nextOffset;
      updatePawHistory(data.remote ?? snapshot.git?.remote ?? null);
      renderGit(data);
      renderCanvas();
    } catch (e) {
      if (generation === gitGeneration)
        say(`Git 無法更新，保留已有資料：${e.message}`);
    }
  }
  async function getGit(offset = 0, sync = false) {
    const generation = ++gitGeneration;
    try {
      const r = await fetch(
        sync ? `${base}/git/sync` : `${base}/git?offset=${offset}&limit=200`,
        sync ? { method: "POST" } : {},
      );
      if (!r.ok) throw Error(`HTTP ${r.status}`);
      const data = await r.json();
      if (generation !== gitGeneration) return;
      commits = offset ? [...commits, ...data.commits] : data.commits;
      refs = data.refs || [];
      tags = data.tags || [];
      nextOffset = data.nextOffset;
      updatePawHistory(data.remote ?? snapshot.git?.remote ?? null);
      renderGit(data);
      renderCanvas();
      say("Git 資料已載入");
    } catch (e) {
      if (sync) {
        await refreshGit();
        say("已嘗試讀取最後快照；若需更新 Git，請使用本機 CLI 上傳快照。");
      } else say(`Git 無法更新，保留已有資料：${e.message}`);
    }
  }
  function renderGit(data: { remote?: string; total?: number; lastSyncAt?: string } = {}) {
    gitPanel.replaceChildren();
    gitPanel.append(el("h2", "", "Git 歷史"));
    const remote = data.remote || snapshot.git?.remote || "未設定倉庫";
    const branches = refs
      .filter((r) => r.name.startsWith("refs/heads/"))
      .map((r) => r.name.slice(11));
    let repoLabel = remote;
    try {
      const u = new URL(remote);
      if (u.hostname === "github.com")
        repoLabel = u.pathname
          .split("/")
          .filter(Boolean)
          .slice(0, 2)
          .join("/")
          .replace(/\.git$/, "");
    } catch {}
    $(".gb-sub").textContent =
      `${repoLabel} · ${branches.length ? branches.join("、") : "無分支資訊"}`;
    gitPanel.append(
      el(
        "p",
        "gb-repository",
        `${remote} · ${branches.length ? branches.join("、") : "無分支資訊"}`,
      ),
    );
    const info = el(
      "p",
      "gb-muted",
      `已載入 ${commits.length} / ${data.total ?? snapshot.git?.total ?? "—"} 筆 · 最後同步 ${data.lastSyncAt ? new Date(data.lastSyncAt).toLocaleString("zh-TW") : snapshot.git?.lastSyncAt ? new Date(snapshot.git.lastSyncAt).toLocaleString("zh-TW") : "尚無"}`,
    );
    gitPanel.append(info);
    if (allowLocalGitSync) {
      gitPanel.append(btn("同步 Git", () => getGit(0, true)));
    } else if (!(data.total ?? snapshot.git?.total)) {
      gitPanel.append(el("p", "gb-muted", allowGitImport
        ? "先在本機匯出 Git 快照，再選擇 JSON 檔匯入。"
        : "管理員匯入 Git 快照後，這裡會顯示分支與提交。"));
    }
    if (nextOffset != null)
      gitPanel.append(btn("載入更多", () => getGit(nextOffset)));
    gitPanel.append(btn("定位 Git 樹", focusGitTree));
    if (allowGitImport) {
      const file = el("input");
      file.type = "file";
      file.accept = "application/json,.json";
      file.hidden = true;
      file.addEventListener("change", () => {
        const source = file.files[0];
        file.value = "";
        if (source) void importGitSnapshot(source);
      });
      gitPanel.append(btn("匯入 Git 快照", () => file.click()), file);
    }
    gitPanel.append(el("div", "gb-git-details"));
    renderGitDetails();
  }
  async function importGitSnapshot(file) {
    if (file.size > 10 * 1024 * 1024) return say("Git 快照超過 10 MiB。");
    try {
      const response = await fetch(base + "/git/sync", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: file,
      });
      if (!response.ok) throw Error("HTTP " + response.status);
      await load();
      say("Git 快照已匯入");
    } catch (error) {
      say("Git 快照無法匯入：" + error.message);
    }
  }
  function renderGitDetails() {
    const details = gitPanel.querySelector(".gb-git-details");
    if (!details) return;
    details.replaceChildren();
    if (!commitDetails || !commits.some(commit => commit.sha === commitDetails.commit.id)) {
      details.append(el("p", "gb-muted", "點選畫布上的貓掌或提交圓點查看詳情。"));
      return;
    }
    const { commit, branch } = commitDetails;
    if (branch) details.append(el("p", "gb-branch-caption", branch.name));
    details.append(
      el("h3", "", commit.subject || "（無標題）"),
      el("code", "", commit.id),
      el("p", "gb-muted", [commit.author, new Date(commit.authoredAt).toLocaleString("zh-TW")].join(" · ")),
    );
    const actions = el("div", "gb-git-actions");
    actions.append(
      btn("放到畫布", () => placeGitItem(commit, "commit")),
      btn("釘選至便貼", () => placeGitItem(commit, "note")),
    );
    if (commit.url) {
      try {
        const url = new URL(commit.url);
        if (url.protocol === "https:" && url.hostname === "github.com") {
          const link = el("a", "", "GitHub ↗");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          actions.append(link);
        }
      } catch {}
    }
    details.append(actions);
  }
  function placeGitItem(commit, type) {
    if (!canSelect(null)) return;
    const anchor = graphModel?.points.get(commit.id);
    const item = {
      id: uid(), type,
      x: Math.round(anchor ? graphOrigin.x + graphModel.width + 36 : (stage.clientWidth / 2 - pan.x) / scale),
      y: Math.round(anchor ? graphOrigin.y + anchor.y - 32 : (stage.clientHeight / 2 - pan.y) / scale),
      w: 220, h: type === "note" ? 150 : 120,
      text: commit.subject, tags: [], version: 0,
      ...(type === "note" ? { pinSha: commit.id } : { sha: commit.id }),
    };
    selected = item.id;
    panelState("inspector", true);
    renderInspector();
    upsert(item);
  }
  function nearestStroke(p) {
    const radius = 22 / scale;
    let nearest = null,
      best = radius;
    for (const item of snapshot.items) {
      if (item.type !== "stroke" || !item.points?.length) continue;
      for (let j = 1; j < item.points.length; j++) {
        const a = item.points[j - 1],
          b = item.points[j];
        const dx = b.x - a.x,
          dy = b.y - a.y,
          length2 = dx * dx + dy * dy;
        const t = length2
          ? Math.max(
              0,
              Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2),
            )
          : 0;
        const distance = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
        if (distance <= best) {
          best = distance;
          nearest = item;
        }
      }
    }
    return nearest;
  }
  stage.addEventListener(
    "pointerdown",
    (e) => {
      if (mode !== "eraser" || e.button !== 0) return;
      const hit = nearestStroke(point(e));
      if (hit) op("delete", { id: hit.id, expectedVersion: hit.version });
      else say("附近沒有畫線");
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  const linkChooser = el("div", "gb-link-choice");
  linkChooser.hidden = true;
  linkChooser.setAttribute("role", "group");
  linkChooser.setAttribute("aria-label", "選擇連線關係");
  layout.append(linkChooser);
  const handleArrows = { top: "↑", right: "→", bottom: "↓", left: "←" };
  const handleNames = { top: "上", right: "右", bottom: "下", left: "左" };
  function addConnectionHandles(card, item) {
    for (const side of sides) {
      const handle = btn(handleArrows[side], () => {
        if (gesture?.type === "connect" && !gesture.pointerId) cancelConnection();
        else beginConnection(item, side);
      }, "gb-connector");
      handle.dataset.side = side;
      handle.setAttribute("aria-label", `從${handleNames[side]}側拉線`);
      handle.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        beginConnection(item, side, event.pointerId);
        stage.focus({ preventScroll: true });
        stage.setPointerCapture(event.pointerId);
      });
      card.append(handle);
    }
  }
  function beginConnection(item, side, pointerId?) {
    linkChooser.hidden = true;
    const start = anchor(item, side);
    gesture = { type: "connect", item, side, start, last: start, pointerId };
    say("拖到另一張卡或提交圓點，按 Esc 可取消。");
  }
  function cancelConnection() {
    gesture = null;
    linkChooser.hidden = true;
    lines.querySelector(".gb-link-preview")?.remove();
    stage.querySelector(".gb-snap-target")?.classList.remove("gb-snap-target");
  }
  function snapConnection(pointer, source) {
    const margin = 15 / scale;
    const targets = snapshot.items.filter(item => item.id !== source.id && cardTypes.includes(item.type) && visible(item));
    const card = targets.findLast(item => pointer.x >= item.x - margin && pointer.x <= item.x + item.w + margin
      && pointer.y >= item.y - margin && pointer.y <= item.y + item.h + margin);
    if (card) {
      const side = nearestSide(card, pointer);
      return { card, side, point: anchor(card, side), selector: `[data-card="${CSS.escape(card.id)}"]` };
    }
    if (!["note", "design"].includes(source.type)) return null;
    for (const [sha] of graphModel?.points ?? []) {
      const target = anchor(gitEndpoint(sha));
      if (Math.hypot(target.x - pointer.x, target.y - pointer.y) <= margin) {
        return { sha, point: target, selector: `[data-commit="${CSS.escape(sha)}"]` };
      }
    }
    return null;
  }
  function connectTo(target, source, side) {
    cancelConnection();
    if (!target) return say("未建立連線。");
    const saveLink = relation => {
      linkChooser.hidden = true;
      return upsert({
        id: uid(), type: "arrow", fromId: source.id, fromSide: side, relation,
        ...(target.card ? { toId: target.card.id, toSide: target.side } : { toSha: target.sha }),
        dashed: relation === "reference", text: "", tags: [], version: 0,
      });
    };
    if (target.sha || source.type === "commit" || target.card.type === "commit") return saveLink("reference");
    linkChooser.replaceChildren(el("strong", "", "連線類型"),
      btn("阻擋", () => saveLink("blocks")), btn("參考", () => saveLink("reference")));
    if (source.design?.series && source.design.series === target.card.design?.series
      && source.design.version < target.card.design.version) linkChooser.append(btn("下一版", () => saveLink("version")));
    linkChooser.hidden = false;
    linkChooser.querySelector("button").focus();
  }
  stage.addEventListener("keydown", event => {
    if (event.key === "Escape" && gesture?.type === "connect") {
      cancelConnection();
      say("已取消連線。");
    }
  });
  linkChooser.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      linkChooser.hidden = true;
      stage.focus();
    }
  });
  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const targetCard = e.target.closest(".gb-card, .git-row");
    if (
      targetCard &&
      mode !== "hand" &&
      !(mode === "note" && targetCard.classList.contains("gb-section"))
    )
      return;
    const p = point(e);
    if (gesture?.type === "connect" && !gesture.pointerId) {
      const connection = gesture;
      connectTo(snapConnection(p, connection.item), connection.item, connection.side);
      return;
    }
    linkChooser.hidden = true;
    if (mode === "eraser") return;
    if (mode === "note" || mode === "section") {
      add(mode, p);
      return;
    }
    gesture = {
      type: mode === "stroke" ? "stroke" : "pan",
      start: p,
      last: p,
      client: { x: e.clientX, y: e.clientY },
      pan: { ...pan },
      points: [p],
    };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (gesture?.type === "connect") {
      if (gesture.pointerId !== undefined && gesture.pointerId !== e.pointerId) return;
      const next = point(e);
      const target = snapConnection(next, gesture.item);
      const end = target?.point ?? next;
      lines.querySelector(".gb-link-preview")?.remove();
      const preview = line(gesture.start.x, gesture.start.y, end.x, end.y, true);
      preview.classList.add("gb-link-preview");
      stage.querySelector(".gb-snap-target")?.classList.remove("gb-snap-target");
      if (target) stage.querySelector(target.selector)?.classList.add("gb-snap-target");
      return;
    }
    if (!gesture || !stage.hasPointerCapture(e.pointerId)) return;
    if (gesture.type === "pan") {
      pan = {
        x: gesture.pan.x + e.clientX - gesture.client.x,
        y: gesture.pan.y + e.clientY - gesture.client.y,
      };
      transform();
    } else if (gesture.type === "stroke") {
      gesture.points.push(point(e));
      renderCanvas();
      const p = svg("polyline");
      p.setAttribute(
        "points",
        gesture.points.map((p) => `${p.x},${p.y}`).join(" "),
      );
      p.setAttribute("class", "gb-stroke");
      lines.append(p);
    }
  });
  stage.addEventListener("pointerup", event => {
    if (gesture?.type === "connect" && gesture.pointerId === event.pointerId) {
      const connection = gesture;
      connectTo(snapConnection(point(event), connection.item), connection.item, connection.side);
      return;
    }
    if (gesture?.type === "stroke" && gesture.points.length > 1)
      upsert({
        id: uid(),
        type: "stroke",
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        text: "",
        tags: [],
        points: gesture.points,
        version: 0,
      });
    gesture = null;
  });
  stage.addEventListener("pointercancel", () => {
    if (gesture?.type === "connect") cancelConnection();
    gesture = null;
    renderCanvas();
  });
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY * 0.001), e.clientX - r.left, e.clientY - r.top);
    },
    { passive: false },
  );
  select.addEventListener("change", () => {
    filter = select.value;
    renderCanvas();
    if (!outline.hidden) renderOutline();
  });
  function reconnectUndoVersion(id, oldVersion, newVersion) {
    if (newVersion == null) return;
    for (let index = undo.length - 1; index >= 0; index--) {
      const prior = undo[index];
      if (prior.moveSection && Object.hasOwn(prior.versions, id)) {
        if (prior.versions[id] === oldVersion) prior.versions[id] = newVersion;
        return;
      }
      if (!prior.moveSection && prior.id === id) {
        if (prior.afterVersion === oldVersion) prior.afterVersion = newVersion;
        return;
      }
    }
  }
  root
    .querySelector('[data-action="undo"]')
    .addEventListener("click", async () => {
      const entry = undo.pop();
      if (!entry) {
        say("沒有可復原的操作");
        return;
      }
      const current = snapshot.items.find((i) => i.id === entry.id);
      let ok;
      if (entry.moveSection) {
        ok =
          current &&
          (await moveSection(
            current,
            -entry.dx,
            -entry.dy,
            entry.versions,
            false,
            entry.opId,
          ));
        if (!ok) undo.push(entry);
        else
          for (const [id, oldVersion] of Object.entries(entry.beforeVersions))
            reconnectUndoVersion(
              id,
              oldVersion,
              ok.items.find((i) => i.id === id)?.version,
            );
        return;
      }
      if (entry.deleteOperationId)
        ok = await op(
          "restore",
          {
            id: entry.id,
            undoOf: entry.deleteOperationId,
            expectedVersion: entry.deleteVersion,
          },
          false,
        );
      else if (entry.before)
        ok = await upsert(
          { ...entry.before, version: entry.afterVersion },
          false,
        );
      else if (current)
        ok = await op(
          "delete",
          { id: entry.id, expectedVersion: entry.afterVersion },
          false,
        );
      else ok = true;
      if (!ok) undo.push(entry);
      else if (entry.before && ok.items) {
        reconnectUndoVersion(
          entry.id,
          entry.before.version,
          ok.items.find((i) => i.id === entry.id)?.version,
        );
      }
    });
  root.querySelector<HTMLElement>('[data-action="zoomin"]').onclick = () => zoom(1.2);
  root.querySelector<HTMLElement>('[data-action="zoomout"]').onclick = () => zoom(1 / 1.2);
  root.querySelector<HTMLElement>('[data-action="home"]').onclick = () => {
    if (focusPrimaryNote()) return;
    pan = { x: 160, y: 120 };
    scale = 1;
    transform();
  };
  addEventListener("hashchange", () => {
    const item = linkedItem();
    if (item) jumpToItem(item);
  });
  const events = new EventSource(`${base}/events`);
  events.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data);
      if (Array.isArray(data.items)) setSnapshot(data);
      else load();
    } catch {
      load();
    }
  };
  events.onerror = () => say("即時連線中斷，正在重連；請確認儲存狀態");
  events.onopen = () => {
    say("即時同步已連線");
    load();
  };
  updateTools();
  transform();
  render();
  renderGit();
  load().then(() => getGit());
  return {
    destroy() {
      gitGeneration++;
      panelObserver.disconnect();
      window.removeEventListener("storage", onViewStorage);
      events.close();
      root.remove();
    },
  };
}
