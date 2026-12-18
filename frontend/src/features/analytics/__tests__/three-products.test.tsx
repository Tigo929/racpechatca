import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThreeProductsTab } from '../three-products-sections';
import { changePercent, hasFreeClicks, niceMax, resultVerdict } from '../three-products-view';
import type { ProductRow, ProductTotals, ThreeProducts } from '../../../types/three-products';

const totals = (p: Partial<ProductTotals>): ProductTotals => ({
  spend: 0,
  clicks: 0,
  costPerClick: null,
  leads: 0,
  deletedLeads: 0,
  costPerLead: null,
  paidOrders: 0,
  waitingOrders: 0,
  profitPaid: 0,
  profitWaiting: 0,
  resultNow: 0,
  resultIfAllPaid: 0,
  withoutCogs: 0,
  ...p,
});
const pace = (clicksPerDay: number, leads: number) => ({ clicksPerDay, leadsPerDay: 1, spendPerDay: 500, costPerClick: 40, leads });
const row = (key: ProductRow['key'], t: Partial<ProductTotals>, clicks: number[]): ProductRow => ({
  key,
  totals: totals(t),
  days: clicks.map((c, i) => ({ date: `2026-12-${16 + i}`, clicks: c, leads: i, spend: c * 40 })),
  before: pace(10, 5),
  after: pace(15, 2),
});

const data: ThreeProducts = {
  period: { from: '2026-12-16', to: '2026-12-18' },
  today: '2026-12-18',
  compare: {
    changeDate: '2026-12-17',
    before: { from: '2026-12-10', to: '2026-12-16' },
    after: { from: '2026-12-18', to: '2026-12-18' },
    afterIsToday: true,
    changeName: 'Футболки в 17 регионах',
  },
  spendLastDate: '2026-12-18',
  metrikaSyncedAt: '2026-12-18T15:03:00.000Z',
  totals: totals({ spend: 3000, leads: 9, resultNow: -500, resultIfAllPaid: 1200 }),
  products: [
    row('PHOTO', { spend: 1000, leads: 5, resultNow: 800, resultIfAllPaid: 1500, deletedLeads: 2 }, [23, 36, 19]),
    row('CANVAS', { spend: 1000, leads: 3, resultNow: -900, resultIfAllPaid: -200 }, [11, 11, 10]),
    row('TSHIRT', { spend: 1000, leads: 1, resultNow: -400, resultIfAllPaid: 100 }, [10, 23, 20]),
  ],
};

describe('три товара: мелкая математика', () => {
  it('верх шкалы круглый и не ниже максимума', () => {
    expect([0, 1, 5, 9, 36, 41, 2416].map(niceMax)).toEqual([2, 2, 6, 10, 40, 50, 3000]);
  });

  it('вывод по деньгам различает «окупается», «окупится» и «в минусе»', () => {
    expect(data.products.map((p) => resultVerdict(p.totals).tone)).toEqual(['green', 'red', 'amber']);
    expect(resultVerdict(totals({})).text).toBe('рекламы не было');
    expect(resultVerdict(totals({ spend: 900, resultNow: -900, resultIfAllPaid: -900 })).tone).toBe('red');
  });

  it('процент не выдумывается, когда сравнивать не с чем', () => {
    expect(changePercent(10, 15)).toBe(50);
    expect(changePercent(0, 15)).toBeNull();
    expect(changePercent(10, null)).toBeNull();
  });
});

describe('ThreeProductsTab', () => {
  it('показывает три товара, удалённые заявки и честные предупреждения', () => {
    render(<ThreeProductsTab data={data} onSinceChange={() => {}} />);
    const photo = screen.getByRole('region', { name: 'Фотографии' });
    expect(within(photo).getByText('окупается')).toBeTruthy();
    expect(within(photo).getByText(/Удалённых из CRM заявок с рекламы: 2/)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Холсты' })).getByText('в минусе')).toBeTruthy();
    expect(screen.getByText(/Полного дня после изменения ещё нет/)).toBeTruthy();
    expect(screen.getByText(/разница может быть случайной/)).toBeTruthy();
    expect(screen.getByText(/Футболки в 17 регионах/)).toBeTruthy();
    expect(screen.getAllByTestId('change-line')).toHaveLength(3);
  });

  it('процент есть только против полных дней', () => {
    const { rerender } = render(<ThreeProductsTab data={data} onSinceChange={() => {}} />);
    expect(screen.queryByText('+50 %')).toBeNull();
    rerender(<ThreeProductsTab data={{ ...data, compare: { ...data.compare, afterIsToday: false } }} onSinceChange={() => {}} />);
    expect(screen.getAllByText('+50 %')).toHaveLength(3);
  });

  it('объясняет дни с переходами, но без расхода', () => {
    const photo = data.products[0];
    const lumpy = { ...data, products: [{ ...photo, days: photo.days.map((d, i) => (i === 0 ? { ...d, spend: 0 } : d)) }, ...data.products.slice(1)] };
    expect(hasFreeClicks(data.products, data.today)).toBe(false);
    render(<ThreeProductsTab data={lumpy} onSinceChange={() => {}} />);
    expect(screen.queryByText(/оплата за заявку/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Расход' }));
    expect(screen.getByText(/оплата за заявку/)).toBeTruthy();
  });

  it('переключает показатель и показывает день по стрелкам', () => {
    render(<ThreeProductsTab data={data} onSinceChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Заявки' }));
    const chart = screen.getByRole('group', { name: /Фотографии: заявки по дням, всего 3/ });
    fireEvent.focus(chart);
    expect(screen.getByRole('status').textContent).toContain('18 дек, день не закончился');
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(screen.getByRole('status').textContent).toContain('17 дек, день изменения');
    expect(screen.getByRole('status').textContent).toContain('36');
  });

  it('отдаёт наверх выбранный день и не принимает будущий', () => {
    const onSince = vi.fn();
    render(<ThreeProductsTab data={data} onSinceChange={onSince} />);
    const input = screen.getByLabelText('День изменения');
    fireEvent.change(input, { target: { value: '2026-12-25' } });
    expect(onSince).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '2026-12-04' } });
    expect(onSince).toHaveBeenCalledWith('2026-12-04');
  });
});
