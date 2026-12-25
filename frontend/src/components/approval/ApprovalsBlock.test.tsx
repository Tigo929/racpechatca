import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { ApprovalsBlock } from './ApprovalsBlock';
import { approvalsApi } from '../../api/approvals';
import type { ItemTshirt, PrintApproval } from '../../types';

vi.mock('../../api/approvals', () => ({ approvalsApi: { list: vi.fn(), sendTelegram: vi.fn(), create: vi.fn(), download: vi.fn() } }));
vi.mock('../print-editor/render', () => ({ saveBlob: vi.fn() }));
vi.mock('./ApprovalEditor', () => ({ ApprovalEditor: () => null }));

const approval: PrintApproval = {
  id: 'approval', orderId: 'order', version: 1, status: 'READY', shirtColor: 'Белый', shirtSize: 'M',
  createdAt: '2026-09-19T12:00:00Z', updatedAt: '2026-09-19T12:00:00Z', finalizedAt: '2026-09-19T12:00:00Z',
  sides: {}, comment: null, previewFile: 'sheet.png', fileOutdated: false,
};

function show(row: PrintApproval = approval, platform = 'TELEGRAM', url: string | null = '@client_test') {
  vi.mocked(approvalsApi.list).mockResolvedValue([row]);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(<QueryClientProvider client={qc}><ApprovalsBlock orderId="order" orderNumber="1" tshirtItems={[]} communicationPlatform={platform} communicationUrl={url} /></QueryClientProvider>);
  return { ...view, qc };
}

beforeEach(() => vi.clearAllMocks());

it('sends only after a staff click and prevents repeated clicks while the request is pending', async () => {
  vi.mocked(approvalsApi.sendTelegram).mockReturnValue(new Promise(() => {}));
  show();
  const button = await screen.findByRole('button', { name: 'Отправить клиенту на согласование' });
  expect(approvalsApi.sendTelegram).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  fireEvent.click(button);
  expect(approvalsApi.sendTelegram).toHaveBeenCalledTimes(1);
  expect(approvalsApi.sendTelegram).toHaveBeenCalledWith('approval');
});

it('hides sending for other communication channels', async () => {
  show(approval, 'AVITO');
  await screen.findByText('v1');
  expect(screen.queryByRole('button', { name: 'Отправить клиенту на согласование' })).not.toBeInTheDocument();
});

it.each([{ ...approval, fileOutdated: true }, { ...approval, previewFile: null }])('disables sending without a current generated image', async (row) => {
  show(row);
  expect(await screen.findByRole('button', { name: 'Отправить клиенту на согласование' })).toBeDisabled();
});

it('листа два, и каждая кнопка скачивает свой', async () => {
  vi.mocked(approvalsApi.download).mockResolvedValue({ blob: new Blob(['x']), filename: 'x.png' });
  show({ ...approval, comment: 'Отступ 7 см', partnerFile: 'partner.png' });
  fireEvent.click(await screen.findByRole('button', { name: 'Скачать для исполнителя' }));
  await waitFor(() => expect(approvalsApi.download).toHaveBeenLastCalledWith('approval', 'partner'));
  fireEvent.click(screen.getByRole('button', { name: 'Скачать для клиента' }));
  await waitFor(() => expect(approvalsApi.download).toHaveBeenLastCalledWith('approval', 'client'));
});

it('у старого макета без листа исполнителя кнопка одна', async () => {
  show();
  expect(await screen.findByRole('button', { name: 'Скачать' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /для исполнителя/ })).toBeNull();
});

it('disables sending without a customer contact', async () => {
  show(approval, 'TELEGRAM', null);
  expect(await screen.findByRole('button', { name: 'Отправить клиенту на согласование' })).toBeDisabled();
});

it.each(['PENDING', 'SENDING', 'SENT', 'UNKNOWN'] as const)('does not allow duplicate delivery in %s', async (status) => {
  show({ ...approval, telegramDelivery: { id: 'delivery', channel: 'TELEGRAM' as const, status, recipient: 'client_test', createdAt: approval.createdAt, finalizedAt: approval.finalizedAt!, sentAt: approval.finalizedAt, errorCode: null } });
  expect(await screen.findByRole('button', { name: 'Отправить клиенту на согласование' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('@client_test');
});

it('shows an explicit retry after a confirmed refusal', async () => {
  show({ ...approval, telegramDelivery: { id: 'delivery', channel: 'TELEGRAM' as const, status: 'FAILED', recipient: 'client_test', createdAt: approval.createdAt, finalizedAt: approval.finalizedAt!, sentAt: null, errorCode: 'privacy' } });
  expect(await screen.findByRole('button', { name: 'Повторить отправку' })).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent('Клиент запретил сообщения');
});

it('shows customer-owned printing instead of the fallback garment size', async () => {
  show({ ...approval, clientItem: true });
  expect(await screen.findByText('Печать на изделии клиента')).toBeInTheDocument();
  expect(screen.queryByText('Белый · M')).not.toBeInTheDocument();
});

it('refreshes the order when the delivery worker confirms sending', async () => {
  const pending = { ...approval, telegramDelivery: { id: 'delivery', channel: 'TELEGRAM' as const, status: 'SENDING' as const, recipient: 'client_test', createdAt: approval.createdAt, finalizedAt: approval.finalizedAt!, sentAt: null, errorCode: null } };
  const { qc } = show(pending);
  await screen.findByText('v1');
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  act(() => qc.setQueryData(['approvals', 'order'], [{ ...pending, telegramDelivery: { ...pending.telegramDelivery, status: 'SENT' } }]));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['order', 'order'] }));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['orders'] });
});

/**
 * Заказ с площадки, но связь — Telegram.
 *
 * Чат Ozon — канал по умолчанию: покупатель взял то, что на карточке, и
 * согласовывать нечего. Но если в заказе указан Telegram, значит с
 * человеком уже переписываются лично — и блок обязан вести себя как
 * согласование, а не как «макет для печати»: иначе отправку клиенту не
 * предложат и не покажут, дошла ли она.
 */
it('маркетплейс с Telegram — это согласование, а не просто макет', async () => {
  vi.mocked(approvalsApi.list).mockResolvedValue([]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApprovalsBlock
        orderId="order"
        orderNumber="1"
        tshirtItems={[]}
        communicationPlatform="TELEGRAM"
        communicationUrl="@client_test"
        marketplace
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Согласование макета с клиентом')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Создать согласование/ })).toBeInTheDocument();
  expect(screen.queryByText('Макет для печати')).toBeNull();
});

it('маркетплейс с чатом Ozon остаётся макетом для печати', async () => {
  // Согласовывать нечего: покупатель уже выбрал товар на карточке.
  vi.mocked(approvalsApi.list).mockResolvedValue([]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApprovalsBlock
        orderId="order"
        orderNumber="1"
        tshirtItems={[]}
        communicationPlatform="OZON"
        communicationUrl="https://seller.ozon.ru/chat/1"
        marketplace
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Макет для печати')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Создать макет/ })).toBeInTheDocument();
});

/**
 * Заказ на несколько размеров: по позиции на макет.
 *
 * Список версий отвечал на «что собрано», но не на «чего не хватает» —
 * и незакрытый размер замечали на готовой футболке.
 */
const items = [
  { id: 'a', color: 'Чёрный', size: 'S', quantity: 2 },
  { id: 'b', color: 'Белый', size: 'M', quantity: 1 },
] as unknown as ItemTshirt[];

function showWithItems(rows: PrintApproval[]) {
  vi.mocked(approvalsApi.list).mockResolvedValue(rows);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ApprovalsBlock orderId="order" orderNumber="1" tshirtItems={items} communicationPlatform="TELEGRAM" communicationUrl="@client_test" />
    </QueryClientProvider>,
  );
}

it('называет позицию без макета и считает готовые', async () => {
  showWithItems([{ ...approval, itemId: 'a', item: items[0] as never }]);

  // Лист по S собран, но клиент его ещё не видел — производство закрыто.
  expect(
    await screen.findByText('лист готов, клиенту не отправлен'),
  ).toBeInTheDocument();
  // Подпись позиции стоит и в таблице позиций, и в строке её версии.
  expect(screen.getAllByText('Чёрный S(46)')).toHaveLength(2);
  expect(screen.getByText('Белый M(48)')).toBeInTheDocument();
  expect(screen.getByText('макета нет')).toBeInTheDocument();
  expect(screen.getByText(/Макет собран по 1 из 2 позиций/)).toBeInTheDocument();
});

it('кнопка создания одна — позицию выбирает сервер', async () => {
  vi.mocked(approvalsApi.create).mockReturnValue(new Promise(() => {}));
  showWithItems([{ ...approval, itemId: 'a', item: items[0] as never }]);
  await screen.findByText('лист готов, клиенту не отправлен');

  /*
   * Вторая такая же кнопка стояла в строке позиции и делала то же самое —
   * выбирать между двумя одинаковыми человеку не из чего.
   */
  const create = screen.getAllByRole('button', { name: /Создать согласование|Создать макет/ });
  expect(create).toHaveLength(1);

  fireEvent.click(create[0]);

  // Позицию, цвет и размер не передаём: сервер берёт первую без макета
  // (crm-new/src/approval/approval-position.spec.ts).
  await waitFor(() =>
    expect(approvalsApi.create).toHaveBeenCalledWith({ orderId: 'order' }),
  );
});

it('макет без привязки в заказе на два размера помечен как непригодный', async () => {
  showWithItems([{ ...approval, itemId: null }]);
  expect(
    await screen.findByText('не привязан к позиции — соберите макет заново'),
  ).toBeInTheDocument();
});
