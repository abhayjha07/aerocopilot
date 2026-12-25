const $ = (id) => document.getElementById(id);
const key = "flight.v1";
export function revisions(fields, snapshot, restore) {
  const select = $("history"),
    dialog = $("library"),
    list = $("saved"),
    name = $("revisionName");
  let items = [];
  function validate(v) {
    if (
      !v ||
      typeof v.name !== "string" ||
      ![0, 1].includes(v.mode) ||
      !Number.isInteger(v.index) ||
      v.index < 0 ||
      v.index > 16
    )
      throw Error("Invalid revision.");
    const m = {};
    for (const [k, [, min, max]] of Object.entries(fields)) {
      const x = v.m?.[k];
      if (!Number.isFinite(x) || x < min || x > max)
        throw Error("Invalid " + k + " in mission.");
      m[k] = x;
    }
    return { ...v, m };
  }
  function commit(next, index = -1) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      $("libraryError").textContent =
        "Browser storage unavailable. Export JSON instead.";
      return false;
    }
    items = next;
    render();
    select.selectedIndex = index + 1;
    return true;
  }
  function render() {
    select.length = 1;
    list.replaceChildren();
    items.forEach((v, i) => {
      select.add(new Option(v.name + " · " + (i + 1), i));
      const row = document.createElement("section"),
        title = document.createElement("input");
      title.value = v.name;
      title.maxLength = 60;
      title.setAttribute("aria-label", "Revision " + (i + 1) + " name");
      function action(text, fn) {
        const b = document.createElement("button");
        b.textContent = text;
        b.onclick = fn;
        row.append(b);
      }
      const info = document.createElement("p");
      info.textContent =
        v.m.mass +
        " kg · " +
        v.m.span +
        " m cap · " +
        (v.mode ? "Robust" : "Nominal") +
        (v.date ? " · " + new Date(v.date).toLocaleString() : "");
      row.append(title, info);
      action("Load", () => {
        select.selectedIndex = i + 1;
        dialog.close();
        restore(v);
      });
      action("Rename", () => {
        if (title.value.trim())
          commit(
            items.map((x, j) =>
              i === j ? { ...v, name: title.value.trim() } : x,
            ),
          );
      });
      action("Duplicate", () =>
        commit([...items, { ...v, name: v.name + " copy", date: Date.now() }]),
      );
      action("Delete", (e) => {
        if (e.target.textContent === "Confirm delete")
          commit(items.filter((_, j) => j !== i));
        else e.target.textContent = "Confirm delete";
      });
      list.prepend(row);
    });
  }
  try {
    items = JSON.parse(localStorage.getItem(key) || "[]").map(validate);
  } catch {
    $("libraryError").textContent =
      "Saved data could not be read. Storage changes disabled.";
    $("store").disabled = true;
  }
  render();
  select.onchange = () => {
    const v = items[select.selectedIndex - 1];
    if (v) restore(v);
  };
  function open(save) {
    $("naming").hidden = !save;
    name.value = "Mission " + (items.length + 1);
    render();
    dialog.showModal();
    if (save) name.select();
  }
  $("save").onclick = () => open(true);
  $("manage").onclick = () => open(false);
  $("closeLibrary").onclick = () => dialog.close();
  $("naming").onsubmit = (e) => {
    e.preventDefault();
    if (
      name.value.trim() &&
      commit(
        [
          ...items,
          { ...snapshot(), name: name.value.trim(), date: Date.now() },
        ],
        items.length,
      )
    )
      dialog.close();
  };
  $("import").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      if (file.size > 2e6) throw Error("Choose a Flight Lab JSON under 2 MB.");
      const v = JSON.parse(await file.text());
      if (v.version !== 1 || !v.g || v.seed !== 711)
        throw Error("Expected a Flight Lab v1 export.");
      const revision = validate({
        name: file.name,
        m: v.m,
        index: v.index ?? 0,
        mode: v.mode ?? Number("low" in v.g),
        wing: v.g,
      });
      dialog.close();
      restore(revision);
    } catch (err) {
      $("libraryError").textContent = err.message;
    } finally {
      e.target.value = "";
    }
  };
}
