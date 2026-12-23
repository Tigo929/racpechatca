import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorShell } from './EditorShell';
import { saveBlob } from './render';

vi.mock('./render', () => ({
  PRINT_DPI: 600,
  SHEET_DPI: 300,
  saveBlob: vi.fn(),
}));

/** Папка на диске понарошку: запоминает, что и куда записали. */
function fakeFolder(permission: PermissionState = 'granted') {
  const written: string[] = [];
  const folder = {
    name: 'Макеты',
    queryPermission: vi.fn().mockResolvedValue(permission),
    requestPermission: vi.fn().mockResolvedValue(permission),
    getDirectoryHandle: vi.fn((order: string) =>
      Promise.resolve({
        name: order,
        getFileHandle: (file: string) =>
          Promise.resolve({
            name: file,
            createWritable: () =>
              Promise.resolve({
                write: () => {
                  written.push(`${order}/${file}`);
                  return Promise.resolve();
                },
                close: () => Promise.resolve(),
              }),
          }),
      }),
    ),
  };
  return { folder, written };
}

function show() {
  render(
    <EditorShell
      design="Глаза"
      orderNumber="20261223-281"
      itemLabel={null}
      size=""
      ask={null}
      history={{
        undo: vi.fn(),
        redo: vi.fn(),
        canUndo: false,
        canRedo: false,
        saving: false,
      }}
      drop={{ over: false, handlers: {} } as never}
      dropText=""
      output={{ folder: '0118947177-0026', name: '0118947177-0026' }}
      ready
      missing={null}
      renderPng={() => Promise.resolve(new Blob(['png']))}
      renderPdf={() => Promise.resolve(new Blob(['pdf']))}
      onToApproval={() => Promise.resolve()}
      onClose={vi.fn()}
    >
      <p />
    </EditorShell>,
  );
}

const picker = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('showDirectoryPicker', picker);
});
afterEach(() => vi.unstubAllGlobals());

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

it('папку спрашиваем один раз, дальше PNG сразу ложится в папку заказа', async () => {
  const { folder, written } = fakeFolder();
  picker.mockResolvedValue(folder);
  show();
  press('PNG');
  press('Выбрать папку');
  await waitFor(() =>
    expect(written).toEqual(['0118947177-0026/0118947177-0026.png']),
  );
  await screen.findByRole('button', { name: 'PNG' });
  press('PNG');
  await waitFor(() => expect(written).toHaveLength(2));
  expect(picker).toHaveBeenCalledTimes(1);
  expect(saveBlob).not.toHaveBeenCalled();
});

it('окно выбора закрыли — ничего не сохраняем', async () => {
  picker.mockRejectedValue(new DOMException('', 'AbortError'));
  show();
  press('PNG');
  press('Выбрать папку');
  await waitFor(() => expect(picker).toHaveBeenCalled());
  expect(saveBlob).not.toHaveBeenCalled();
});

it('«Просто скачать» и браузер без папок — файл с номером в «Загрузках»', async () => {
  show();
  press('PNG');
  press('Просто скачать');
  await waitFor(() =>
    expect(saveBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      '0118947177-0026.png',
    ),
  );
  vi.stubGlobal('showDirectoryPicker', undefined);
  await screen.findByRole('button', { name: 'PDF' });
  press('PDF');
  await waitFor(() =>
    expect(saveBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      '0118947177-0026.pdf',
    ),
  );
});

it('папку удалили — макет не пропадает, а скачивается', async () => {
  const { folder } = fakeFolder();
  folder.getDirectoryHandle.mockRejectedValue(
    new DOMException('', 'NotFoundError'),
  );
  picker.mockResolvedValue(folder);
  show();
  press('PNG');
  press('Выбрать папку');
  await waitFor(() => expect(saveBlob).toHaveBeenCalled());
});
