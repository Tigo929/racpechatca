import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { useState } from 'react';
import { StatusStepper } from './StatusStepper';
import { OrderEditForm } from './OrderEditForm';
import type { OrderPhoto, UpdateOrderDto } from '../../types';

vi.mock('../../context/useAuth', () => ({ useAuth: () => ({ user: { role: 'ADMIN' } }) }));
vi.mock('../../api/partnerSettings', () => ({ partnerSettingsApi: { get: async () => ({ deliveryPriceYandexPvz: 300 }) } }));
vi.mock('../../api/canvasProduction', () => ({ canvasProductionApi: { pricing: async () => ({ delivery: { price: 800, cost: 700 } }) } }));
function wrap(child: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{child}</QueryClientProvider>);
}
it.each(['CANVAS', 'TSHIRT'] as const)('%s pickup has no shipment step and can close after readiness', (productCategory) => {
  wrap(<StatusStepper order={{ id: 'order', productCategory, deliveryMethod: 'PICKUP', status: 'READY' } as OrderPhoto} />);
  expect(screen.queryByRole('button', { name: 'Отгрузка создана' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Готов к выдаче' })).toHaveAttribute('aria-current', 'step');
  expect(screen.getByRole('button', { name: 'Оплачен' })).toBeEnabled();
});
it('photo pickup requires handover before financial closure', () => {
  wrap(<StatusStepper order={{ id: 'order', productCategory: 'PHOTO', deliveryMethod: 'PICKUP', status: 'READY', executorId: 'executor' } as OrderPhoto} />);
  expect(screen.getByRole('button', { name: 'Выдан клиенту' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Оплачен' })).toBeDisabled();
});
const steps = () => screen.getAllByRole('button').map((b) => b.textContent);
it('холст до двери проходит свой путь без отгрузки', () => {
  wrap(<StatusStepper order={{ id: 'order', productCategory: 'CANVAS', deliveryMethod: 'PRODUCTION_MSK', status: 'SENT' } as OrderPhoto} />);
  expect(steps()).toEqual(['Обратился', 'Новый', 'На согласовании', 'У подрядчика', 'Готов', 'Оплачен']);
  expect(screen.getByRole('button', { name: 'Оплачен' })).toBeEnabled();
});
it.each([
  ['LEAD', 'Обратился'], ['NEW', 'Новый'], ['APPROVAL_SENT', 'На согласовании'],
  ['IN_PROGRESS', 'У подрядчика'], ['SHIPMENT_CREATED', 'Готов'],
] as const)('холст в статусе %s стоит на этапе «%s»', (status, label) => {
  wrap(<StatusStepper order={{ id: 'order', productCategory: 'CANVAS', deliveryMethod: 'PRODUCTION_MSK', status } as OrderPhoto} />);
  expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-current', 'step');
});
it('холст с самовывозом — «Готов к выдаче», в пункт выдачи — с отгрузкой', () => {
  const { unmount } = wrap(<StatusStepper order={{ id: 'order', productCategory: 'CANVAS', deliveryMethod: 'PICKUP', status: 'NEW' } as OrderPhoto} />);
  expect(steps()).toEqual(['Обратился', 'Новый', 'На согласовании', 'У подрядчика', 'Готов к выдаче', 'Оплачен']);
  unmount();
  wrap(<StatusStepper order={{ id: 'order', productCategory: 'CANVAS', deliveryMethod: 'OZON_PVZ', status: 'NEW' } as OrderPhoto} />);
  expect(steps()).toEqual(['Обратился', 'Новый', 'На согласовании', 'У подрядчика', 'Готов', 'Отгрузка создана', 'Оплачен']);
});
it('предпечатную версию отправили — «На согласовании» ставится одним нажатием', () => {
  wrap(<StatusStepper order={{ id: 'order', productCategory: 'CANVAS', deliveryMethod: 'PRODUCTION_MSK', status: 'NEW' } as OrderPhoto} />);
  expect(screen.getByRole('button', { name: 'На согласовании' })).toBeEnabled();
});
it('editing a canvas preserves the production courier option and clears pickup charges', () => {
  function Form() {
    const [form, setForm] = useState<UpdateOrderDto>({ deliveryMethod: 'PRODUCTION_MSK', deliveryCost: 800, communicationPlatform: 'TELEGRAM' });
    return <OrderEditForm form={form} onChange={setForm} onSave={() => {}} onCancel={() => {}} isPending={false} productCategory="CANVAS" orderTotal={1800} />;
  }
  wrap(<Form />);
  // по названию, а не по порядку: в форме появляются новые поля (этап 17)
  const delivery = screen.getByRole('combobox', { name: 'Способ доставки' });
  expect(delivery).toHaveValue('PRODUCTION_MSK');
  expect(screen.getByRole('option', { name: 'Доставка до двери' })).toBeInTheDocument();
  // 12 км за МКАД — плюс 600 ₽ к тому, что стояло
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Км за МКАД' }), { target: { value: '12' } });
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(1400);
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Км за МКАД' }), { target: { value: '' } });
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(800);
  fireEvent.change(delivery, { target: { value: 'PICKUP' } });
  expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(0);
  expect(screen.getAllByRole('spinbutton')[0]).toHaveAttribute('readonly');
});
