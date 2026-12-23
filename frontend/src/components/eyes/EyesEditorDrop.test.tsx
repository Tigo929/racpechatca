import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import toast from 'react-hot-toast';
import { beforeEach, expect, it, vi } from 'vitest';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import { EyesEditor } from './EyesEditor';

vi.mock('../../api/eyesLayouts', () => ({
  eyesLayoutsApi: {
    // Шрифт в этих проверках не нужен — пусть грузится бесконечно.
    fetchFont: vi.fn(() => new Promise(() => undefined)),
    fetchPhoto: vi.fn(() => new Promise(() => undefined)),
    uploadPhoto: vi.fn(() => new Promise(() => undefined)),
    save: vi.fn(),
  },
}));

const layout = {
  id: 'l1',
  orderId: 'o1',
  itemId: null,
  kind: 'eyes',
  state: {},
  photoFile: null,
} as EyesLayout;

const show = (state: object = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EyesEditor
        layout={{ ...layout, state }}
        orderNumber="20261222-270"
        item={undefined}
        ask={null}
        output={{ folder: '111', name: '111' }}
        onClose={() => undefined}
        onToApproval={() => Promise.resolve()}
      />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  show();
});

const drag = (file: File) => ({
  dataTransfer: { types: ['Files'], files: [file] },
});
const jpg = new File(['x'], 'глаза.jpg', { type: 'image/jpeg' });
const zone = () => screen.getByRole('dialog');

it('фото, брошенное в любое место окна, загружается', async () => {
  fireEvent.dragOver(zone(), drag(jpg));
  expect(screen.getByText('Отпустите фото здесь')).toBeInTheDocument();
  // Мимо рамки — в поле имени: всё равно принимаем.
  fireEvent.drop(
    screen.getByLabelText('Имя', { selector: 'input' }),
    drag(jpg),
  );
  await waitFor(() =>
    expect(eyesLayoutsApi.uploadPhoto).toHaveBeenCalledWith('l1', jpg),
  );
  expect(screen.queryByText('Отпустите фото здесь')).toBeNull();
});

it('браузер не открывает брошенный файл вместо страницы', () => {
  const event = createEvent.drop(zone(), drag(jpg));
  fireEvent(zone(), event);
  expect(event.defaultPrevented).toBe(true);
});

it('HEIC и не картинка — подсказка, загрузки нет', () => {
  const error = vi.spyOn(toast, 'error');
  fireEvent.drop(zone(), drag(new File(['x'], 'IMG_1.HEIC', { type: '' })));
  expect(error).toHaveBeenLastCalledWith(expect.stringContaining('HEIC'));
  fireEvent.drop(
    zone(),
    drag(new File(['x'], 'чек.pdf', { type: 'application/pdf' })),
  );
  expect(error).toHaveBeenLastCalledWith('Нужно фото в JPG, PNG или WEBP');
  expect(eyesLayoutsApi.uploadPhoto).not.toHaveBeenCalled();
});

it('перетаскивание текста окно не перехватывает', () => {
  fireEvent.dragOver(zone(), {
    dataTransfer: { types: ['text/plain'], files: [] },
  });
  expect(screen.queryByText('Отпустите фото здесь')).toBeNull();
});

it('кнопка делает фото глаз чёрно-белым, надписи не трогает', async () => {
  cleanup();
  vi.mocked(eyesLayoutsApi.save).mockReturnValue(new Promise(() => undefined));
  const name = { text: 'SOFA' };
  show({ name, ink: 'white', photo: { width: 3000, height: 2000, scale: 1 } });
  const saved = () =>
    vi.mocked(eyesLayoutsApi.save).mock.lastCall?.[1] as {
      ink: string;
      name: { text: string };
      photo: { gray: boolean };
    };
  fireEvent.click(
    screen.getByRole('button', { name: 'Сделать фото чёрно-белым' }),
  );
  await waitFor(() => expect(saved().photo.gray).toBe(true));
  expect(saved()).toMatchObject({ ink: 'white', name });
  fireEvent.click(screen.getByRole('button', { name: 'Вернуть цвет фото' }));
  await waitFor(() => expect(saved().photo.gray).toBe(false));
});
