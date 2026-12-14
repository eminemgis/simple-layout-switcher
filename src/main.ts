import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirm } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

type AppSettings = {
  hotkeyWord: string;
  hotkeySelection: string;
  layoutPair: string;
  autostart: boolean;
  switchSystemLayout: boolean;
};

type LayoutPairInfo = {
  id: string;
  label: string;
};

const el = {
  word: () => document.querySelector<HTMLInputElement>("#hotkey-word")!,
  selection: () => document.querySelector<HTMLInputElement>("#hotkey-selection")!,
  layout: () => document.querySelector<HTMLSelectElement>("#layout-pair")!,
  autostart: () => document.querySelector<HTMLInputElement>("#autostart")!,
  switchSystemLayout: () =>
    document.querySelector<HTMLInputElement>("#switch-system-layout")!,
  previewIn: () => document.querySelector<HTMLInputElement>("#preview-input")!,
  previewOut: () => document.querySelector<HTMLElement>("#preview-out")!,
  status: () => document.querySelector<HTMLElement>("#status")!,
  version: () => document.querySelector<HTMLElement>("#app-version")!,
  updateBtn: () => document.querySelector<HTMLButtonElement>("#update-btn")!,
};

let pendingUpdate: Update | null = null;
let checkingUpdate = false;
let confirmingUpdate = false;
let installingUpdate = false;

async function closePendingUpdate() {
  if (!pendingUpdate) return;
  const update = pendingUpdate;
  pendingUpdate = null;
  try {
    await update.close();
  } catch {
    // Resource may already be released after a failed install.
  }
}

function setUpdateButtonVisible(visible: boolean) {
  const btn = el.updateBtn();
  btn.hidden = !visible;
  btn.disabled = installingUpdate;
}

async function showCurrentVersion() {
  try {
    const version = await getVersion();
    el.version().textContent = `Version ${version}`;
  } catch {
    el.version().textContent = "Version unknown";
  }
}

async function refreshUpdateAvailability() {
  if (checkingUpdate || confirmingUpdate || installingUpdate) return;
  checkingUpdate = true;
  try {
    const update = await check();
    await closePendingUpdate();
    if (!update) {
      setUpdateButtonVisible(false);
      return;
    }
    pendingUpdate = update;
    setUpdateButtonVisible(true);
  } catch {
    await closePendingUpdate();
    setUpdateButtonVisible(false);
  } finally {
    checkingUpdate = false;
  }
}

async function installPendingUpdate() {
  const update = pendingUpdate;
  if (!update || installingUpdate) return;

  const notes = update.body?.trim() || "Bug fixes and improvements.";
  confirmingUpdate = true;
  let accepted = false;
  try {
    accepted = await confirm(
      `Version ${update.version} is available (you have ${update.currentVersion}).\n\n${notes}\n\nInstall the update now?`,
      {
        title: "Lang Switcher update",
        kind: "info",
        okLabel: "Update",
        cancelLabel: "Later",
      },
    );
  } finally {
    confirmingUpdate = false;
  }
  if (!accepted) return;

  installingUpdate = true;
  setUpdateButtonVisible(true);
  setStatus("Downloading update…");

  try {
    let downloaded = 0;
    let total = 0;
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
        setStatus("Downloading update…");
        return;
      }
      if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        if (total > 0) {
          const pct = Math.min(100, Math.round((downloaded / total) * 100));
          setStatus(`Downloading update… ${pct}%`);
        }
        return;
      }
      if (event.event === "Finished") {
        setStatus("Installing update…");
      }
    });
    pendingUpdate = null;
    setStatus("Restarting…");
    await relaunch();
  } catch (err) {
    installingUpdate = false;
    setUpdateButtonVisible(true);
    setStatus(String(err), true);
  }
}

function setStatus(message: string, isError = false) {
  const node = el.status();
  node.textContent = message;
  node.style.color = isError ? "#b42318" : "#5b6472";
}

function codeToToken(code: string, key: string): string | null {
  if (code.startsWith("Key") && code.length === 4) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  const special: Record<string, string> = {
    Space: "Space",
    Enter: "Enter",
    Escape: "Escape",
    Tab: "Tab",
    Backspace: "Backspace",
    Pause: "Pause",
    ScrollLock: "ScrollLock",
    Insert: "Insert",
    Delete: "Delete",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowUp: "ArrowUp",
    ArrowDown: "ArrowDown",
    ArrowLeft: "ArrowLeft",
    ArrowRight: "ArrowRight",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Backslash: "\\",
    Comma: ",",
    Period: ".",
    Slash: "/",
  };
  if (special[code]) return special[code];
  if (key.length === 1) return key.toUpperCase();
  return null;
}

function eventToHotkey(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const token = codeToToken(e.code, e.key);
  if (!token) return null;

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Meta");
  parts.push(token);
  return parts.join("+");
}

function bindHotkeyCapture(input: HTMLInputElement, label: string) {
  input.readOnly = true;
  input.placeholder = "Click, then press shortcut";

  input.addEventListener("focus", () => {
    input.classList.add("capturing");
    setStatus(`Press a shortcut for ${label}…`);
  });

  input.addEventListener("blur", () => {
    input.classList.remove("capturing");
  });

  input.addEventListener("keydown", (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (e.key === "Escape") {
      input.blur();
      setStatus("Cancelled");
      return;
    }

    if (e.key === "Backspace" || e.key === "Delete") {
      input.value = "";
      setStatus(`${label}: cleared`);
      return;
    }

    const hotkey = eventToHotkey(e);
    if (!hotkey) return;
    input.value = hotkey;
    setStatus(`${label}: ${hotkey}`);
    input.blur();
  });
}

function readForm(): AppSettings {
  return {
    hotkeyWord: el.word().value.trim(),
    hotkeySelection: el.selection().value.trim(),
    layoutPair: el.layout().value,
    autostart: el.autostart().checked,
    switchSystemLayout: el.switchSystemLayout().checked,
  };
}

function fillForm(settings: AppSettings) {
  el.word().value = settings.hotkeyWord;
  el.selection().value = settings.hotkeySelection;
  el.layout().value = settings.layoutPair;
  el.autostart().checked = settings.autostart;
  el.switchSystemLayout().checked = settings.switchSystemLayout ?? true;
}

async function load() {
  const [settings, pairs] = await Promise.all([
    invoke<AppSettings>("get_settings"),
    invoke<LayoutPairInfo[]>("list_layout_pairs"),
  ]);

  const select = el.layout();
  select.innerHTML = "";
  for (const pair of pairs) {
    const opt = document.createElement("option");
    opt.value = pair.id;
    opt.textContent = pair.label;
    select.appendChild(opt);
  }

  fillForm(settings);
  setStatus("Ready — click a hotkey field to change it");
}

async function save() {
  const settings = readForm();
  if (!settings.hotkeyWord || !settings.hotkeySelection) {
    setStatus("Both hotkeys are required", true);
    return;
  }
  if (settings.hotkeyWord === settings.hotkeySelection) {
    setStatus("Hotkeys must be different", true);
    return;
  }
  try {
    await invoke("save_settings", { settings });
    setStatus("Saved — hotkeys updated");
  } catch (err) {
    setStatus(String(err), true);
  }
}

async function preview() {
  const text = el.previewIn().value;
  const converted = await invoke<string>("convert_text", { text });
  el.previewOut().textContent = converted;
}

window.addEventListener("DOMContentLoaded", () => {
  bindHotkeyCapture(el.word(), "Last word");
  bindHotkeyCapture(el.selection(), "Selection");

  document.querySelector("#save-btn")?.addEventListener("click", () => {
    void save();
  });
  document.querySelector("#preview-btn")?.addEventListener("click", () => {
    void preview();
  });
  document.querySelector("#test-word-btn")?.addEventListener("click", () => {
    setStatus("Switch to target app… testing last word");
    void invoke("trigger_convert_word").catch((err) => setStatus(String(err), true));
  });
  document.querySelector("#test-sel-btn")?.addEventListener("click", () => {
    setStatus("Switch to target app… testing selection");
    void invoke("trigger_convert_selection").catch((err) =>
      setStatus(String(err), true),
    );
  });
  el.previewIn().addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void preview();
    }
  });
  el.updateBtn().addEventListener("click", () => {
    void installPendingUpdate();
  });
  void load().catch((err) => setStatus(String(err), true));
  void showCurrentVersion();
  void refreshUpdateAvailability();
  try {
    void getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (focused) void refreshUpdateAvailability();
    });
  } catch {
    // Window events are only available inside the Tauri webview.
  }
});
