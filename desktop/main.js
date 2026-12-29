const { app, BrowserWindow, WebContentsView, Menu, shell, dialog, session, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

// Self-update (Windows installer version only). If the add-on is somehow missing the app still opens normally.
let autoUpdater = null;
try {
  ({ autoUpdater } = require("electron-updater"));
} catch {
  autoUpdater = null;
}

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const ORIGIN = new URL(config.appUrl).origin;
const START = ORIGIN + (config.startPath || "/admin");

// How long the opening animation stays on screen at minimum (milliseconds). The admin page loads in the
// background meanwhile, so the app opens after whichever takes longer. Set "splashMinMs" in config.json
// to change it (0 = open as soon as the admin page is ready).
const SPLASH_MIN_MS = Number.isFinite(Number(config.splashMinMs)) ? Number(config.splashMinMs) : 2600;
const SPLASH_MAX_MS = 15000; // never wait longer than this, even if the page is very slow to load
const FADE_MS = 350;

// Only the management area (and printable invoices) may open inside the app.
const isAllowedInApp = (url) => {
  try {
    const u = new URL(url);
    return (
      u.origin === ORIGIN &&
      (u.pathname.startsWith("/admin") || u.pathname.startsWith("/invoice/") || u.pathname.startsWith("/credit-note/"))
    );
  } catch {
    return false;
  }
};

let win; // the window; it shows the splash itself
let view; // the admin web page, loaded in the background and placed over the splash when ready
let revealed = false;
let pageReady = false;
let minElapsed = false;

const page = () => view.webContents;

function layoutView() {
  if (!win || !view || !revealed) return;
  const [width, height] = win.getContentSize();
  view.setBounds({ x: 0, y: 0, width, height });
}

// Show the admin page once BOTH the animation has had its time and the page has finished loading.
function maybeReveal() {
  if (revealed || !pageReady || !minElapsed || !win || win.isDestroyed()) return;
  revealed = true;
  // Fade the splash out, then slide the real page in over it.
  win.webContents.executeJavaScript("document.body.classList.add('leaving')").catch(() => {});
  setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    win.contentView.addChildView(view);
    layoutView();
    page().focus();
    // The splash is hidden now: stop its animations so they don't use the graphics card.
    win.webContents.loadURL("about:blank").catch(() => {});
    startUpdateChecks();
  }, FADE_MS);
}

/* ------------------------------ Updates ------------------------------ */
// The app asks GitHub Releases whether a newer version exists. If so it offers "Update now / Later".
// "Update now" downloads it, restarts the app and installs it by itself: no installer to click through.
// Not available in the portable .exe or when running from source (npm start).
const UPDATE_CHECK_EVERY_MS = 4 * 60 * 60 * 1000; // kitchen PCs stay on all day, so check again every 4 hours
let updaterReady = false;
let updateBusy = false; // a prompt or download is already in progress
let manualCheck = false;

function canSelfUpdate() {
  return !!autoUpdater && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE;
}

// A small window so staff can see that an update is happening.
let updateWin = null;

async function showUpdateWindow() {
  updateWin = new BrowserWindow({
    width: 420,
    height: 190,
    useContentSize: true,
    parent: win,
    modal: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: "#282345",
    title: "Updating Mithara Admin",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  updateWin.removeMenu();
  await updateWin.loadFile(path.join(__dirname, "update.html"));
  updateWin.show();
}

function setUpdateStatus(title, text, percent) {
  if (!updateWin || updateWin.isDestroyed()) return;
  const data = JSON.stringify({ title, text, percent });
  updateWin.webContents
    .executeJavaScript(`{ const d = ${data}; document.getElementById("title").textContent = d.title; document.getElementById("text").textContent = d.text; document.getElementById("bar").value = d.percent; }`)
    .catch(() => {});
}

function closeUpdateWindow() {
  if (updateWin && !updateWin.isDestroyed()) updateWin.destroy();
  updateWin = null;
}

function setupUpdater() {
  if (updaterReady || !canSelfUpdate()) return;
  updaterReady = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;

  autoUpdater.on("update-available", async (info) => {
    if (updateBusy) return;
    updateBusy = true;
    manualCheck = false;
    const { response } = await dialog.showMessageBox(win, {
      type: "info",
      title: "Update available",
      message: `A new version of Mithara Admin is ready (${info.version}).`,
      detail: "Update now? The app restarts and installs it in a few seconds.",
      buttons: ["Update now", "Later"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) {
      try {
        await showUpdateWindow().catch(() => {}); // the update carries on even if this window cannot open
        await autoUpdater.downloadUpdate();
      } catch {
        updateBusy = false;
        closeUpdateWindow();
        win.setProgressBar(-1);
        dialog.showMessageBox(win, { type: "warning", message: "The update could not be downloaded.", detail: "Please check the internet connection and try again from Help → Check for updates." });
      }
    } else {
      updateBusy = false;
    }
  });

  autoUpdater.on("download-progress", (p) => {
    if (win && !win.isDestroyed()) win.setProgressBar(Math.max(0, Math.min(1, p.percent / 100)));
    const percent = Math.round(p.percent);
    setUpdateStatus("Downloading update", `${percent}% downloaded. Please keep the PC on.`, percent);
  });

  autoUpdater.on("update-downloaded", () => {
    if (win && !win.isDestroyed()) win.setProgressBar(-1);
    setUpdateStatus("Installing update", "The app will close and reopen by itself. Please wait.", 100);
    // Give staff time to read that, then install silently and reopen.
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 4000);
  });

  autoUpdater.on("update-not-available", () => {
    if (manualCheck) {
      manualCheck = false;
      dialog.showMessageBox(win, { type: "info", message: "You're up to date.", detail: `Mithara Admin v${app.getVersion()}` });
    }
  });

  autoUpdater.on("error", () => {
    updateBusy = false;
    if (manualCheck) {
      manualCheck = false;
      dialog.showMessageBox(win, { type: "warning", message: "Could not check for updates.", detail: "Please check the internet connection and try again." });
    }
  });
}

function checkForUpdates(manual = false) {
  if (!canSelfUpdate()) {
    if (manual) {
      dialog.showMessageBox(win, {
        type: "info",
        message: "Updates are not available in this version.",
        detail: "Install the normal Setup version of Mithara Admin to get in-app updates.",
      });
    }
    return;
  }
  setupUpdater();
  if (updateBusy) return;
  manualCheck = manual;
  autoUpdater.checkForUpdates().catch(() => {});
}

let updateChecksStarted = false;
function startUpdateChecks() {
  if (updateChecksStarted || !canSelfUpdate()) return;
  updateChecksStarted = true;
  setTimeout(() => checkForUpdates(false), 6000); // a few seconds after the app is on screen, never during the splash
  setInterval(() => checkForUpdates(false), UPDATE_CHECK_EVERY_MS);
}

/* ------------------------------ KOT printing ------------------------------ */
// Electron has no print preview, so the KOT goes straight to the thermal printer chosen on this PC.
const printerFile = () => path.join(app.getPath("userData"), "kot-printer.json");

function savedPrinter() {
  try {
    return JSON.parse(fs.readFileSync(printerFile(), "utf8")).name || "";
  } catch {
    return "";
  }
}

async function choosePrinter() {
  const printers = await page().getPrintersAsync();
  if (!printers.length) {
    await dialog.showMessageBox(win, { type: "warning", message: "No printers found on this computer." });
    return "";
  }
  const current = savedPrinter();
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    title: "KOT printer",
    message: "Which printer should print KOTs?",
    detail: current ? `Current: ${current}` : "You can change this later from the Mithara menu.",
    buttons: [...printers.map((p) => p.displayName || p.name), "Cancel"],
    cancelId: printers.length,
    noLink: true,
  });
  if (response >= printers.length) return "";
  const { name } = printers[response];
  fs.writeFileSync(printerFile(), JSON.stringify({ name }));
  return name;
}

async function printKot({ html, widthMm, heightMm }) {
  let deviceName = savedPrinter();
  const printers = await page().getPrintersAsync();
  if (!printers.some((p) => p.name === deviceName)) deviceName = await choosePrinter();
  if (!deviceName) return { ok: false, cancelled: true };

  const slip = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await slip.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    return await new Promise((resolve) => {
      slip.webContents.print(
        {
          silent: true,
          deviceName,
          printBackground: true,
          margins: { marginType: "none" },
          pageSize: { width: Math.round(widthMm * 1000), height: Math.round(heightMm * 1000) }, // microns
        },
        (ok, reason) => resolve({ ok, error: ok ? "" : `${reason} (printer: ${deviceName})` })
      );
    });
  } finally {
    slip.destroy();
  }
}

ipcMain.handle("print-kot", async (event, job) => {
  if (!isAllowedInApp(event.senderFrame.url)) return { ok: false, error: "Not allowed" };
  try {
    return await printKot(job);
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

/* ------------------------------ Google sign-in ------------------------------ */
// Google does not allow sign-in inside the app, so it happens in the normal browser. The browser then opens
// mithara://auth?code=... which Windows hands back to this app. The code only works with the secret that
// the app's own page saved when sign-in started.
const PROTOCOL = "mithara";

function signInUrlFrom(argv) {
  const link = argv.find((a) => a.startsWith(PROTOCOL + "://"));
  if (!link) return null;
  try {
    const u = new URL(link);
    const code = u.searchParams.get("code") || "";
    if (u.hostname !== "auth" || !/^[\w-]{10,200}$/.test(code)) return null;
    return `${ORIGIN}/admin/login?dcode=${encodeURIComponent(code)}`;
  } catch {
    return null;
  }
}

ipcMain.handle("google-signin", async (event, url) => {
  try {
    const u = new URL(url);
    if (!isAllowedInApp(event.senderFrame.url) || u.protocol !== "https:" || !u.hostname.endsWith(".supabase.co") || u.pathname !== "/auth/v1/authorize") return false;
    await shell.openExternal(u.href);
    return true;
  } catch {
    return false;
  }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    title: "Mithara Admin",
    icon: path.join(__dirname, "build", "icon.png"),
    backgroundColor: "#282345", // brand purple, so there is never a white flash
    show: false, // appear only once the splash is painted, not as an empty frame
    // The menu bar (Mithara / View / Help) stays visible: it is the only way to reach "Check for updates" and
    // "About", and hiding it behind the Alt key did not work reliably now that the page sits in its own layer.
    autoHideMenuBar: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.maximize();

  // The admin page loads in a separate view that is NOT on screen yet.
  view = new WebContentsView({
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.js") },
  });
  view.setBackgroundColor("#ffffff");

  for (const ev of ["resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
    win.on(ev, layoutView);
  }

  // 1) The splash appears at once from the local disk, and its minimum time starts when it is visible.
  win.once("ready-to-show", () => {
    win.show();
    setTimeout(() => {
      minElapsed = true;
      maybeReveal();
    }, SPLASH_MIN_MS);
  });
  win.loadFile(path.join(__dirname, "splash.html"));

  // 2) Meanwhile the real admin page loads behind it.
  page().once("did-finish-load", () => {
    pageReady = true;
    maybeReveal();
  });
  page().loadURL(signInUrlFrom(process.argv) || START);

  // Safety net: if the page is extremely slow, show whatever we have rather than keep the splash forever.
  setTimeout(() => {
    pageReady = true;
    minElapsed = true;
    maybeReveal();
  }, SPLASH_MAX_MS);

  // Anything outside the admin area (the public site, other sites) opens in the normal browser.
  page().setWindowOpenHandler(({ url }) => {
    if (isAllowedInApp(url)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  page().on("will-navigate", (e, url) => {
    if (!isAllowedInApp(url)) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });

  // No internet / server unreachable -> friendly retry page instead of a blank window.
  page().on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && !url.startsWith("file:")) {
      page().loadFile(path.join(__dirname, "offline.html"));
    }
  });
}

// The app shows the live website, so its saved copy of the site's files must never be older than the website.
// After a new deployment the old file names no longer exist on the server; an old saved copy then fails with
// "We couldn't open the console". Clearing these is safe: sign-in and settings (local storage) are kept.
const clearSavedSiteFiles = () =>
  Promise.all([
    session.defaultSession.clearCache(),
    session.defaultSession.clearStorageData({ storages: ["cachestorage", "serviceworkers"] }),
  ]).catch(() => {});

const go = (url) => page().loadURL(url);
const zoom = (delta) => page().setZoomLevel(delta === 0 ? 0 : page().getZoomLevel() + delta);

function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Mithara",
        submenu: [
          { label: "Dashboard", click: () => go(ORIGIN + "/admin/dashboard") },
          { label: "Orders", click: () => go(ORIGIN + "/admin/orders") },
          { label: "Kitchen", click: () => go(ORIGIN + "/admin/kitchen") },
          { type: "separator" },
          { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => void clearSavedSiteFiles().then(() => go(START)) },
          { label: "Print…", accelerator: "CmdOrCtrl+P", click: () => page().print() },
          { label: "Choose KOT printer…", click: () => void choosePrinter() },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "togglefullscreen" },
          // Zoom is applied to the admin page itself (the page sits inside the window as its own view).
          { label: "Zoom in", accelerator: "CmdOrCtrl+Plus", click: () => zoom(0.5) },
          { label: "Zoom in (alt)", accelerator: "CmdOrCtrl+=", visible: false, click: () => zoom(0.5) },
          { label: "Zoom out", accelerator: "CmdOrCtrl+-", click: () => zoom(-0.5) },
          { label: "Actual size", accelerator: "CmdOrCtrl+0", click: () => zoom(0) },
        ],
      },
      {
        label: "Help",
        submenu: [
          { label: "Check for updates…", accelerator: "CmdOrCtrl+Shift+U", click: () => checkForUpdates(true) },
          { type: "separator" },
          { label: "About", click: () => dialog.showMessageBox(win, { message: `Mithara Admin v${app.getVersion()}` }) },
        ],
      },
    ])
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const signInUrl = signInUrlFrom(argv);
    if (signInUrl && view) page().loadURL(signInUrl).catch(() => {});
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(async () => {
    // Tell Windows that mithara:// links belong to this app (installed version only).
    if (app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE) app.setAsDefaultProtocolClient(PROTOCOL);
    // Start from fresh site files every time. The splash is shown while the page loads, so this costs nothing visible.
    await clearSavedSiteFiles();
    createWindow();
    buildMenu();
  });
  app.on("window-all-closed", () => app.quit());
}
