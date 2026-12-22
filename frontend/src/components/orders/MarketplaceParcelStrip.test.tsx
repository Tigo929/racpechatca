import { render, screen } from '@testing-library/react';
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
    const { container } = render(<MarketplaceParcelStrip order={{ marketplaceTracking: null }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('показывает, где посылка и что клиенту написали', () => {
    render(<MarketplaceParcelStrip order={{ marketplaceTracking: tracking, clientTelegram: '@client' }} />);
    expect(screen.getByText('В пункте выдачи')).toBeInTheDocument();
    expect(screen.getByText(/можно забирать.*отправлено 26\.12, 12:05/)).toBeInTheDocument();
    expect(screen.queryByText(/Просьба об отзыве/)).toBeNull();
  });

  it('нет Telegram — предупреждает заранее', () => {
    render(<MarketplaceParcelStrip order={{ marketplaceTracking: { ...tracking, arrivalNoticeStatus: null } }} />);
    expect(screen.getByText(/Telegram клиента не указан/)).toBeInTheDocument();
  });

  it('отказ Telegram назван словами', () => {
    render(
      <MarketplaceParcelStrip
        order={{ marketplaceTracking: { ...tracking, arrivalNoticeStatus: 'privacy' }, clientTelegram: '@client' }}
      />,
    );
    expect(screen.getByText(/не принимает сообщения от незнакомых/)).toBeInTheDocument();
  });

  it('отменено — одной строкой', () => {
    render(<MarketplaceParcelStrip order={{ marketplaceTracking: { ...tracking, stage: 'CANCELLED' } }} />);
    expect(screen.getByText('Ozon: отправление отменено')).toBeInTheDocument();
  });
});
