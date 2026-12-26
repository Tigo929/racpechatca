import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { vi } from 'vitest';
import { DeliveryQrField } from './DeliveryQrField';

const { upload, remove, file } = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  file: vi.fn(async () => new Blob(['qr'])),
}));
vi.mock('../../api/deliveryQr', () => ({ deliveryQrApi: { upload, remove, file } }));

/** Как в карточке: имя файла приходит из заказа в кэше. */
function Card() {
  const { data } = useQuery<{ deliveryQrFile: string | null }>({
    queryKey: ['order', 'o1'],
    enabled: false,
  });
  return <DeliveryQrField orderId="o1" file={data?.deliveryQrFile ?? null} />;
}

function open(deliveryQrFile: string | null) {
  const client = new QueryClient();
  client.setQueryData(['order', 'o1'], { id: 'o1', deliveryQrFile });
  render(
    <QueryClientProvider client={client}>
      <Card />
    </QueryClientProvider>,
  );
}

const png = new File(['x'], 'qr.png', { type: 'image/png' });

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:qr');
  URL.revokeObjectURL = vi.fn();
  upload.mockResolvedValue({ deliveryQrFile: 'qr-2.png' });
  remove.mockResolvedValue({ deliveryQrFile: null });
});

it('файл выбирают кнопкой, и он сразу виден', async () => {
  open(null);
  fireEvent.change(screen.getByLabelText('QR доставки Ozon'), { target: { files: [png] } });

  expect(await screen.findByAltText('QR доставки Ozon')).toHaveAttribute('src', 'blob:qr');
  expect(upload).toHaveBeenCalledWith('o1', png);
});

it('файл можно перетащить поверх прошлого', async () => {
  open('qr-1.pdf');
  expect(await screen.findByText('PDF')).toBeInTheDocument();

  fireEvent.drop(screen.getByTestId('delivery-qr'), {
    dataTransfer: { types: ['Files'], files: [png] },
  });
  await screen.findByAltText('QR доставки Ozon');
  expect(file).toHaveBeenCalledTimes(2);
});

it('убирают только после подтверждения', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  open('qr-1.png');

  fireEvent.click(screen.getByText('Убрать'));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Убрать'));
  await waitFor(() => expect(screen.queryByText('Убрать')).toBeNull());
  expect(remove).toHaveBeenCalledWith('o1');
  confirm.mockRestore();
});
