import unittest
from unittest.mock import Mock
from pagepilot_browsergym.chart_read import ordered_peak, visual_answer


class ChartTest(unittest.TestCase):
    def test_unique_notice(self):
        page = Mock()
        page.inner_text.return_value = "Account Notice\nReference code: A-21"
        self.assertEqual(visual_answer("Notice reference code?",page),"A-21")
        page.inner_text.return_value += "\nReference code: B-22"
        self.assertIsNone(visual_answer("Notice reference code?",page))

    def test_equal_height(self):
        from PIL import Image, ImageDraw
        img = Image.new("RGB",(120,80),"white")
        d = ImageDraw.Draw(img)
        d.rectangle((10,15,45,60), fill="orange")
        d.rectangle((65,15,100,60), fill="orange")
        goal = "Bar chart: Lime and Gold. Which is lowest?"
        self.assertIsNone(ordered_peak(goal,img))
        d.rectangle((65,5,100,60),fill="orange")
        self.assertEqual(ordered_peak(goal,img),"Lime")
        self.assertIsNone(ordered_peak(goal.replace("and Gold",", Gold, Apple"),img))
