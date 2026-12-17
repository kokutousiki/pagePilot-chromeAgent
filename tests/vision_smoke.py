"""Exercise real tab capture in a disposable Chromium profile with fake models.

Run python scripts/package_extension.py and then python tests/vision_smoke.py.
Requires Playwright and its Chromium browser. All external requests are intercepted.
"""
import json
import tempfile
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parents[1]
VERSION = json.loads((BASE / "manifest.json").read_text(encoding="utf-8"))["version"]
HTML = """<!doctype html><html><head><meta charset="utf-8"><title>Vision test</title>
<style>body{font:16px system-ui;padding:80px 4px}input{width:85px;border:1px solid;height:30px}
button{border:0;border-radius:6px;background:#3157f6;height:38px;width:38px;vertical-align:middle}
</style></head><body><p>Search in library</p><input aria-label="book" value="PRIVATE">
<button id="unknown" onclick="this.textContent='done'"><svg width="22" height="22"
stroke="white" stroke-width="2" fill="none"><circle cx="9" cy="9" r="6"/>
<path d="M13 13L20 20"/></svg></button><p>Find an article</p></body></html>"""


def run():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
        ext = Path(tmp) / "extension"
        with zipfile.ZipFile(BASE / f"PagePilot-v{VERSION}.zip") as z:
            z.extractall(ext)
        ctx = pw.chromium.launch_persistent_context(
            str(Path(tmp) / "profile"), channel="chromium", headless=True,
            args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                  "--disable-background-networking"], viewport={"width": 390, "height": 735})
        try:
            worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            root = worker.url.rsplit("/", 1)[0]
            queue, main, vision, errors = [], [], [], []
            fail = False

            def route(req):
                url = req.request.url
                if url.startswith(root + "/"):
                    return req.continue_()
                if url.startswith("https://books.test/"):
                    return req.fulfill(status=200, content_type="text/html", body=HTML)
                if url.startswith("https://visual.test/"):
                    vision.append((req.request.post_data_json, req.request.headers.get("authorization")))
                    if fail:
                        return req.fulfill(status=400, json={"error": {"message": "unsupported image"}})
                    message = {"content": "magnifying glass icon"}
                elif url.startswith("https://text.test/"):
                    main.append(req.request.post_data_json)
                    message = queue.pop(0) if queue else {"content": "ok"}
                else:
                    return req.abort()
                return req.fulfill(status=200, json={"choices": [{"message": {"role": "assistant", **message}}]})

            def tool(name, args):
                return {"id": f"call-{len(main)}-{len(queue)}-{name}", "type": "function",
                        "function": {"name": name, "arguments": json.dumps(args)}}

            def enqueue(*items):
                queue.append({"content": "", "tool_calls": list(items)})

            ctx.route("**/*", route)
            page = ctx.new_page()
            page.goto("https://books.test/index?token=not-for-vision")
            panel = ctx.new_page()
            panel.set_default_timeout(14000)
            panel.on("pageerror", lambda e: errors.append(str(e)))
            panel.goto(root + "/sidepanel.html")
            settings = {"provider": "custom", "model": "text", "baseUrl": "https://text.test/v1",
                        "apiKey": "text-key", "visionBaseUrl": "https://visual.test/v1",
                        "visionModel": "eyes", "visionApiKey": "visual-key"}
            panel.evaluate("s=>chrome.storage.local.set({pp_settings_v1:s})", settings)
            panel.reload()
            page.bring_to_front()
            panel.wait_for_timeout(500)
            click = panel.click

            def send(text):
                panel.fill("#input", text)
                click("#btnSend")

            def done():
                panel.locator("#btnStop").wait_for(state="hidden")
                panel.wait_for_timeout(650)

            enqueue(tool("read_page", {}))
            enqueue(tool("click_element", {"element_id": "e2"}), tool("press_key", {"key": "Enter"}))
            enqueue(tool("click_element", {"element_id": "e2"}))
            send("Identify and use the icon")
            panel.locator("#visionDialog").wait_for()
            assert not vision and not page.inner_text("#unknown")
            assert panel.input_value("#visionOnce") == "eyes"
            img = panel.get_attribute("#visionImage", "src")
            assert img.startswith("data:image/png;base64,")
            mask = panel.eval_on_selector("#visionImage", """im=>{
              const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;
              const g=c.getContext("2d");g.drawImage(im,0,0);const px=g.getImageData(0,0,c.width,c.height).data;
              let gray=0,blue=0;
              for(let i=0;i<px.length;i+=4){
                if(px[i]===105 && px[i+1]===115 && px[i+2]===131) gray++;
                if(px[i]===36 && px[i+1]===87 && px[i+2]===255) blue++;
              }
              return [gray,blue,c.width,c.height]
            }""")
            print("Masked pixels, outline pixels, crop size", mask)
            assert mask[0] > 100 and mask[1] > 20 and mask[2] < 390 and mask[3] < 735
            panel.wait_for_timeout(230)
            (BASE / ".tmp").mkdir(exist_ok=True)
            panel.screenshot(path=str(BASE / ".tmp/vision-preview.png"))
            click("#visionSend")
            panel.locator(".approval-btn.is-danger").wait_for()
            assert len(vision) == 1 and not page.inner_text("#unknown")
            payload, auth = vision[0]
            assert auth == "Bearer visual-key" and payload["model"] == "eyes" and "tools" not in payload
            assert payload["messages"][1]["content"][1]["image_url"]["url"] == img
            assert "not-for-vision" not in str(payload) and "PRIVATE" not in str(payload)
            assert "magnifying glass icon" in str(main[-1]) and "data:image/" not in str(main)
            assert "未执行" in str(main[-1])
            click(".approval-btn.is-danger")
            done()
            assert not panel.get_attribute("#visionImage", "src")
            assert "data:image/" not in str(panel.evaluate("()=>chrome.storage.local.get(null)"))
            print("Preview, isolation, deferred action, approval and no image history OK")

            fail = True
            enqueue(tool("inspect_control", {"element_id": "e2"}))
            send("Check the control")
            panel.locator("#visionDialog").wait_for()
            click("#visionSend")
            panel.locator("#visionStatus", has_text="未能辨别").wait_for()
            panel.fill("#visionAnnotation", "Search books")
            click("#visionSend")
            done()
            assert len(vision) == 2 and "Search books" in str(main[-1])
            print("Text-only fallback and manual annotation OK")

            enqueue(tool("inspect_control", {"element_id": "e2"}))
            send("Try again")
            panel.locator("#visionDialog").wait_for()
            page.locator("#unknown").evaluate("el=>el.setAttribute('title','changed')")
            click("#visionSend")
            panel.locator("#visionStatus", has_text="未能辨别").wait_for()
            click("#visionStop")
            done()
            assert len(vision) == 2
            print("Changed target, stop and no post-change upload OK")

            page.locator("#unknown").evaluate("el=>el.removeAttribute('title')")
            panel.evaluate('()=>chrome.storage.local.set({pp_site_rules_v1:{"https://books.test":"full"}})')
            enqueue(tool("inspect_control", {"element_id": "e2"}))
            send("Full needs image consent too")
            panel.locator("#visionDialog").wait_for()
            assert len(vision) == 2
            click("#visionSkip")
            done()
            assert len(vision) == 2 and "跳过截图" in str(main[-1])
            panel.evaluate('()=>chrome.storage.local.set({pp_site_rules_v1:{"books.test":"block"}})')
            enqueue(tool("inspect_control", {"element_id": "e2"}))
            send("Blocked")
            done()
            assert not panel.locator("#visionDialog").is_visible()
            assert "阻止" in panel.inner_text("#messages") and len(vision) == 2
            panel.evaluate('()=>chrome.storage.local.set({pp_site_rules_v1:{}})')
            print("Full access still asks, skip and blocked sites OK")

            def open_settings():
                click("#btnSettings")
                panel.locator("#visionTriggers").wait_for()

            def save_settings():
                click("#btnSave")
                panel.locator("#settingsDialog").wait_for(state="hidden")

            def inspect_icon():
                page.bring_to_front()
                enqueue(tool("inspect_control", {"element_id": "e2"}))
                send("Identify this icon")

            open_settings()
            assert panel.get_attribute("#visionTriggers", "data-selected") == "preview"
            click('[data-trigger="manual"]')
            save_settings()
            inspect_icon()
            panel.locator("#visionDialog").wait_for()
            assert not panel.get_attribute("#visionImage", "src") and len(vision) == 2
            click("#visionSend")
            panel.locator("#visionImage").wait_for()
            assert panel.get_attribute("#visionImage", "src").startswith("data:image/png;")
            click("#visionSkip")
            done()
            print("Manual capture and local-only preview OK")

            open_settings()
            click('[data-trigger="auto"]')
            panel.locator('#visionAutoSites input[value="https://books.test"]').check()
            panel.locator("#visionAutoPanel").scroll_into_view_if_needed()
            panel.screenshot(path=str(BASE / ".tmp/vision-trigger.png"))
            panel.once("dialog", lambda d: d.dismiss())
            click("#btnSave")
            assert panel.locator("#settingsDialog").is_visible()
            panel.once("dialog", lambda d: d.accept())
            save_settings()
            panel.reload()
            page.bring_to_front()
            panel.wait_for_timeout(500)
            fail = False
            enqueue(tool("read_page", {}))
            enqueue(tool("click_element", {"element_id": "e2"}))
            enqueue(tool("click_element", {"element_id": "e2"}))
            send("Look at the icon")
            panel.locator(".approval-btn.is-danger").wait_for()
            assert not panel.locator("#visionDialog").is_visible() and len(vision) == 3
            assert not page.inner_text("#unknown") and "magnifying glass icon" in str(main[-1])
            click(".approval-btn.is-danger")
            done()
            print("Auto trigger, reload, deduplication and separate action approval OK")

            open_settings()
            wide = panel.locator('input[data-viewport="https://books.test"]')
            assert not wide.is_checked()
            wide.check()
            dialogs = []
            panel.once("dialog", lambda d: (dialogs.append(d.message),d.dismiss()))
            click("#btnSave")
            assert "整个网页可见区" in dialogs[0] and "https://books.test" in dialogs[0]
            assert not panel.evaluate("async()=> (await chrome.storage.local.get('pp_settings_v1')).pp_settings_v1.visionViewportSites")
            panel.once("dialog", lambda d: d.accept())
            save_settings()
            assert panel.evaluate("async()=> (await chrome.storage.local.get('pp_settings_v1')).pp_settings_v1.visionViewportSites")==["https://books.test"]
            print("Separate viewport permission, cancel and grant OK")

            enqueue(tool("click_element", {"element_id":"e99999"}),tool("click_element", {"element_id":"e2"}))
            send("Stale reference")
            done()
            assert "页面重绘或控件已失效" in str(main[-1]) and not page.inner_text("#unknown")
            assert len(vision)==3
            print("Stale target triggers a fresh plan and cancels sibling actions OK")

            page.evaluate("""()=>{let el=document.createElement('input');el.type='password';
              el.style='position:fixed;top:205px;left:26px';document.body.append(el)}""")
            inspect_icon()
            done()
            assert not panel.locator("#visionDialog").is_visible() and len(vision)==3
            assert "局部截图包含敏感区域" in str(main[-1]) and "局部截图包含敏感区域" in panel.inner_text("body")
            page.evaluate("()=>document.querySelector('input[type=password]').remove()")
            fail = True
            inspect_icon()
            done()
            assert not panel.locator("#visionDialog").is_visible() and len(vision)==4
            assert "HTTP 400" in str(main[-1]) and "已截图，辨别失败" in panel.inner_text("body")
            print("Sensitive area and visual HTTP errors use page information without a popup OK")

            open_settings()
            panel.locator('#visionAutoSites input[value="https://books.test"]').uncheck()
            save_settings()
            inspect_icon()
            done()
            assert not panel.locator("#visionDialog").is_visible() and len(vision)==4
            stored = panel.evaluate("async()=> (await chrome.storage.local.get('pp_settings_v1')).pp_settings_v1")
            assert stored["visionTrigger"]=="auto" and not stored["visionAutoSites"] and not stored["visionAutoTarget"]
            assert not stored["visionViewportSites"]
            assert "未获自动发图授权" in str(main[-1])
            print("Revoking the final site keeps automatic mode without sending or prompting OK")

            panel.evaluate("s=>chrome.storage.local.set({pp_settings_v1:s})", settings)
            inspect_icon()
            panel.locator("#visionDialog").wait_for()
            click("#visionSkip")
            done()
            panel.evaluate("s=>chrome.storage.local.set({pp_settings_v1:s})", stored)
            inspect_icon()
            done()
            assert not panel.locator("#visionDialog").is_visible() and len(vision)==4
            print("External changes to preview and automatic mode applied without reopening OK")

            settings["visionAssist"] = False
            panel.evaluate("s=>chrome.storage.local.set({pp_settings_v1:s})", settings)
            panel.reload()
            page.bring_to_front()
            panel.wait_for_timeout(500)
            enqueue(tool("read_page", {}))
            enqueue(tool("inspect_control", {"element_id": "e2", "visual": True}))
            send("Disabled")
            done()
            assert not panel.locator("#visionDialog").is_visible()
            assert not errors and len(vision) == 4 and not queue
            print("Disabled mode OK")
        except Exception:
            print("Fixture errors", errors, "Requests", len(main), len(vision))
            print(panel.locator("body").inner_text()[-700:])
            raise
        finally:
            ctx.close()


if __name__ == "__main__":
    run()
