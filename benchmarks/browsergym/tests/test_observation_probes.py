import unittest
from pathlib import Path
from observation_probes import evaluate
from pagepilot_browsergym.gitlab_read import AUTHOR_LINKS, linked_names


class ObservationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            raise unittest.SkipTest("Playwright optional")
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        if not Path(pw.chromium.executable_path).exists():
            raise unittest.SkipTest("Chromium optional")
        browser = pw.chromium.launch()
        cls.addClassCleanup(browser.close)
        cls.page = browser.new_page()

    def test_rendered_text_collision(self):
        for extra_rotation in (False, True):
            result = evaluate(self.page, extra_rotation)
            self.assertEqual(result["empirical_ceiling"], {"text": 4, "styles": 8})
            self.assertEqual(result["correct"]["reader"], 8)
            self.assertEqual(result["correct"]["unique_transform"], 2 if extra_rotation else 8)

    def test_profile_links(self):
        page = self.page
        page.route("https://git.test/**", lambda route: route.fulfill(
            content_type="text/html", body="""<main>
            <p><a class="commit-author-link" href="/ari">Ari Chen</a> authored yesterday</p>
            <p><a class="commit-author-link" href="/ari">Chen A.</a> authored yesterday</p>
            <p><a class="commit-author-link" href="https://other.test/ari">A.C.</a> authored yesterday</p>
            </main>"""))
        page.goto("https://git.test/group/project")
        links = page.evaluate(AUTHOR_LINKS)
        self.assertEqual(links[-1], ["A.C.", None])
        self.assertEqual(linked_names(["Ari Chen"], page.inner_text("body"), links),
                         ["Ari Chen", "Chen A."])
