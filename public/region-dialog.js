import { icon } from "./icons.js";

export function chooseRegions({ groups, selected, countCountries, onClose }) {
  const available = new Set(groups.flatMap(group => group.options.map(({ id }) => id)));
  const chosen = new Set(selected.filter(id => available.has(id)));
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "settings-dialog region-dialog";
  dialog.setAttribute("aria-labelledby", "region-dialog-title");
  dialog.setAttribute("aria-describedby", "region-dialog-help");
  dialog.innerHTML = `<div class="settings-header">
    <h2 id="region-dialog-title" tabindex="-1" autofocus>Choose regions</h2>
    <button class="settings-close" type="button" data-region-cancel aria-label="Close region picker">${icon("close")}</button>
  </div>
  <p id="region-dialog-help">Choose at least two regions.</p>
  <form class="region-dialog-form" method="dialog">
    <div class="region-dialog-list"></div>
    <div class="region-dialog-footer">
      <p class="region-dialog-total" role="status" aria-atomic="true"></p>
      <div class="settings-actions region-dialog-actions">
        <button class="subtle" type="button" data-region-cancel>Cancel</button>
        <button class="primary" type="submit">Use these regions</button>
      </div>
    </div>
  </form>`;

  const form = dialog.querySelector("form");
  const list = dialog.querySelector(".region-dialog-list");
  const total = dialog.querySelector(".region-dialog-total");
  const apply = form.querySelector("[type='submit']");
  let result = null;

  for (const group of groups) {
    if (!group.options.length) continue;
    const section = document.createElement("fieldset");
    section.className = "region-dialog-group";
    const legend = document.createElement("legend");
    legend.textContent = group.label;
    section.append(legend);

    for (const { id, name } of group.options) {
      const row = document.createElement("label");
      row.className = "region-dialog-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = id;
      checkbox.checked = chosen.has(id);
      const title = document.createElement("span");
      title.textContent = name;
      row.append(checkbox, title);
      section.append(row);
    }
    list.append(section);
  }

  function updateCount() {
    const count = countCountries([...chosen]);
    total.textContent = `${chosen.size} ${chosen.size === 1 ? "region" : "regions"} · ${count} unique ${count === 1 ? "country" : "countries"}`;
    apply.disabled = chosen.size < 2;
  }

  list.addEventListener("change", event => {
    const checkbox = event.target;
    if (checkbox.checked) chosen.add(checkbox.value);
    else chosen.delete(checkbox.value);
    updateCount();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (chosen.size < 2) return;
    result = [...chosen];
    dialog.close();
  });
  for (const button of dialog.querySelectorAll("[data-region-cancel]")) {
    button.addEventListener("click", () => dialog.close());
  }
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    onClose(result);
  }, { once: true });

  updateCount();
  document.body.append(dialog);
  dialog.showModal();
}
