/**
 * PagePilot service worker.
 *
 * The side panel owns the conversation and the agent loop. The worker only
 * wires up entry points and keeps the toolbar button pointing at the panel.
 */

async function configurePanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.warn("[PagePilot] Could not configure side panel:", error);
  }
}

configurePanel();

chrome.runtime.onInstalled.addListener((details) => {
  configurePanel();

  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(configurePanel);

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "open-pilot") return;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.windowId != null) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } catch (error) {
    console.warn("[PagePilot] Could not open side panel:", error);
  }
});
