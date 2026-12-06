import { render, screen } from '@testing-library/react';
import { ClientDelivery } from './ClientDelivery';

const none = {
  pickupPointId: null,
  pickupPointNumber: null,
  pickupPointAddress: null,
  pickupPointSchedule: null,
  recipientName: null,
  recipientPhone: null,
  deliveryAt: null,
};

describe('карточка клиента: последняя доставка в Ozon ПВЗ', () => {
  it('пункт, расписание, получатель и дата заказа видны', () => {
    render(
      <ClientDelivery
        c={{
          ...none,
          pickupPointId: '1011000000000001',
          pickupPointNumber: '264-39-52',
          pickupPointAddress: 'Москва, Лермонтовский проспект, 2 корпус 1',
          pickupPointSchedule: 'ежедневно 10:00–22:00',
          recipientName: 'Игорь',
          recipientPhone: '+79990000036',
          deliveryAt: '2026-12-06T12:03:21Z',
        }}
      />,
    );
    expect(
      screen.getByText(/Лермонтовский проспект, 2 корпус 1 \(пункт 264-39-52\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/ежедневно 10:00–22:00/)).toBeInTheDocument();
    expect(screen.getByText(/Игорь, \+79990000036/)).toBeInTheDocument();
    expect(screen.getByText(/С заказа от 06\.12\.2026/)).toBeInTheDocument();
  });

  it('без адреса — хотя бы номер пункта', () => {
    render(<ClientDelivery c={{ ...none, pickupPointNumber: '984-67' }} />);
    expect(screen.getByText(/пункт 984-67/)).toBeInTheDocument();
    expect(screen.queryByText(/Получатель/)).not.toBeInTheDocument();
  });

  it('клиент в пункт Ozon не заказывал — блока нет', () => {
    const { container } = render(
      <ClientDelivery c={{ ...none, recipientName: 'Игорь' }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
