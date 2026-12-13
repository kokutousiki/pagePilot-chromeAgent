import unittest

from history_probes import AFTER, BEFORE, DATE, TARGET, evaluate
from pagepilot_browsergym.gitlab_read import count_day


class HistoryTests(unittest.TestCase):
    def test_known_windows(self):
        for case in evaluate():
            with self.subTest(case=case["case"]):
                self.assertEqual(case["observed"], case["expected"])

    def test_ambiguous_year_and_date(self):
        for date in ([4, 12], [2, 31, 2024]):
            self.assertIsNone(count_day(BEFORE + AFTER, date, ["Ari"]))

    def test_no_result_is_not_automatically_zero(self):
        for text in ("", AFTER, BEFORE, BEFORE + "Load more\n" + AFTER, BEFORE + BEFORE + AFTER):
            self.assertIsNone(count_day(text, DATE, ["Ari"]))

    def test_repeated_years(self):
        self.assertIsNone(count_day(TARGET + TARGET.replace("2024", "2023"), [4, 12], ["Ari"]))

    def test_aliases_require_shared_visible_profile(self):
        from pagepilot_browsergym.gitlab_read import linked_names
        text = "Ari Chen authored today\nA Chen authored today\n"
        names = ["Ari Chen"]
        links = [["Ari Chen", "/ari"], ["A Chen", "/ari"]]
        self.assertEqual(linked_names(names, text, links), names + ["A Chen"])
        for other in (None, "/another"):
            self.assertEqual(linked_names(names, text, [links[0], ["A Chen", other]]), names)
        self.assertEqual(linked_names(names, text + "A Chen authored today\n", links), names)
        self.assertEqual(linked_names(names, text, links + [["A Chen", "/other"]]), names)
        self.assertEqual(linked_names(["Ari"], text, links), ["Ari"])
