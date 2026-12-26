import { useState } from 'react';
import { Check } from 'lucide-react';
import { ClientTelegramForm } from './ClientTelegramForm';
import { assemblyProblem, awaitsAssembly } from '../../utils/ozon-assembly';
import type { OrderPhoto } from '../../types/index';

/**
 * Где посылка Ozon и что об этом написали покупателю.
 *
 * Заказ в CRM закрывается, как только площадка взяла посылку, — а для
 * покупателя всё только начинается. Раньше после «Отгружен» в карточке
 * не было ничего, и узнать «доехала ли» можно было только в кабинете.
 */

const NOTICE_PROBLEM: Record<string, string> = {
  not_found: 'не ушло: такого ника в Telegram нет',
  privacy: 'не ушло: клиент не принимает сообщения от незнакомых',
  blocked: 'не ушло: клиент заблокировал аккаунт',
  flood: 'Telegram попросил подождать — отправится само',
  error: 'не ушло: Telegram отказал',
};

function when(value?: string | null): string | null {
  if (!value) return null;
  return new Date(value).toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function notice(status?: string | null, at?: string | null): string | null {
  if (!status) return null;
  if (status === 'sent') return `отправлено ${when(at) ?? ''}`.trim();
  return NOTICE_PROBLEM[status] ?? 'не ушло';
}

interface Props {
  order: Pick<
    OrderPhoto,
    | 'id'
    | 'marketplaceTracking'
    | 'marketplaceDeliveredAt'
    | 'marketplaceShipError'
    | 'clientTelegram'
    | 'reviewRequestStatus'
    | 'reviewRequestSentAt'
  >;
}

export function MarketplaceParcelStrip({ order }: Props) {
  const [adding, setAdding] = useState(false);
  const tracking = order.marketplaceTracking;
  if (!tracking) return null;
  if (tracking.stage === 'CANCELLED') {
    return (
      <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
        Ozon: отправление отменено
      </p>
    );
  }

  const received = order.marketplaceDeliveredAt;
  const arrived = tracking.arrivedAt ?? null;
  const waiting = awaitsAssembly(order);
  const problem = assemblyProblem(order);
  const steps = [
    { label: waiting ? 'Ожидает сборки' : 'Собран', done: !waiting, at: null },
    { label: 'Отгружен', done: Boolean(tracking.shippedAt), at: tracking.shippedAt },
    { label: 'В пункте выдачи', done: Boolean(arrived || received), at: arrived },
    { label: 'Получен', done: Boolean(received), at: received },
  ];
  const messages = [
    {
      label: 'Сообщение «можно забирать»',
      text: notice(tracking.arrivalNoticeStatus, tracking.arrivalNoticeAt),
    },
    {
      label: 'Просьба об отзыве',
      text: notice(order.reviewRequestStatus, order.reviewRequestSentAt),
    },
  ].filter((message) => message.text);

  return (
    <div className="space-y-3 rounded-xl bg-gray-50 p-4">
      <p className="text-xs font-medium text-gray-500">Посылка Ozon</p>
      <ol className="flex flex-wrap gap-x-6 gap-y-2">
        {steps.map((step) => (
          <li
            key={step.label}
            className={`flex items-center gap-2 text-sm ${step.done ? 'font-medium text-gray-900' : 'text-gray-400'}`}
          >
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full ${step.done ? 'bg-emerald-500 text-white' : 'border border-gray-300'}`}
            >
              {step.done && <Check size={12} aria-hidden="true" />}
            </span>
            {step.label}
            {step.at && <span className="font-normal text-gray-500">{when(step.at)}</span>}
          </li>
        ))}
      </ol>
      {problem && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          Ozon не собрал отправление: {problem} Соберите его в кабинете Ozon.
        </p>
      )}
      {messages.map((message) => (
        <p key={message.label} className="text-sm text-gray-600">
          {message.label}: {message.text}
        </p>
      ))}
      {!order.clientTelegram && !received && (
        <p className="text-sm text-amber-700">
          Telegram клиента не указан — о прибытии и отзыве сами не напишем.{' '}
          {!adding && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="font-medium underline underline-offset-2 hover:text-amber-900"
            >
              Указать
            </button>
          )}
        </p>
      )}
      {adding && !order.clientTelegram && (
        <ClientTelegramForm
          orderId={order.id}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}
