const kinds = { note: "便貼", section: "分區", commit: "提交", design: "設計版本" };

export function outlineRows(items, query) {
  const cards = items
    .filter((item) => Object.hasOwn(kinds, item.type))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const row = (item, depth = 0) => ({
    item,
    depth,
    kind: kinds[item.type],
    title: item.text?.trim().split(/\r?\n/, 1)[0] || item.sha?.slice(0, 8) || "未命名",
  });
  if (words.length) {
    return cards.filter((item) => {
      const text = [item.text, item.sha, item.pinSha, ...(item.tags || [])]
        .join(" ").toLowerCase();
      return words.every((word) => text.includes(word.replace(/^#(?=.)/, "")));
    }).map((item) => row(item));
  }

  const sections = cards
    .filter((item) => item.type === "section")
    .sort((a, b) => a.w * a.h - b.w * b.h);
  const children = new Map();
  for (const item of cards) {
    const parent = sections.find((section) =>
      section.w * section.h > item.w * item.h &&
      item.x >= section.x && item.y >= section.y &&
      item.x + item.w <= section.x + section.w &&
      item.y + item.h <= section.y + section.h,
    );
    const key = parent?.id;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(item);
  }
  const rows = [];
  const append = (item, depth) => {
    rows.push(row(item, depth));
    children.get(item.id)?.forEach((child) => append(child, depth + 1));
  };
  const roots = children.get(undefined) || [];
  roots.filter((item) => item.type === "section").forEach((item) => append(item, 0));
  const unsectioned = roots.filter((item) => item.type !== "section");
  if (unsectioned.length) {
    rows.push({ heading: "未分區" });
    unsectioned.forEach((item) => append(item, 1));
  }
  return rows;
}

export function readViews(storage, prefix) {
  const views = [];
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const value = JSON.parse(storage.getItem(key));
      if (
        typeof value?.name === "string" && typeof value.filter === "string" &&
        Number.isFinite(value.x) && Number.isFinite(value.y) &&
        value.scale >= 0.2 && value.scale <= 3 && typeof value.scale === "number"
      ) {
        views.push({ ...value, key });
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return views.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
}
