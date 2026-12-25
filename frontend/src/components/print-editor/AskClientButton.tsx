import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Copy, Send } from 'lucide-react';
import {
  eyesLayoutsApi,
  type LayoutKind,
  type LayoutAsk,
  type LayoutAskOverview,
} from '../../api/eyesLayouts';
import { copyToClipboard } from '../../utils/clipboard';
import { getErrorMessage } from '../../utils/get-error-message';
import { ClientTextFallback } from '../orders/ClientTextFallback';

const WAITING = ['queued', 'sending'];

/** Чем кончилась последняя просьба: слова и цвет. */
function outcome({ status, at }: LayoutAsk): [string, string] {
  switch (status) {
    case 'sent':
      return [
        `Отправлено ${new Date(at).toLocaleString('ru-RU', {
          timeZone: 'Europe/Moscow',
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}`,
        'text-emerald-700',
      ];
    case 'queued':
    case 'sending':
      return ['Отправляем…', 'text-gray-600'];
    case 'flood':
      return ['Telegram просит подождать, отправим сами', 'text-amber-700'];
    case 'unknown':
      return ['Не знаем, дошло ли: проверьте чат', 'text-amber-700'];
    case 'not_found':
      return ['Не ушло: такого ника нет', 'text-red-700'];
    case 'privacy':
      return ['Не ушло: клиент закрыл сообщения', 'text-red-700'];
    case 'blocked':
      return ['Не ушло: клиент нас заблокировал', 'text-red-700'];
    default:
      return ['Не ушло, отправьте ещё раз', 'text-red-700'];
  }
}

const button =
  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors disabled:opacity-50';

/**
 * «Запросить данные» — клиент получает в Telegram список нужного для макета
 * в том порядке, в каком стоят поля редактора. Одно нажатие, без окон.
 *
 * Telegram в заказе не записан — отправить нечем, и кнопка копирует тот же
 * текст: его вставляют в чат площадки.
 */
export function AskClientButton({
  orderId,
  kind,
}: {
  orderId: string;
  kind: LayoutKind;
}) {
  const qc = useQueryClient();
  const [fallback, setFallback] = useState<string | null>(null);
  const queryKey = ['layout-ask', orderId, kind];
  const { data } = useQuery({
    queryKey,
    queryFn: () => eyesLayoutsApi.askOverview(orderId, kind),
    // Пока сообщение в пути — следим, чем кончится.
    refetchInterval: (q) =>
      WAITING.includes(q.state.data?.last?.status ?? '') ? 3000 : false,
  });

  const askMutation = useMutation({
    mutationFn: () => eyesLayoutsApi.ask(orderId, kind),
    onSuccess: (last) =>
      qc.setQueryData<LayoutAskOverview>(
        queryKey,
        (old) => old && { ...old, last },
      ),
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось отправить')),
  });

  if (!data) return null;

  if (!data.telegram) {
    return (
      <>
        <button
          type="button"
          onClick={() =>
            void copyToClipboard(data.text).then((ok) =>
              ok
                ? toast.success('Скопировано: вставьте в чат с клиентом')
                : setFallback(data.text),
            )
          }
          title="Telegram клиента в заказе не записан, поэтому отправить сами не можем"
          className={`${button} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}
        >
          <Copy size={14} aria-hidden="true" />
          Скопировать запрос данных
        </button>
        {fallback && (
          <ClientTextFallback
            text={fallback}
            title="Запрос данных для макета"
            onClose={() => setFallback(null)}
          />
        )}
      </>
    );
  }

  const { last } = data;
  const waiting = askMutation.isPending || WAITING.includes(last?.status ?? '');
  const [words, tone] = last ? outcome(last) : ['', ''];
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {last && <span className={`text-xs ${tone}`}>{words}</span>}
      <button
        type="button"
        disabled={waiting || last?.status === 'flood'}
        onClick={() => {
          if (
            last?.status === 'sent' &&
            !window.confirm('Клиенту это уже отправляли. Отправить ещё раз?')
          )
            return;
          askMutation.mutate();
        }}
        title={`Уйдёт в Telegram @${data.telegram}:\n\n${data.text}`}
        className={`${button} bg-sky-600 text-white hover:bg-sky-700`}
      >
        <Send size={14} aria-hidden="true" />
        {last ? 'Запросить ещё раз' : 'Запросить данные у клиента'}
      </button>
    </span>
  );
}
