import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarketplaceParcelStrip } from './MarketplaceParcelStrip';

const tracking = {
  stage: 'AT_PICKUP_POINT',
  shippedAt: '2026-12-24T10:00:00Z',
  arrivedAt: '2026-12-26T09:00:00Z',
  arrivalNoticeStatus: 'sent',
  arrivalNoticeAt: '2026-12-26T09:05:00Z',
};

describe('посылка Ozon в карточке заказа', () => {
  it('площадка ещё ничего не сказала — блока нет', () => {
    const { container } = render(<MarketplaceParcelStrip order={{ id: 'o1', marketplaceTracking: null }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('показывает, где посылка и что клиенту написали', () => {
    render(<MarketplaceParcelStrip order={{ id: 'o1', marketplaceTracking: tracking, clientTelegram: '@client' }} />);
    expect(screen.getByText('В пункте выдачи')).toBeInTheDocument();
    expect(screen.getByText(/можно забирать.*отправлено 26\.12, 12:05/)).toBeInTheDocument();
    expect(screen.queryByText(/Просьба об отзыве/)).toBeNull();
  });

  it('нет Telegram — предупреждает заранее', () => {
    render(<MarketplaceParcelStrip order={{ id: 'o1', marketplaceTracking: { ...tracking, arrivalNoticeStatus: null } }} />);
    expect(screen.getByText(/Telegram клиента не указан/)).toBeInTheDocument();
  });

  it('отказ Telegram назван словами', () => {
    render(
      <MarketplaceParcelStrip
        order={{ id: 'o1', marketplaceTracking: { ...tracking, arrivalNoticeStatus: 'privacy' }, clientTelegram: '@client' }}
      />,
    );
    expect(screen.getByText(/не принимает сообщения от незнакомых/)).toBeInTheDocument();
  });

  it('пока не собрано — «Ожидает сборки», после отправки исполнителю — «Собран»', () => {
    const waiting = { stage: 'TO_SHIP', status: 'awaiting_packaging' };
    const { rerender } = render(<MarketplaceParcelStrip order={{ id: 'o1', marketplaceTracking: waiting }} />);
    expect(screen.getByText('Ожидает сборки')).toBeInTheDocument();
    rerender(<MarketplaceParcelStrip order={{ id: 'o1', marketplaceTracking: { ...waiting, status: 'awaiting_deliver' } }} />);
    expect(screen.getByText('Собран')).toBeInTheDocument();
  });

  it('отказ Ozon виден, пока отправление не собрали руками', () => {
    const failed = { id: 'o1', marketplaceShipError: 'Нет остатка' };
    const { rerender } = render(
      <MarketplaceParcelStrip order={{ ...failed, marketplaceTracking: { stage: 'TO_SHIP', status: 'awaiting_packaging' } }} />,
    );
    expect(screen.getByText(/не собрал отправление: Нет остатка\. Соберите/)).toBeInTheDocument();
    rerender(<MarketplaceParcelStrip order={{ ...failed, marketplaceTracking: { stage: 'TO_SHIP', status: 'awaiting_deliver' } }} />);
    expect(screen.queryByText(/Нет остатка/)).toBeNull();
  });

  it('отменено — одной строкой', () => {
    render(<MarketplaceParcelStrip order={{ id: 'o1', marketplaceTracking: { ...tracking, stage: 'CANCELLED' } }} />);
    expect(screen.getByText('Ozon: отправление отменено')).toBeInTheDocument();
  });

  it('ник можно указать прямо из предупреждения', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MarketplaceParcelStrip
          order={{ id: 'o1', marketplaceTracking: { ...tracking, arrivalNoticeStatus: null } }}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Указать' }));
    expect(screen.getByRole('textbox', { name: 'Telegram клиента' })).toBeInTheDocument();
  });
});
