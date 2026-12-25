import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import type { ItemTshirt } from '../../types/index';
import { PapaEditor } from './PapaEditor';

vi.mock('../../api/eyesLayouts', () => ({
  eyesLayoutsApi: {
    addLetterPhoto: vi.fn(),
    fetchLetterPhoto: vi.fn(() => new Promise(() => undefined)),
    save: vi.fn(() => new Promise(() => undefined)),
  },
}));

const jpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const drag = (...files: File[]) => ({
  dataTransfer: { types: ['Files'], files },
});
const zone = () => screen.getByRole('dialog');

function show(state: object = {}, article: string | null = 'papa-black-L') {
  const layout = {
    id: 'l1',
    orderId: 'o1',
    itemId: 'a',
    kind: 'papa',
    state,
  } as EyesLayout;
  const item = {
    id: 'a',
    marketplaceArticle: article,
    color: 'Чёрный',
    size: 'L',
    quantity: 1,
  } as ItemTshirt;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PapaEditor
        layout={layout}
        orderNumber="20261223-289"
        item={item}
        ask={null}
        output={{ folder: '111', name: '111' }}
        onClose={() => undefined}
        onToApproval={() => Promise.resolve()}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // Номер снимка — по имени файла: видно, что в какую букву встало.
  vi.mocked(eyesLayoutsApi.addLetterPhoto).mockImplementation((_, file) =>
    Promise.resolve({ id: file.name, width: 3000, height: 4000 }),
  );
});

const saved = () => {
  const state = vi.mocked(eyesLayoutsApi.save).mock.lastCall?.[1] as {
    word: string;
    letters: ({ photoId: string } | null)[];
  };
  return {
    word: state.word,
    photos: state.letters.map((l) => l?.photoId ?? null),
  };
};

it('четыре фото разом встают по буквам в порядке имён', async () => {
  show();
  fireEvent.drop(
    zone(),
    drag(jpg('10.jpg'), jpg('2.jpg'), jpg('1.jpg'), jpg('3.jpg')),
  );
  expect(await screen.findByText('Фотографии: 4 из 4')).toBeInTheDocument();
  await waitFor(() =>
    expect(saved()).toEqual({
      word: 'en',
      photos: ['1.jpg', '2.jpg', '3.jpg', '10.jpg'],
    }),
  );
});

it('фото, брошенное на букву, встаёт именно в неё', async () => {
  show();
  const third = document.querySelector('[data-letter="2"] path')!;
  fireEvent.drop(third, drag(jpg('сын.jpg')));
  expect(await screen.findByText('Буква 3 — P')).toBeInTheDocument();
  await waitFor(() =>
    expect(saved().photos).toEqual([null, null, 'сын.jpg', null]),
  );
});

it('фото меняются местами, «Отменить» возвращает', async () => {
  show();
  fireEvent.drop(
    zone(),
    drag(jpg('1.jpg'), jpg('2.jpg'), jpg('3.jpg'), jpg('4.jpg')),
  );
  await screen.findByText('Фотографии: 4 из 4');
  fireEvent.click(screen.getByLabelText('Поменять с буквой справа'));
  await waitFor(() =>
    expect(saved().photos).toEqual(['2.jpg', '1.jpg', '3.jpg', '4.jpg']),
  );
  fireEvent.click(screen.getByLabelText('Отменить'));
  await waitFor(() =>
    expect(saved().photos).toEqual(['1.jpg', '2.jpg', '3.jpg', '4.jpg']),
  );
});

describe('фото перетаскивают мышью на другую букву', () => {
  const transfer = { dataTransfer: { types: ['text/plain'], setData: vi.fn() } };
  const four = async () => {
    show();
    fireEvent.drop(
      zone(),
      drag(jpg('1.jpg'), jpg('2.jpg'), jpg('3.jpg'), jpg('4.jpg')),
    );
    await screen.findByText('Фотографии: 4 из 4');
  };
  const thumb = (n: number) => screen.getByRole('button', { name: new RegExp(`^Буква ${n},`) });
  const carry = (from: Element, to: Element) => {
    fireEvent.dragStart(from, transfer);
    fireEvent.dragOver(to, transfer);
    fireEvent.drop(to, transfer);
    fireEvent.dragEnd(from, transfer);
  };

  it('с миниатюры на миниатюру — меняются только эти двое', async () => {
    await four();
    carry(thumb(1), thumb(3));
    await waitFor(() =>
      expect(saved().photos).toEqual(['3.jpg', '2.jpg', '1.jpg', '4.jpg']),
    );
    expect(eyesLayoutsApi.addLetterPhoto).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByLabelText('Отменить'));
    await waitFor(() =>
      expect(saved().photos).toEqual(['1.jpg', '2.jpg', '3.jpg', '4.jpg']),
    );
  });

  it('с миниатюры прямо на букву в макете', async () => {
    await four();
    carry(thumb(1), document.querySelector('svg [data-letter="1"] path')!);
    await waitFor(() =>
      expect(saved().photos).toEqual(['2.jpg', '1.jpg', '3.jpg', '4.jpg']),
    );
  });

  it('мимо букв — ничего не меняется', async () => {
    await four();
    carry(thumb(1), screen.getByText('Фотографии: 4 из 4'));
    expect(screen.getByLabelText('Поменять с буквой слева')).toBeDisabled();
    expect(thumb(1)).toHaveAttribute('aria-pressed', 'true');
  });

  it('пустую букву тянуть нечем, а фото в неё перенести можно', async () => {
    show();
    fireEvent.drop(zone(), drag(jpg('1.jpg')));
    await screen.findByText('Фотографии: 1 из 4');
    expect(thumb(2)).toHaveAttribute('draggable', 'false');
    carry(thumb(1), thumb(4));
    await waitFor(() =>
      expect(saved().photos).toEqual([null, null, null, '1.jpg']),
    );
  });
});

it('одно фото не загрузилось — остальные на месте', async () => {
  const error = vi.spyOn(toast, 'error');
  vi.mocked(eyesLayoutsApi.addLetterPhoto).mockImplementation((_, file) =>
    file.name === '2.jpg'
      ? Promise.reject(new Error('сеть'))
      : Promise.resolve({ id: file.name, width: 3000, height: 4000 }),
  );
  show();
  fireEvent.drop(
    zone(),
    drag(jpg('1.jpg'), jpg('2.jpg'), jpg('3.jpg'), jpg('4.jpg')),
  );
  expect(await screen.findByText('Фотографии: 3 из 4')).toBeInTheDocument();
  expect(error).toHaveBeenCalledWith(expect.stringContaining('2.jpg'));
  // Без одной буквы на согласование не отправить.
  expect(screen.getByRole('button', { name: 'В согласование' })).toBeDisabled();
});

it('слово берётся из заказа, другое — с предупреждением', () => {
  show({}, 'ПАПА-black-XL');
  expect(screen.getByRole('button', { name: /ПАПА/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.queryByText(/В заказе ПАПА/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /PAPA/ }));
  expect(screen.getByText(/В заказе ПАПА на русском/)).toBeInTheDocument();
});

it('одна кнопка делает чёрно-белыми все буквы и возвращает цвет', async () => {
  show();
  // Без фото менять нечего.
  const name = 'Сделать фото чёрно-белыми';
  expect(screen.getByRole('button', { name })).toBeDisabled();
  fireEvent.drop(
    zone(),
    drag(jpg('1.jpg'), jpg('2.jpg'), jpg('3.jpg'), jpg('4.jpg')),
  );
  await screen.findByText('Фотографии: 4 из 4');
  const grays = () =>
    (
      vi.mocked(eyesLayoutsApi.save).mock.lastCall?.[1] as {
        letters: ({ gray: boolean } | null)[];
      }
    ).letters.map((l) => l?.gray);

  // Одна буква уже чёрно-белая — кнопка доделывает остальные.
  fireEvent.click(screen.getByLabelText('Чёрно-белая'));
  fireEvent.click(screen.getByRole('button', { name }));
  await waitFor(() => expect(grays()).toEqual([true, true, true, true]));
  fireEvent.click(screen.getByRole('button', { name: 'Вернуть цвет фото' }));
  await waitFor(() => expect(grays()).toEqual([false, false, false, false]));
});
