#!/usr/bin/env python3
"""Сторож рекламы: Директ перестал показываться — владельцу сообщение в личку.

19.12.2026 все три кампании разом замолчали в предновогодний пик, и узнали об
этом через сутки. Статус при этом был «Активна», поэтому одному статусу верить
нельзя: смотрим, растёт ли число показов.

Запуск: таймер ads-watch.timer, каждые 30 минут. Только чтение Директа; в CRM и
в базу не ходит, поэтому не зависит от backend и не тратит память сервера.

    python3 ads_watch.py            проверить и написать, если есть о чём
    python3 ads_watch.py --dry-run  показать, что написал бы; состояние не менять
    python3 ads_watch.py --hello    проверочное сообщение владельцу
"""
import csv
import html
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ENV_FILE = Path(os.environ.get('ADS_WATCH_ENV', '/opt/raspechatka/.env'))
STATE_FILE = Path(os.environ.get('ADS_WATCH_STATE', '/var/lib/ads-watch/state.json'))
LOGIN = 'gulyan-tigran'
# Новая кампания — дописать и сюда, и в YANDEX_DIRECT_ANALYTICS_CAMPAIGNS.
GOODS = {'713923503': 'фото', '716836369': 'холсты', '716836378': 'футболки'}

MSK = timezone(timedelta(hours=3))
# Ночью показов мало и писать не о чем: тишину считаем только по этим часам.
DAY_FROM, DAY_TO = 9, 23
QUIET_ALL = 3  # часов без единого показа у всех кампаний сразу
QUIET_ONE = 6  # у одной: редкий спрос легко даёт пару пустых часов
REPEAT = 24  # часов до повторного напоминания, если так и не починилось
BLIND = 6  # часов подряд не удаётся проверить — об этом тоже надо знать
VAT = 1.22


# ---------- решение: чистые функции, их проверяет test_ads_watch.py ----------

def day_hours(start, end):
    """Сколько дневных часов (9–23 МСК) прошло между двумя моментами."""
    total, day = 0.0, start.astimezone(MSK).replace(hour=0, minute=0, second=0, microsecond=0)
    while day < end:
        a, b = max(start, day + timedelta(hours=DAY_FROM)), min(end, day + timedelta(hours=DAY_TO))
        total += max(0.0, (b - a).total_seconds())
        day += timedelta(days=1)
    return total / 3600


def remember_growth(state, shows, now):
    """Когда у кампании в последний раз прибавились показы за сегодня."""
    today = now.astimezone(MSK).date().isoformat()
    seen = state.setdefault('seen', {})
    for cid in GOODS:
        n, old = shows.get(cid, 0), seen.get(cid)
        grew = n > 0 and (old is None or old['day'] != today or n > old['shows'])
        last = now.isoformat() if grew or old is None else old['grew']
        seen[cid] = {'day': today, 'shows': n, 'grew': last}


def stopped(state, campaigns, now):
    """Кампании, которые не показываются."""
    off = [c for c in GOODS if campaigns.get(c, {}).get('state') != 'ON' or not campaigns[c].get('paid')]
    quiet = {c: day_hours(datetime.fromisoformat(state['seen'][c]['grew']), now) for c in GOODS}
    if all(c in off or quiet[c] >= QUIET_ALL for c in GOODS):
        return list(GOODS)
    return [c for c in GOODS if c in off or quiet[c] >= QUIET_ONE]


def reason(ids, campaigns, balance):
    """Самая вероятная причина — словами, без выдумок, если её не видно."""
    off = [GOODS[c] for c in ids if campaigns.get(c, {}).get('state') != 'ON']
    if off:
        return f'Кампании выключены: {", ".join(off)}.'
    if balance is not None and (balance <= 0 or any(not campaigns[c]['paid'] for c in ids)):
        return f'Похоже, кончились деньги: на счёте {rub(balance)}. Пополните счёт Директа.'
    spent = [GOODS[c] for c in ids if campaigns[c]['limit'] and campaigns[c]['spent'] >= 0.95 * campaigns[c]['limit']]
    if spent:
        return f'Кончился бюджет на неделю: {", ".join(spent)}. В понедельник показы вернутся сами.'
    money = '' if balance is None else f' На счёте {rub(balance)}.'
    return f'Причину по данным Директа не видно.{money} Напишите Claude, он разберётся.'


def rub(x):
    return f'{x:,.0f} ₽'.replace(',', ' ').replace('-', '−')


def decide(state, campaigns, balance, now):
    """Текст для владельца или None. Запоминает, о чём уже написали."""
    ids, told = stopped(state, campaigns, now), state.get('alert')
    if not DAY_FROM <= now.astimezone(MSK).hour < DAY_TO:
        return None, told
    if not ids:
        if not told:
            return None, None
        return '✅ Реклама в Директе снова показывается.', None
    due = not told or set(ids) - set(told['ids']) or now - datetime.fromisoformat(told['at']) >= timedelta(hours=REPEAT)
    if not due:
        return None, told
    names = ', '.join(GOODS[c] for c in ids)
    head = '⚠️ Реклама в Директе не работает' if len(ids) == len(GOODS) else f'⚠️ Не показывается реклама: {names}'
    last = max(datetime.fromisoformat(state['seen'][c]['grew']) for c in ids).astimezone(MSK)
    text = f'{head}\nПоследние показы: {last:%d.%m в %H:%M}.\n{reason(ids, campaigns, balance)}'
    return text, {'ids': ids, 'at': now.isoformat()}


# ---------- Директ и Telegram ----------

def read_env(path):
    env = {}
    for line in path.read_text(encoding='utf-8').splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip().strip('"\'')
    return env


def post(url, body, headers, opener=urllib.request.urlopen):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={
        'Content-Type': 'application/json; charset=utf-8', **headers})
    with opener(req, timeout=60) as r:
        return r.status, r.read().decode()


def fetch(env, now):
    token = env['YANDEX_DIRECT_REPORTS_TOKEN']
    auth = {'Authorization': f'Bearer {token}', 'Client-Login': LOGIN, 'Accept-Language': 'ru'}
    api = 'https://api.direct.yandex.com/json/v501/'
    _, raw = post(api + 'campaigns', {'method': 'get', 'params': {
        'SelectionCriteria': {'Ids': [int(c) for c in GOODS]}, 'FieldNames': ['Id', 'State', 'StatusPayment'],
        'UnifiedCampaignFieldNames': ['BiddingStrategy']}}, auth)
    got = json.loads(raw)
    if 'result' not in got:
        raise RuntimeError(f"Директ: {got.get('error', {}).get('error_string', 'нет ответа')}")
    campaigns = {}
    for c in got['result'].get('Campaigns', []):
        search = (c.get('UnifiedCampaign') or {}).get('BiddingStrategy', {}).get('Search', {})
        limit = next((v['WeeklySpendLimit'] for v in search.values() if isinstance(v, dict) and v.get('WeeklySpendLimit')), 0)
        campaigns[str(c['Id'])] = {'state': c['State'], 'paid': c['StatusPayment'] == 'ALLOWED',
                                   'limit': limit / 1e6 * VAT, 'spent': 0.0}

    today = now.astimezone(MSK).date()
    monday = today - timedelta(days=today.weekday())
    report = {'params': {
        'SelectionCriteria': {'DateFrom': monday.isoformat(), 'DateTo': today.isoformat()},
        'FieldNames': ['Date', 'CampaignId', 'Impressions', 'Cost'], 'ReportName': f'ads-watch {now.timestamp():.0f}',
        'ReportType': 'CUSTOM_REPORT', 'DateRangeType': 'CUSTOM_DATE', 'Format': 'TSV', 'IncludeVAT': 'YES'}}
    for _ in range(12):
        status, tsv = post(api + 'reports', report, {**auth, 'processingMode': 'auto', 'returnMoneyInMicros': 'false',
                                                     'skipReportHeader': 'true', 'skipReportSummary': 'true'})
        if status == 200:
            break
        time.sleep(10)
    else:
        raise RuntimeError('Директ: отчёт не готов')
    shows = {}
    for row in csv.DictReader(io.StringIO(tsv), delimiter='\t'):
        cid = row['CampaignId']
        if cid in campaigns:
            campaigns[cid]['spent'] += float(row['Cost'])
            if row['Date'] == today.isoformat():
                shows[cid] = shows.get(cid, 0) + int(row['Impressions'])

    balance = None  # деньги нужны только для подсказки: не ответили — обойдёмся
    try:
        _, raw = post('https://api.direct.yandex.ru/live/v4/json/', {
            'method': 'AccountManagement', 'token': token, 'locale': 'ru',
            'param': {'Action': 'Get', 'SelectionCriteria': {'Logins': [LOGIN]}}}, {})
        balance = float(json.loads(raw)['data']['Accounts'][0]['Amount'])
    except Exception:
        print('баланс получить не удалось', file=sys.stderr)
    return campaigns, shows, balance


def tell(env, text):
    """В личку владельцу. С сервера Telegram доступен только через прокси."""
    proxy = env.get('TELEGRAM_PROXY_URL')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({'https': proxy} if proxy else {}))
    try:
        post(f"https://api.telegram.org/bot{env['TELEGRAM_BOT_TOKEN']}/sendMessage",
             {'chat_id': env['TELEGRAM_OWNER_CHAT_ID'], 'text': html.escape(text, quote=False), 'parse_mode': 'HTML'},
             {}, opener.open)
        return True
    except Exception as e:  # текст ошибки может содержать адрес с токеном — пишем только вид
        print(f'Telegram не принял сообщение: {type(e).__name__} {getattr(e, "code", "")}', file=sys.stderr)
        return False


def main():
    env, now, dry = read_env(ENV_FILE), datetime.now(MSK), '--dry-run' in sys.argv
    if '--hello' in sys.argv:
        sys.exit(0 if tell(env, '👋 Слежу за рекламой в Директе. Если показы остановятся, напишу сюда.') else 1)
    state = json.loads(STATE_FILE.read_text(encoding='utf-8')) if STATE_FILE.exists() else {}
    try:
        campaigns, shows, balance = fetch(env, now)
    except Exception as e:
        print(f'проверка не удалась: {type(e).__name__}: {e}', file=sys.stderr)
        state.setdefault('blindFrom', now.isoformat())
        long_ago = day_hours(datetime.fromisoformat(state['blindFrom']), now) >= BLIND
        if long_ago and not state.get('blindTold') and not dry:
            state['blindTold'] = tell(env, '⚠️ Не могу проверить рекламу: Директ не отвечает больше 6 часов. Напишите Claude.')
    else:
        state.pop('blindFrom', None)
        state.pop('blindTold', None)
        remember_growth(state, shows, now)
        text, alert = decide(state, campaigns, balance, now)
        print(json.dumps({'показы сегодня': {GOODS[c]: shows.get(c, 0) for c in GOODS}, 'баланс': balance,
                          'последний рост': {GOODS[c]: state['seen'][c]['grew'][:16] for c in GOODS}, 'сообщение': text},
                         ensure_ascii=False))
        # Не дошло — не запоминаем: следующая проверка попробует снова.
        if not dry and (text is None or tell(env, text)):
            state['alert'] = alert
    if not dry:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = STATE_FILE.with_suffix('.tmp')
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding='utf-8')
        tmp.replace(STATE_FILE)


if __name__ == '__main__':
    main()
