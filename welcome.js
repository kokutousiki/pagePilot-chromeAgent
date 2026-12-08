const button = document.getElementById("openPanel");
const status = document.getElementById("status");

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "正在打开侧边栏…";

  try {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
    status.textContent = "侧边栏已打开。接下来在面板里连接模型即可。";
    button.querySelector("span").textContent = "已打开，去看右侧";
  } catch (error) {
    status.textContent =
      "无法自动打开。请点击浏览器工具栏上的 PagePilot 图标，或按 Ctrl+Shift+Y。";
    button.disabled = false;
    console.warn("[PagePilot] Could not open side panel:", error);
  }
});
