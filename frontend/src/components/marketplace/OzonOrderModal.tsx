import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { ExternalLink, FileImage, PackageCheck } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { platformStyle } from '../ui/PlatformBadge';
import { OrderDetail } from '../orders/OrderDetail';
import { ozonOrdersApi, type OzonOrder } from '../../api/ozonOrders';
import { parseOzonArticle, stickerCode } from '../../utils/ozon-article';
import { getErrorMessage } from '../../utils/get-error-message';

/** Отправления в кабинете: оттуда открывают чат с покупателем. */
const OZON_POSTINGS_URL = 'https://seller.ozon.ru/app/postings/fbs';

/**
 * Отправление Ozon как заказ CRM.
 *
 * Оператор нажимает на отправление и попадает в обычную карточку заказа —
 * ту же, что у футболок с Авито: согласование макета, отправка исполнителю,
 * статусы. Разница в том, откуда взялись данные: цвет, размер и принт
 * выведены из артикула, номер заказа и стикера — из самого отправления.
 * Выбирать нечего, и ошибиться не в чем.
 *
 * Пока заказа в CRM нет, окно показывает, что именно будет заведено. Это
 * не формальность: по разбору артикула видно, что система поняла товар
 * правильно, — и если артикул чужой схемы, это заметно до создания заказа,
 * а не после печати.
 */

interface Props {
  accountId: string;
  order: OzonOrder;
  onClose: () => void;
  /**
   * С отправлением закончили: заказ завели в CRM либо сменили ему статус.
   * Список по этому сигналу открывает следующее.
   */
  onDone?: () => void;
  /** Стрелки «предыдущее — следующее» по тому же списку, что на экране. */
  navigator?: React.ReactNode;
}

export function OzonOrderModal({
  accountId,
  order,
  onClose,
  onDone,
  navigator,
}: Props) {
  const { data: link, isLoading } = useQuery({
    queryKey: ['ozon-crm-order', accountId, order.postingNumber],
    queryFn: () => ozonOrdersApi.crmOrder(accountId, order.postingNumber),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Заказ Ozon ${order.orderNumber || order.postingNumber}`}
      size="xl"
      headerExtra={navigator}
      bodyKey={link?.id ?? order.postingNumber}
    >
      {isLoading ? (
        <p className="text-sm text-gray-500">Загрузка…</p>
      ) : link ? (
        /*
         * Заказ уже в CRM — дальше работает обычная карточка со всеми её
         * возможностями. Второй, «маркетплейсной», карточки не появилось.
         *
         * Ключ — номер заказа: окно переходит от заказа к заказу не
         * закрываясь, и без ключа открытая правка одного заказа доставалась
         * бы следующему. То же и у формы заведения ниже.
         */
        <OrderDetail
          key={link.id}
          orderId={link.id}
          onDeleted={onClose}
          onStatusDone={onDone}
        />
      ) : (
        <NewCrmOrder
          key={order.postingNumber}
          accountId={accountId}
          order={order}
          onCreated={onDone}
        />
      )}
    </Modal>
  );
}

/** Заказа в CRM ещё нет: что будет заведено и кнопка, которая это делает. */
function NewCrmOrder({
  accountId,
  order,
  onCreated,
}: {
  accountId: string;
  order: OzonOrder;
  onCreated?: () => void;
}) {
  const qc = useQueryClient();
  /*
   * Ссылка на переписку. Единственное, чего в отправлении нет: чат
   * с покупателем живёт в кабинете Ozon, и ссылки на него у отправления
   * не бывает. Оператор вставляет её, если переписка началась; не вставил —
   * контактом остаётся номер отправления, по нему заказ находят в кабинете.
   */
  const [chatUrl, setChatUrl] = useState('');

  const createMutation = useMutation({
    mutationFn: () =>
      ozonOrdersApi.createCrmOrder(accountId, order.postingNumber, chatUrl),
    onSuccess: (res) => {
      void qc.invalidateQueries({
        queryKey: ['ozon-crm-order', accountId, order.postingNumber],
      });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      // Список отправлений показывает этап по заказу CRM: без обновления
      // строка осталась бы «Не заведён» до перезагрузки страницы.
      void qc.invalidateQueries({ queryKey: ['ozon-orders'] });
      toast.success(res.created ? 'Заказ заведён в CRM' : 'Заказ уже был заведён');
      onCreated?.();
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось завести заказ в CRM')),
  });

  const parsed = order.items.map((item) => ({
    item,
    article: parseOzonArticle(item.offerId),
  }));
  const unparsed = parsed.filter((p) => !p.article);
  const sticker = stickerCode(order.postingNumber);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <div>
          <p className="text-xs text-gray-400">Отправление</p>
          <p className="mt-0.5 font-mono text-sm font-medium text-gray-800">
            {order.postingNumber}
          </p>
        </div>
        <div>
          <p className="text-xs text-gray-400">Стикер на посылке</p>
          <p className="mt-0.5 text-sm font-medium text-gray-800">
            {sticker ? `…${sticker}` : 'номер короткий — стикера нет'}
          </p>
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-gray-500">
          Что будет заведено — выведено из артикула
        </p>
        <ul className="mt-2 space-y-2">
          {parsed.map(({ item, article }) => (
            <li
              key={item.offerId + item.sku}
              className={`rounded-lg border px-3 py-2 text-sm ${
                article
                  ? 'border-gray-200 bg-white'
                  : 'border-amber-200 bg-amber-50'
              }`}
            >
              <p className="font-mono text-xs text-gray-500">{item.offerId}</p>
              {article ? (
                <p className="mt-0.5 text-gray-800">
                  {article.colorLabel} · {article.size} · принт{' '}
                  <span className="font-mono">{article.printSlug}</span>
                  {item.quantity > 1 && ` × ${item.quantity} шт`}
                </p>
              ) : (
                <p className="mt-0.5 text-amber-800">
                  Артикул не по схеме «принт-цвет-размер» — цвет и размер
                  брать неоткуда.
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
        Деньги по такому заказу считает площадка: в CRM он заводится без
        цены, доставки и расчёта с исполнителем — только производство
        и макет.
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <label className="text-xs text-gray-400" htmlFor="ozon-chat-url">
            Ссылка на переписку с покупателем — если она есть
          </label>
          <a
            href={OZON_POSTINGS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors hover:brightness-95 ${platformStyle('OZON').chip}`}
          >
            Открыть отправления в Ozon
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
        <input
          id="ozon-chat-url"
          type="url"
          inputMode="url"
          value={chatUrl}
          onChange={(e) => setChatUrl(e.target.value)}
          placeholder="https://seller.ozon.ru/app/chat/…"
          className="mt-2 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <p className="mt-1 text-xs text-gray-400">
          Не заполняйте, если переписки нет: контактом станет номер
          отправления — по нему заказ находят в кабинете.
        </p>
      </div>

      {unparsed.length > 0 ? (
        <p className="text-sm text-amber-800">
          Заказ не завести: {unparsed.length} из {parsed.length} артикулов
          собраны не по схеме. Подставить цвет и размер наугад нельзя —
          ошибка видна только после печати. Заведите заказ вручную.
        </p>
      ) : (
        <button
          type="button"
          onClick={() => createMutation.mutate()}
          disabled={createMutation.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
        >
          {createMutation.isPending ? (
            <PackageCheck size={16} aria-hidden="true" />
          ) : (
            <FileImage size={16} aria-hidden="true" />
          )}
          {createMutation.isPending ? 'Заводим…' : 'Завести в CRM'}
        </button>
      )}
    </div>
  );
}
