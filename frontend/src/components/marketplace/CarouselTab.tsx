import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  ChevronDown, ChevronUp, Play, RefreshCw, Settings2,
} from 'lucide-react';
import {
  ozonCarouselApi,
  type CarouselItemKind,
  type CarouselPlan,
  type CarouselSettings,
} from '../../api/ozonCarousel';
import { getErrorMessage } from '../../utils/get-error-message';

/**
 * «Карусель» цен Ozon. Одна группа моделей стоит в эластичном бустинге,
 * остальные отдыхают на высокой цене, чтобы Ozon снова считал скидку от неё.
 * Группы меняются, когда текущая подешевела, а другая отдохнула.
 *
 * Экран — советник: план собирается сам каждое утро, а в кабинет Ozon
 * уходит только по кнопке «Применить».
 */

const rub = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `${n.toLocaleString('ru-RU')} ₽`;

const KIND_LABEL: Record<CarouselItemKind, string> = {
  PRICE_RULES: 'Цена и минимальная цена',
  EXIT: 'Снять с бустинга',
  UPDATE: 'Сменить цену в бустинге',
  ENTER: 'Поставить в бустинг',
  PROMO: 'В акцию Ozon',
};

const KIND_STYLE: Record<CarouselItemKind, string> = {
  PRICE_RULES: 'bg-gray-100 text-gray-700',
  EXIT: 'bg-sky-50 text-sky-700',
  UPDATE: 'bg-amber-50 text-amber-700',
  ENTER: 'bg-emerald-50 text-emerald-700',
  PROMO: 'bg-violet-50 text-violet-700',
};

const STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'ждёт применения',
  APPLYING: 'применяется',
  APPLIED: 'применён',
  PARTIAL: 'применён частично',
  FAILED: 'не применился',
  SUPERSEDED: 'заменён',
};

const KINDS: CarouselItemKind[] = ['PRICE_RULES', 'EXIT', 'UPDATE', 'ENTER', 'PROMO'];
const PAGE = 100;

export function CarouselTab({ accountId }: { accountId: string }) {
  const qc = useQueryClient();
  const key = ['ozon-carousel', accountId];
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () => ozonCarouselApi.overview(accountId),
  });

  const build = useMutation({
    mutationFn: () => ozonCarouselApi.buildPlan(accountId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      toast.success('План пересчитан по свежим порогам Ozon');
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Не удалось собрать план')),
  });

  const apply = useMutation({
    mutationFn: (planId: string) => ozonCarouselApi.apply(accountId, planId),
    onSuccess: (plan) => {
      qc.invalidateQueries({ queryKey: key });
      if (plan.status === 'APPLIED') toast.success('План отправлен в Ozon');
      else toast.error(`План ${STATUS_LABEL[plan.status] ?? plan.status} — см. итог ниже`);
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Не удалось применить план')),
  });

  if (isLoading) return <p className="text-sm text-gray-500">Загрузка…</p>;
  if (error || !data) {
    return (
      <p className="text-sm text-red-600">
        {getErrorMessage(error, 'Не удалось загрузить карусель')}
      </p>
    );
  }

  const { settings, plan, history } = data;
  const onApply = () => {
    if (!plan) return;
    const c = plan.summary.counts;
    const text = [
      `Отправить план на ${plan.day} в кабинет Ozon?`,
      '',
      c.PRICE_RULES ? `• цена и минимальная цена: ${c.PRICE_RULES}` : '',
      c.EXIT ? `• снять с бустинга: ${c.EXIT}` : '',
      c.UPDATE ? `• сменить цену в бустинге: ${c.UPDATE}` : '',
      c.ENTER ? `• поставить в бустинг: ${c.ENTER}` : '',
      c.PROMO ? `• в акции Ozon: ${c.PROMO}` : '',
    ].filter(Boolean).join('\n');
    if (window.confirm(text)) apply.mutate(plan.id);
  };

  return (
    <div className="space-y-4">
      <Header
        settings={settings}
        plan={plan}
        building={build.isPending}
        applying={apply.isPending}
        onBuild={() => build.mutate()}
        onApply={onApply}
      />
      {plan ? (
        <>
          <Groups plan={plan} />
          {plan.result && <ApplyResult plan={plan} />}
          <Items plan={plan} />
        </>
      ) : (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center">
          <h3 className="text-sm font-semibold text-gray-900">Плана ещё нет</h3>
          <p className="mt-1 text-xs text-gray-500">
            Он соберётся сам после 07:00 по Москве. Или нажмите «Пересчитать план» —
            в кабинете Ozon при этом ничего не меняется.
          </p>
        </div>
      )}
      <SettingsPanel accountId={accountId} settings={settings} />
      {history.length > 1 && <History history={history} />}
    </div>
  );
}

function Header({ settings, plan, building, applying, onBuild, onApply }: {
  settings: CarouselSettings;
  plan: CarouselPlan | null;
  building: boolean;
  applying: boolean;
  onBuild: () => void;
  onApply: () => void;
}) {
  const s = plan?.summary;
  const canApply = plan?.status === 'PROPOSED';
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">
            В акции — группа {plan?.activeGroup ?? settings.activeGroup}
            {plan && plan.activeGroup !== settings.activeGroup && (
              <span className="ml-2 text-xs font-normal text-amber-700">
                (сейчас группа {settings.activeGroup}, план меняет)
              </span>
            )}
          </h3>
          <p className="mt-0.5 text-xs text-gray-500">
            {settings.autoApply ? 'Автоприменение включено' : 'Советник: применяется только по кнопке'}
            {' · '}минимальная цена {rub(settings.floorPrice)}, вне акции {rub(settings.restPrice)}
            {settings.activeSince && (
              <> · группа в акции с {new Date(settings.activeSince).toLocaleDateString('ru-RU')}</>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onBuild}
            disabled={building || applying}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <RefreshCw size={14} className={building ? 'animate-spin' : ''} aria-hidden="true" />
            {building ? 'Считаю…' : 'Пересчитать план'}
          </button>
          <button
            type="button"
            onClick={onApply}
            disabled={!canApply || building || applying}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-40"
          >
            <Play size={14} aria-hidden="true" />
            {applying ? 'Отправляю…' : 'Применить'}
          </button>
        </div>
      </div>

      {plan && s && (
        <>
          <p className="text-sm text-gray-800">{s.groupReason}</p>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-md bg-gray-50 border border-gray-100 px-2 py-1 text-gray-600">
              План на {plan.day} · {STATUS_LABEL[plan.status] ?? plan.status}
            </span>
            {KINDS.filter((k) => s.counts[k]).map((k) => (
              <span key={k} className={`rounded-md px-2 py-1 ${KIND_STYLE[k]}`}>
                {KIND_LABEL[k]}: {s.counts[k]}
              </span>
            ))}
            {!KINDS.some((k) => s.counts[k]) && (
              <span className="rounded-md bg-emerald-50 px-2 py-1 text-emerald-700">
                Менять ничего не нужно
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500">
            {s.avgActionPrice !== null
              ? <>В бустинге после плана в среднем {rub(s.avgActionPrice)} → ~{rub(s.avgNet)} чистыми с продажи. </>
              : <>После плана в эластичном бустинге никого. </>}
            Цель — {rub(s.targetPrice)} и выше ({rub(settings.targetNet)} чистыми).
            {s.excluded > 0 && <> Кастом не трогаем: {s.excluded} товаров.</>}
          </p>
        </>
      )}
    </div>
  );
}

function Groups({ plan }: { plan: CarouselPlan }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-gray-500 bg-gray-50">
          <tr>
            <th className="px-4 py-2 text-left font-medium">Группа</th>
            <th className="px-3 py-2 text-right font-medium">Моделей</th>
            <th className="px-3 py-2 text-right font-medium">Товаров</th>
            <th className="px-3 py-2 text-right font-medium" title="Ozon даёт бустинг не ниже минимальной цены">
              Проходят в бустинг
            </th>
            <th className="px-3 py-2 text-right font-medium">Медиана цены</th>
            <th className="px-3 py-2 text-right font-medium">Сейчас в бустинге</th>
            <th className="px-4 py-2 text-right font-medium">Заказов за 30 дн.</th>
          </tr>
        </thead>
        <tbody>
          {plan.summary.groups.map((g) => (
            <tr
              key={g.groupNo}
              className={`border-t border-gray-100 ${g.groupNo === plan.activeGroup ? 'bg-amber-50/60' : ''}`}
            >
              <td className="px-4 py-2 font-medium text-gray-900">
                {g.groupNo}
                {g.groupNo === plan.activeGroup && (
                  <span className="ml-2 text-xs font-normal text-amber-700">в акции</span>
                )}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{g.models}</td>
              <td className="px-3 py-2 text-right tabular-nums">{g.skus}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {g.eligible} <span className="text-gray-400">({Math.round(g.eligibleShare * 100)}%)</span>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{rub(g.medianPrice)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{g.inAction}</td>
              <td className="px-4 py-2 text-right tabular-nums">{g.orders30d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ApplyResult({ plan }: { plan: CarouselPlan }) {
  const r = plan.result!;
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
      <h3 className="text-sm font-semibold text-gray-900">
        Итог применения{plan.appliedAt && <> · {new Date(plan.appliedAt).toLocaleString('ru-RU')}</>}
      </h3>
      <p className="text-sm text-gray-700">
        Принято Ozon: {r.accepted}. Отклонено: {r.rejected.length}.
      </p>
      {r.errors.map((e, i) => (
        <p key={i} className="text-xs text-red-600">{e}</p>
      ))}
      {r.rejected.length > 0 && (
        <ul className="text-xs text-gray-600 space-y-0.5 max-h-48 overflow-y-auto">
          {r.rejected.map((x, i) => (
            <li key={i}>
              <span className="font-mono">{x.offerId}</span> — {KIND_LABEL[x.kind as CarouselItemKind] ?? x.kind}: {x.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Items({ plan }: { plan: CarouselPlan }) {
  const present = KINDS.filter((k) => plan.summary.counts[k]);
  const [kind, setKind] = useState<CarouselItemKind | 'ALL'>('ALL');
  const [limit, setLimit] = useState(PAGE);
  const rows = useMemo(
    () => plan.items.filter((i) => kind === 'ALL' || i.kind === kind),
    [plan.items, kind],
  );
  if (!plan.items.length) return null;

  return (
    <div className="bg-white rounded-2xl border border-gray-200">
      <div className="flex flex-wrap gap-1.5 px-4 pt-3 pb-2 border-b border-gray-100">
        {(['ALL', ...present] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => { setKind(k); setLimit(PAGE); }}
            className={`rounded-md px-2.5 py-1 text-xs ${
              kind === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-50'
            }`}
          >
            {k === 'ALL' ? `Все (${plan.items.length})` : `${KIND_LABEL[k]} (${plan.summary.counts[k]})`}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-gray-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Действие</th>
              <th className="px-3 py-2 text-left font-medium">Артикул</th>
              <th className="px-3 py-2 text-right font-medium">Гр.</th>
              <th className="px-3 py-2 text-right font-medium">Цена</th>
              <th className="px-3 py-2 text-right font-medium">Бустинг</th>
              <th className="px-3 py-2 text-right font-medium">Чистыми</th>
              <th className="px-4 py-2 text-left font-medium">Почему</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((i, n) => (
              <tr key={`${i.kind}-${i.productId}-${i.actionId}-${n}`} className="border-t border-gray-100 align-top">
                <td className="px-4 py-2">
                  <span className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs ${KIND_STYLE[i.kind]}`}>
                    {i.kind === 'PROMO' && i.actionTitle ? i.actionTitle : KIND_LABEL[i.kind]}
                  </span>
                </td>
                <td className="px-3 py-2 font-mono text-xs text-gray-700">{i.offerId}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.groupNo}</td>
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  {rub(i.price)}
                  {i.kind === 'PRICE_RULES' && i.minPrice !== null && (
                    <span className="block text-[11px] text-gray-400">мин. {rub(i.minPrice)}</span>
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {i.boost ? `${i.boost}%` : '—'}
                </td>
                <td className={`px-3 py-2 text-right tabular-nums ${i.net !== null && i.net < 200 ? 'text-red-600' : ''}`}>
                  {rub(i.net)}
                </td>
                <td className="px-4 py-2 text-xs text-gray-600">{i.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE * 5)}
          className="w-full border-t border-gray-100 py-2.5 text-xs text-gray-600 hover:bg-gray-50"
        >
          Показать ещё ({rows.length - limit})
        </button>
      )}
    </div>
  );
}

const field =
  'w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500';

function SettingsPanel({ accountId, settings }: { accountId: string; settings: CarouselSettings }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Partial<CarouselSettings>>({});
  const v = { ...settings, ...draft };
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => ozonCarouselApi.updateSettings(accountId, draft),
    onSuccess: () => {
      setDraft({});
      qc.invalidateQueries({ queryKey: ['ozon-carousel', accountId] });
      toast.success('Правила сохранены. Пересчитайте план, чтобы они вступили в силу');
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Не удалось сохранить')),
  });
  const set = <K extends keyof CarouselSettings>(k: K, val: CarouselSettings[K]) =>
    setDraft((d) => ({ ...d, [k]: val }));
  const num = (k: keyof CarouselSettings, label: string, hint?: string) => (
    <label className="block">
      <span className="text-xs font-medium text-gray-600">{label}</span>
      <input
        type="number"
        step="any"
        className={`mt-1 ${field}`}
        value={v[k] as number}
        onChange={(e) => set(k, Number(e.target.value) as never)}
      />
      {hint && <span className="mt-0.5 block text-[11px] text-gray-400">{hint}</span>}
    </label>
  );
  const netAtFloor = Math.round(v.floorPrice * (1 - v.variablePercent / 100) - v.fixedCost);

  return (
    <div className="bg-white rounded-2xl border border-gray-200">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-5 py-3.5 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          <Settings2 size={15} className="text-amber-500" aria-hidden="true" />
          Правила карусели
        </span>
        {open
          ? <ChevronUp size={16} className="text-gray-400" aria-hidden="true" />
          : <ChevronDown size={16} className="text-gray-400" aria-hidden="true" />}
      </button>
      {open && (
        <div className="px-5 pb-5 space-y-4 border-t border-gray-100 pt-4">
          <div className="grid gap-3 sm:grid-cols-4">
            {num('floorPrice', 'Минимальная цена, ₽', `ниже — ни в одну акцию; при ней ~${netAtFloor} ₽ чистыми`)}
            {num('restPrice', 'Цена вне акции, ₽', 'по ней группы отдыхают')}
            {num('targetNet', 'Хотим чистыми, ₽', 'ниже — группа уступает очередь')}
            {num('minEntryBoost', 'Бустинг не меньше, %', 'иначе входить в акцию незачем')}
            {num('variablePercent', 'Комиссия, эквайринг, возвраты, налог, %')}
            {num('fixedCost', 'Логистика, себестоимость, прочее, ₽', 'на одну продажу')}
            {num('groupCount', 'Групп', 'смена числа групп раскладывает модели заново')}
            <label className="block">
              <span className="text-xs font-medium text-gray-600">Группа в акции</span>
              <select
                className={`mt-1 ${field}`}
                value={v.activeGroup}
                onChange={(e) => set('activeGroup', Number(e.target.value))}
              >
                {Array.from({ length: v.groupCount }, (_, i) => i + 1).map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-gray-600">Не трогать артикулы, начинающиеся с</span>
            <input
              className={`mt-1 ${field}`}
              value={v.excludedPrefixes}
              onChange={(e) => set('excludedPrefixes', e.target.value)}
            />
            <span className="mt-0.5 block text-[11px] text-gray-400">через запятую — кастом и товары, ценой которых управляете сами</span>
          </label>
          <div className="flex flex-wrap gap-5 text-sm text-gray-700">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={v.enabled} onChange={(e) => set('enabled', e.target.checked)} />
              Собирать план каждое утро
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={v.autoApply} onChange={(e) => set('autoApply', e.target.checked)} />
              Применять без кнопки
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={!Object.keys(draft).length || save.isPending}
              onClick={() => save.mutate()}
              className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-40"
            >
              {save.isPending ? 'Сохраняю…' : 'Сохранить'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function History({ history }: { history: { day: string; status: string; activeGroup: number }[] }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5">
      <h3 className="text-sm font-semibold text-gray-900 mb-2">Последние планы</h3>
      <div className="flex flex-wrap gap-1.5 text-xs">
        {history.map((h, i) => (
          <span key={i} className="rounded-md bg-gray-50 border border-gray-100 px-2 py-1 text-gray-600">
            {h.day.slice(5).split('-').reverse().join('.')} · гр. {h.activeGroup} · {STATUS_LABEL[h.status] ?? h.status}
          </span>
        ))}
      </div>
    </div>
  );
}
