import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { eyesLayoutsApi, type LayoutAsk } from '../../api/eyesLayouts';
import { copyToClipboard } from '../../utils/clipboard';
import { AskClientButton } from './AskClientButton';

vi.mock('../../api/eyesLayouts', () => ({
  eyesLayoutsApi: { askOverview: vi.fn(), ask: vi.fn() },
}));
vi.mock('../../utils/clipboard', () => ({
  copyToClipboard: vi.fn().mockResolvedValue(true),
}));

const at = '2026-12-23T12:10:00.000Z';

function show(telegram: string | null, last: LayoutAsk | null = null) {
  vi.mocked(eyesLayoutsApi.askOverview).mockResolvedValue({
    telegram,
    text: 'Пришлите фото глаз',
    last,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AskClientButton orderId="o1" kind="eyes" />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

it('одно нажатие — и запрос ушёл, без лишних окон', async () => {
  const confirm = vi.spyOn(window, 'confirm');
  vi.mocked(eyesLayoutsApi.ask).mockResolvedValue({
    id: 'a1',
    status: 'queued',
    at,
  });
  show('client_one');
  fireEvent.click(
    await screen.findByRole('button', { name: 'Запросить данные у клиента' }),
  );
  expect(await screen.findByText('Отправляем…')).toBeInTheDocument();
  expect(eyesLayoutsApi.ask).toHaveBeenCalledWith('o1', 'eyes');
  expect(confirm).not.toHaveBeenCalled();
  // Пока в пути, второй раз не нажать.
  expect(screen.getByRole('button')).toBeDisabled();
});

it('повтор — только с подтверждением', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  show('client_one', { id: 'a1', status: 'sent', at });
  expect(await screen.findByText(/Отправлено 23\.12/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Запросить ещё раз' }));
  expect(confirm).toHaveBeenCalled();
  expect(eyesLayoutsApi.ask).not.toHaveBeenCalled();
});

it('отказ виден, и можно отправить снова', async () => {
  show('client_one', { id: 'a1', status: 'not_found', at });
  expect(
    await screen.findByText('Не ушло: такого ника нет'),
  ).toBeInTheDocument();
  expect(screen.getByRole('button')).toBeEnabled();
});

it('Telegram не записан — кнопка копирует текст', async () => {
  show(null);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Скопировать запрос данных' }),
  );
  await waitFor(() =>
    expect(copyToClipboard).toHaveBeenCalledWith('Пришлите фото глаз'),
  );
  expect(eyesLayoutsApi.ask).not.toHaveBeenCalled();
});
