import { icon } from "./icons.js";

let pickerId = 0;

function createPicker({ opener = document.activeElement, title, onClose }) {
  const titleId = `picker-title-${++pickerId}`;
  const helpId = `picker-instructions-${pickerId}`;
  const dialog = document.createElement("dialog");
  dialog.className = "settings-dialog picker-dialog";
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.innerHTML = `<form class="settings-content picker-content" method="dialog">
    <div class="settings-header">
      <h2 id="${titleId}" tabindex="-1" autofocus></h2>
      <button class="settings-close" type="button" aria-label="Close picker">${icon("close")}</button>
    </div>
    <p class="picker-instructions" id="${helpId}" hidden>Choose at least two regions.</p>
    <div class="picker-list"></div>
    <div class="picker-footer" hidden></div>
  </form>`;

  const form = dialog.querySelector("form");
  const heading = dialog.querySelector("h2");
  const instructions = dialog.querySelector(".picker-instructions");
  const list = dialog.querySelector(".picker-list");
  const footer = dialog.querySelector(".picker-footer");
  let result = null;

  heading.textContent = title;
  function close(value = null) {
    result = value;
    dialog.close();
  }

  function show() {
    document.body.append(dialog);
    dialog.showModal();
    heading.focus({ preventScroll: true });
  }

  function setTitle(text, multiple) {
    heading.textContent = text;
    instructions.hidden = !multiple;
    if (multiple) dialog.setAttribute("aria-describedby", helpId);
    else dialog.removeAttribute("aria-describedby");
  }

  dialog.querySelector(".settings-close").addEventListener("click", () => close());
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    onClose(result);
    if (!opener?.isConnected && opener?.id && document.activeElement === document.body) {
      document.getElementById(opener.id)?.focus({ preventScroll: true });
    }
  }, { once: true });

  dialog.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const controls = [...dialog.querySelectorAll(".picker-list button, .picker-list input, .picker-multiple")];
    const index = controls.indexOf(document.activeElement);
    if (!controls.length || (index < 0 && document.activeElement !== heading)) return;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? controls.length - 1
      : event.key === "ArrowDown" ? Math.min(index + 1, controls.length - 1)
      : index < 0 ? controls.length - 1 : Math.max(0, index - 1);
    event.preventDefault();
    controls[next].focus();
  });

  return { form, heading, list, footer, close, show, setTitle };
}

function addOptionParts(row, { name, description, symbol }, fallback) {
  row.className = "picker-option";
  const badge = document.createElement("span");
  badge.className = "picker-option-icon";
  badge.setAttribute("aria-hidden", "true");
  badge.innerHTML = icon(symbol ?? fallback, 18);
  if (!badge.firstElementChild.childElementCount) badge.textContent = symbol ?? "";

  const copy = document.createElement("span");
  copy.className = "picker-option-copy";
  const label = document.createElement("strong");
  label.textContent = name;
  copy.append(label);
  if (description) {
    const details = document.createElement("small");
    details.textContent = description;
    copy.append(details);
  }

  const mark = document.createElement("span");
  mark.className = "picker-option-mark";
  row.append(badge, copy, mark);
  return mark;
}

function optionButton(option, selected, onSelect, fallback = "pin") {
  const row = document.createElement("button");
  row.type = "button";
  row.setAttribute("aria-pressed", String(selected));
  const mark = addOptionParts(row, option, fallback);
  mark.setAttribute("aria-hidden", "true");
  if (selected) mark.innerHTML = icon("check", 18);
  row.addEventListener("click", onSelect);
  return row;
}

function showGroups(list, groups, makeRow) {
  list.replaceChildren();
  for (const { label, options } of groups) {
    if (!options.length) continue;
    const group = document.createElement(label ? "fieldset" : "div");
    group.className = "picker-group";
    if (label) {
      const heading = document.createElement("legend");
      heading.textContent = label;
      group.append(heading);
    }
    group.append(...options.map(makeRow));
    list.append(group);
  }
  list.scrollTop = 0;
}

export function chooseOption({ opener, title, groups, selected, onClose }) {
  const picker = createPicker({ opener, title, onClose });
  showGroups(picker.list, groups, option => optionButton(option, option.id === selected, () => picker.close(option.id)));
  picker.show();
}

export function chooseRegions({ opener, groups, selected, countCountries, onClose }) {
  const available = new Set(groups.flatMap(group => group.options.map(({ id }) => id)));
  const chosen = new Set((Array.isArray(selected) ? selected : [selected]).filter(id => available.has(id)));
  const combined = Array.isArray(selected) && chosen.size >= 2;
  const picker = createPicker({ opener, title: "Choose a region", onClose });
  const { form, heading, list, footer, close, setTitle } = picker;
  let multiple = false;

  function renderSingle() {
    multiple = false;
    setTitle("Choose a region", multiple);
    showGroups(list, [{ options: [{ id: "world", name: "Whole world", symbol: "globe" }] }, ...groups],
      option => optionButton(option, option.id === selected, () => close(option.id)));

    const actions = document.createElement("div");
    actions.className = "picker-actions";
    const more = optionButton({ name: "Choose multiple regions…", symbol: "plus" }, combined, renderMultiple);
    more.classList.add("picker-multiple");
    actions.append(more);
    footer.replaceChildren(actions);
    footer.hidden = false;
    if (form.closest("dialog").open) heading.focus({ preventScroll: true });
  }

  function renderMultiple() {
    multiple = true;
    setTitle("Choose regions", multiple);
    showGroups(list, groups, option => {
      const row = document.createElement("label");
      const mark = addOptionParts(row, option, "pin");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = option.id;
      checkbox.checked = chosen.has(option.id);
      mark.append(checkbox);
      return row;
    });

    footer.innerHTML = `<p class="picker-help" role="status" aria-atomic="true"></p>
      <div class="settings-actions picker-actions">
        <button class="subtle" type="button" data-picker-back>Back</button>
        <button class="subtle" type="button" data-picker-cancel>Cancel</button>
        <button class="primary" type="submit">Use these regions</button>
      </div>`;
    footer.querySelector("[data-picker-back]").addEventListener("click", renderSingle);
    footer.querySelector("[data-picker-cancel]").addEventListener("click", () => close());
    updateCount();
    heading.focus({ preventScroll: true });
  }

  function updateCount() {
    const count = countCountries([...chosen]);
    footer.querySelector(".picker-help").textContent = `${chosen.size} ${chosen.size === 1 ? "region" : "regions"} · ${count} unique ${count === 1 ? "country" : "countries"}`;
    footer.querySelector("[type='submit']").disabled = chosen.size < 2;
  }

  list.addEventListener("change", event => {
    const checkbox = event.target;
    if (!multiple || checkbox.type !== "checkbox") return;
    if (checkbox.checked) chosen.add(checkbox.value);
    else chosen.delete(checkbox.value);
    updateCount();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (multiple && chosen.size >= 2) close([...chosen]);
  });

  renderSingle();
  picker.show();
}
