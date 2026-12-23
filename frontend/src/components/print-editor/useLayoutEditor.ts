import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import { getErrorMessage } from '../../utils/get-error-message';

/** Пауза автосохранения — чтобы не писать на каждый пиксель. */
const AUTOSAVE_MS = 700;
const HISTORY = 60;

/** Список макетов заказа в кэше: блок карточки и редактор смотрят в него. */
export const layoutsKey = (orderId: string) => ['eyes-layouts', orderId];

/** Раскладка открытого макета: правка, «Отменить», «Повторить», автосохранение. */
export function useLayoutEditor<S extends object>(
  layout: EyesLayout,
  initial: () => S,
) {
  const qc = useQueryClient();
  const [state, setState] = useState<S>(initial);
  const [past, setPast] = useState<S[]>([]);
  const [future, setFuture] = useState<S[]>([]);
  const dirty = useRef(false);

  const change = useCallback((next: S | ((prev: S) => S)) => {
    dirty.current = true;
    setState(next);
  }, []);

  /** Шаг отмены: зовётся ДО правки. Одинаковые подряд не копим. */
  const remember = useCallback(() => {
    setPast((prev) =>
      prev.at(-1) === state ? prev : [...prev.slice(1 - HISTORY), state],
    );
    setFuture([]);
  }, [state]);

  const forget = useCallback(() => {
    setPast([]);
    setFuture([]);
  }, []);

  const undo = useCallback(() => {
    // Клик в поле запоминает шаг, даже если ничего не поменяли, — пропускаем.
    const steps = [...past];
    let previous = steps.pop();
    while (previous === state) previous = steps.pop();
    if (!previous) return;
    setPast(steps);
    setFuture((f) => [...f, state]);
    change(previous);
  }, [past, state, change]);

  const redo = useCallback(() => {
    const next = future.at(-1);
    if (!next) return;
    setFuture((f) => f.slice(0, -1));
    setPast((p) => [...p, state]);
    change(next);
  }, [future, state, change]);

  /** Обновить этот макет в списке заказа — без нового запроса. */
  const patchCached = useCallback(
    (patch: (row: EyesLayout) => EyesLayout) =>
      qc.setQueryData<EyesLayout[]>(layoutsKey(layout.orderId), (rows) =>
        rows?.map((row) => (row.id === layout.id ? patch(row) : row)),
      ),
    [qc, layout.orderId, layout.id],
  );

  const saveMutation = useMutation({
    mutationFn: (next: S) => eyesLayoutsApi.save(layout.id, next),
    onSuccess: (updated) => patchCached(() => updated),
    onError: (error) => {
      dirty.current = true;
      toast.error(getErrorMessage(error, 'Макет не сохранился'));
    },
  });
  const { mutate: save, mutateAsync: saveNow } = saveMutation;

  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      save(state);
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [state, save]);

  /** Последняя правка могла не дождаться паузы автосохранения. */
  const flush = useCallback(async () => {
    if (!dirty.current) return;
    dirty.current = false;
    await saveNow(state);
  }, [saveNow, state]);

  return {
    state,
    change,
    remember,
    forget,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    patchCached,
    flush,
    saving: saveMutation.isPending,
  };
}
