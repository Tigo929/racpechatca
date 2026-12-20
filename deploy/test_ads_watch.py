"""python -m unittest deploy/test_ads_watch.py (или из папки deploy)."""
import unittest
from datetime import datetime, timedelta

import ads_watch as w

PHOTO, CANVAS, SHIRT = w.GOODS


def at(day, hour, minute=0):
    return datetime(2026, 12, day, hour, minute, tzinfo=w.MSK)


def camps(**over):
    base = {c: {'state': 'ON', 'paid': True, 'limit': 12200.0, 'spent': 100.0} for c in w.GOODS}
    for c, v in over.items():
        base[c[1:]].update(v)
    return base


def seen(**grew):
    return {'seen': {c: {'day': '2026-12-19', 'shows': 10, 'grew': grew['c' + c].isoformat()} for c in w.GOODS}}


def all_seen(t):
    return seen(**{'c' + c: t for c in w.GOODS})


class AdsWatch(unittest.TestCase):
    def test_day_hours_skip_night(self):
        self.assertAlmostEqual(w.day_hours(at(19, 22), at(20, 10)), 2)
        self.assertAlmostEqual(w.day_hours(at(19, 14), at(19, 17, 30)), 3.5)
        self.assertEqual(w.day_hours(at(20, 1), at(20, 8)), 0)

    def test_all_silent_three_hours_alerts_with_money(self):
        text, alert = w.decide(all_seen(at(19, 14, 21)), camps(), -10012.4, at(19, 17, 30))
        self.assertIn('не работает', text)
        self.assertIn('19.12 в 14:21', text)
        self.assertIn('−10 012 ₽', text)
        self.assertEqual(alert['ids'], list(w.GOODS))

    def test_short_silence_is_normal(self):
        self.assertEqual(w.decide(all_seen(at(19, 14, 21)), camps(), -1, at(19, 17)), (None, None))

    def test_one_campaign_waits_longer(self):
        s = seen(**{'c' + PHOTO: at(19, 11), 'c' + CANVAS: at(19, 15), 'c' + SHIRT: at(19, 15)})
        self.assertIsNone(w.decide(s, camps(), 500, at(19, 16))[0])
        text, _ = w.decide(s, camps(), 500, at(19, 17, 5))
        self.assertIn('Не показывается реклама: фото', text)

    def test_weekly_budget_reason(self):
        s = all_seen(at(19, 10))
        text, _ = w.decide(s, camps(**{'c' + PHOTO: {'spent': 12000.0}}), 5000, at(19, 14))
        self.assertIn('Кончился бюджет на неделю: фото', text)

    def test_suspended_campaign_alerts_at_once(self):
        text, _ = w.decide(all_seen(at(19, 14)), camps(**{'c' + SHIRT: {'state': 'SUSPENDED'}}), 5000, at(19, 14, 5))
        self.assertIn('Кампании выключены: футболки', text)

    def test_night_is_silent_and_keeps_alert(self):
        told = {'ids': list(w.GOODS), 'at': at(19, 18).isoformat()}
        s = {**all_seen(at(19, 14)), 'alert': told}
        self.assertEqual(w.decide(s, camps(), -1, at(20, 2)), (None, told))

    def test_no_repeat_until_a_day_then_again(self):
        s = {**all_seen(at(19, 10)), 'alert': {'ids': list(w.GOODS), 'at': at(19, 14).isoformat()}}
        self.assertIsNone(w.decide(s, camps(), -1, at(19, 20))[0])
        self.assertIsNotNone(w.decide(s, camps(), -1, at(20, 14, 1))[0])

    def test_recovery_is_told_once(self):
        s = {**all_seen(at(20, 12)), 'alert': {'ids': list(w.GOODS), 'at': at(19, 18).isoformat()}}
        self.assertEqual(w.decide(s, camps(), 900, at(20, 12, 30)), ('✅ Реклама в Директе снова показывается.', None))

    def test_growth(self):
        s = {}
        w.remember_growth(s, {PHOTO: 5}, at(19, 12))
        w.remember_growth(s, {PHOTO: 5}, at(19, 13))
        self.assertEqual(s['seen'][PHOTO]['grew'], at(19, 12).isoformat())
        w.remember_growth(s, {PHOTO: 6}, at(19, 14))
        self.assertEqual(s['seen'][PHOTO]['grew'], at(19, 14).isoformat())
        w.remember_growth(s, {}, at(20, 9))  # новый день без показов — не рост
        self.assertEqual(s['seen'][PHOTO]['grew'], at(19, 14).isoformat())
        w.remember_growth(s, {PHOTO: 1}, at(20, 10))
        self.assertEqual(s['seen'][PHOTO]['grew'], at(20, 10).isoformat())


if __name__ == '__main__':
    unittest.main()
