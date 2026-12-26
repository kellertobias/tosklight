"use strict";

const { invoke } = window.__TAURI__.core;
const find = (selector) => document.querySelector(selector);
const actions = new Map();
const icons = {
  current: "m7 12 3 3 7-7",
  warning: "M12 7v10m-4-4 4 4 4-4",
  error: "M12 7v6m0 3v.5",
  info: "M12 11v5m0-9v.5",
};

function status(message, tone = "info") {
  find("#message").textContent = String(message);
  find("#icon").setAttribute("d", icons[tone]);
  find("#icon").closest("svg").dataset.tone = tone;
}

function report(error) {
  status(error, "error");
}

function visit(destination) {
  return invoke("visit", { destination }).catch(report);
}

let opening = false;
async function openProduct(product) {
  if (opening) return;
  opening = true;
  status("Opening " + product.name + "…");
  for (const tile of actions.values()) tile.querySelector(".launch").disabled = true;
  try {
    await invoke("launch", { product: product.id });
  } catch (error) {
    report(error);
  } finally {
    opening = false;
    for (const tile of actions.values()) tile.querySelector(".launch").disabled = false;
  }
}

function addProduct(product, role, version) {
  const tile = find("#tile").content.firstElementChild.cloneNode(true);
  const launch = tile.querySelector(".launch");
  launch.querySelector("strong").textContent = product.name;
  launch.querySelector("span").textContent = role;
  launch.querySelector("img").src = product.name + ".png";
  launch.addEventListener("click", () => openProduct(product));
  const installed = tile.querySelector(".installed");
  installed.textContent = product.application ? version || "Local build" : "Missing";
  if (!product.application) installed.dataset.tone = "warning";
  const update = tile.querySelector(".update");
  update.setAttribute("aria-label", "Download suite update for " + product.name);
  update.title = "Download the complete suite.";
  update.addEventListener("click", () => visit("download"));
  find("main").append(tile);
  actions.set(product.id, tile);
}

function showVersions(text, available, tone) {
  for (const tile of actions.values()) {
    const latest = tile.querySelector(".latest");
    latest.textContent = text;
    latest.dataset.tone = tone;
    tile.querySelector(".update").hidden = !available;
  }
  find("#all").disabled = !available;
}

async function check(suite) {
  find("#check").disabled = true;
  showVersions("Checking…", false, "");
  status("Checking GitHub Releases…");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("https://api.github.com/repos/kellertobias/tosklight/releases/latest", {
      signal: controller.signal, credentials: "omit", redirect: "error", cache: "no-store",
    });
    if (!response.ok) throw new Error("GitHub returned HTTP " + response.status);
    const release = await response.json();
    if (release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(release.tag_name)
        || !release.assets.some((asset) => asset.name === suite.asset && asset.size > 0)) {
      throw new Error("The release does not yet include this platform.");
    }
    const version = release.tag_name.slice(1);
    const available = version !== suite.version || suite.products.some((p) => !p.application);
    showVersions(version, available, available ? "warning" : "current");
    if (!opening) {
      if (available) status("Download the complete suite and extract it to a new folder. Keep your previous folder and its data.", "warning");
      else status("All ToskLight applications are up to date.", "current");
    }
  } catch {
    showVersions("Not checked", false, "");
    if (!opening) status("Could not check for updates. Check your connection and try again. Installed apps can still open.", "error");
  } finally {
    clearTimeout(timer);
    find("#check").disabled = false;
  }
}

async function start() {
  const suite = await invoke("catalog");
  try {
    const manifest = await (await fetch("products.json")).json();
    find("#version").textContent = "Launcher  " + (suite.version || "Local build");
    for (const product of suite.products) {
      const entry = manifest.find((row) => row.id === product.id);
      if (entry?.name !== product.name) throw new Error("The application catalog is incomplete.");
      addProduct(product, entry.role, suite.version);
    }
    if (suite.smoke) {
      // The native handler validates all three target paths but never starts
      // hardware or reaches out to GitHub during the release smoke test.
      await Promise.all([...document.images].map((image) => image.decode()));
      if (actions.size !== 3 || getComputedStyle(find("main")).display !== "grid") {
        throw new Error("Incomplete launcher layout");
      }
      for (const product of suite.products) await invoke("launch", { product: product.id });
      await invoke("smoke_result", { error: null });
      return;
    }
    find("#notes").addEventListener("click", () => visit("notes"));
    find("#download").addEventListener("click", () => visit("download"));
    find("#all").addEventListener("click", () => visit("download"));
    find("#check").addEventListener("click", () => check(suite));
    await check(suite);
  } catch (error) {
    if (suite.smoke) await invoke("smoke_result", { error: String(error) });
    throw error;
  }
}

start().catch(report);
