import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Download, FileImage, Pencil, Plus, Trash2, Send } from 'lucide-react';
import { approvalsApi, type SheetReader } from '../../api/approvals';
import { getErrorMessage } from '../../utils/get-error-message';
import { formatSizeCm } from '../../utils/approval-geometry';
import {
  approvalCoverage,
  telegramNick,
  positionLabel,
  requiresClientSend,
} from '../../utils/approval-coverage';
import type {
  EnumApprovalStatus,
  ItemTshirt,
  PrintApproval,
} from '../../types/index';
import { saveBlob } from '../print-editor/render';
import { ApprovalEditor } from './ApprovalEditor';

interface Props {
  orderId: string;
  orderNumber: string;
  tshirtItems: ItemTshirt[];
  communicationPlatform: string;
  communicationUrl: string | null;
  /**
   * Заказ с площадки.
   *
   * Лист здесь прежде всего нужен производству: по нему печатник видит
   * цвет, размер, размещение и номер посылки, — поэтому подписи другие.
   *
   * Согласовать макет с покупателем на Ozon при этом можно: в кабинете
   * есть чат, и той же кнопкой CRM пишет туда сама. Обязательным это не
   * делает — печатают то, что на карточке, — но принт на футболке стоит
   * заготовки, и спросить дешевле, чем переделать.
   */
  marketplace?: boolean;
  /** Ник клиента в Telegram, если он написал напрямую. */
  clientTelegram?: string | null;
}

const STATUS_LABELS: Record<EnumApprovalStatus, string> = {
  DRAFT: 'Черновик',
  READY: 'Готово к отправке',
  SENT: 'Отправлено клиенту',
  APPROVED: 'Согласовано',
  CHANGES_REQUESTED: 'Требуются изменения',
};

const STATUS_STYLES: Record<EnumApprovalStatus, string> = {
  DRAFT: 'bg-gray-100 text-gray-600',
  READY: 'bg-indigo-50 text-indigo-700',
  SENT: 'bg-amber-50 text-amber-700',
  APPROVED: 'bg-emerald-50 text-emerald-700',
  CHANGES_REQUESTED: 'bg-red-50 text-red-700',
};

const btn =
  'inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50';

/**
 * Где мы умеем написать клиенту сами.
 *
 * В Авито и MAX переписку ведёт человек, и кнопка там только вводила бы в
 * заблуждение. Telegram отправляет userbot, чат Ozon — сама CRM своими
 * ключами от кабинета.
 */
const SENDABLE_PLATFORMS = ['TELEGRAM', 'OZON'];

/**
 * Блок «Согласования» в карточке заказа: история версий макета и вход в
 * редактор. Старые версии не удаляются сами — по ним видно, что именно
 * подтверждал клиент, если на производстве возникнет спор.
 */
export function ApprovalsBlock({ orderId, orderNumber, tshirtItems, communicationPlatform, communicationUrl, marketplace = false, clientTelegram = null }: Props) {
  /*
   * Ник в Telegram меняет канал: лист уйдёт в личку, а не в чат площадки.
   * Решение то же, что на сервере (approval-delivery-state.ts).
   */
  const nick = telegramNick(clientTelegram);
  const canSend = Boolean(nick) || SENDABLE_PLATFORMS.includes(communicationPlatform);
  const qc = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data: approvals = [], isLoading } = useQuery({
    queryKey: ['approvals', orderId],
    queryFn: () => approvalsApi.list(orderId),
    refetchInterval: (query) => query.state.data?.some((a) => ['PENDING', 'SENDING'].includes(a.telegramDelivery?.status ?? '')) ? 3000 : false,
  });

  const sentDeliveries = approvals
    .filter((approval) => approval.telegramDelivery?.status === 'SENT')
    .map((approval) => approval.telegramDelivery!.id)
    .join(',');

  // Что было отправлено, когда карточку открыли: по нему видно, что лист
  // ушёл именно сейчас, а не неделю назад.
  const sentBefore = useRef<{ orderId: string; sent: string } | null>(null);

  useEffect(() => {
    if (isLoading) return;
    const before = sentBefore.current;
    sentBefore.current = { orderId, sent: sentDeliveries };
    /*
     * Лист ушёл — заказ стал «На согласовании», и список отправлений
     * площадки должен показать это сам. Только по факту отправки: список
     * большой, и перечитывать его на каждое открытие карточки незачем.
     */
    if (before?.orderId === orderId && before.sent !== sentDeliveries) {
      void qc.invalidateQueries({ queryKey: ['ozon-orders'] });
    }
    if (!sentDeliveries) return;
    void qc.invalidateQueries({ queryKey: ['order', orderId] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
  }, [isLoading, sentDeliveries, orderId, qc]);

  const sendMutation = useMutation({
    mutationFn: (id: string) => approvalsApi.sendTelegram(id),
    onSuccess: (delivery) => {
      qc.invalidateQueries({ queryKey: ['approvals', orderId] });
      // Чат Ozon ведёт сама CRM, поэтому ответ приходит уже с результатом —
      // в том числе с отказом площадки. Молчать о нём нельзя: человек
      // уверен, что покупателю написали.
      if (delivery.status === 'FAILED')
        toast.error(DELIVERY_ERRORS[delivery.errorCode ?? ''] ?? 'Макет отправить не удалось');
      else if (delivery.status === 'SENT')
        toast.success(delivery.channel === 'OZON' ? 'Макет отправлен покупателю в чат Ozon' : 'Этот макет уже отправлен');
      else if (delivery.status === 'PENDING' || delivery.status === 'SENDING')
        toast.success('Макет поставлен в очередь отправки');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось отправить макет')),
  });

  const createMutation = useMutation({
    /*
     * Макет создаётся под позицию заказа.
     *
     * Размер и цвет подставляет сервер из самой позиции: раньше их брали
     * здесь из первой позиции заказа, и в заказе на три размера все три
     * листа выходили одинаковыми. Выбирать их в браузере больше нельзя —
     * размер и указывает, какой из заказанных футболок этот лист.
     *
     * Цвет и размер отправляем только у заказа без позиций футболок:
     * это печать на изделии клиента, и знает их один человек.
     */
    mutationFn: (args: { itemId?: string; copyFromId?: string } = {}) =>
      approvalsApi.create({
        orderId,
        ...args,
        ...(tshirtItems.length === 0
          ? { shirtColor: 'Чёрный', shirtSize: 'M' as const }
          : {}),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['approvals', orderId] });
      setEditingId(created.id);
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось создать согласование')),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => approvalsApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['approvals', orderId] });
      toast.success('Согласование удалено');
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось удалить согласование')),
  });

  const handleDownload = async (approval: PrintApproval, reader: SheetReader) => {
    try {
      const { blob, filename } = await approvalsApi.download(approval.id, reader);
      saveBlob(blob, filename);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не удалось скачать файл'));
    }
  };

  const latest = approvals[0];

  /*
   * Состояние макетов по позициям.
   *
   * Клиент заказал S, M и L — печатают по трём разным макетам, и до
   * производства каждая позиция должна быть закрыта своим листом. Без
   * этой таблицы незакрытый размер замечали на готовой футболке: в
   * списке версий видно «v1, v2», но не видно, каких размеров не хватает.
   */
  const coverage = approvalCoverage(tshirtItems, approvals);
  /*
   * Отправлен ли лист клиенту — здесь только показываем. Производство это
   * не держит: CRM может до клиента не дотянуться, и тогда отправляет
   * человек (см. utils/approval-coverage.ts).
   */
  const requireSent = requiresClientSend(communicationPlatform, marketplace, clientTelegram);
  const done = coverage.filter((c) => c.ready);

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-gray-500">
          {requireSent ? 'Согласование макета с клиентом' : 'Макет для печати'}
        </p>
        <div className="flex items-center gap-2">
          {latest && (
            <button
              onClick={() => createMutation.mutate({ copyFromId: latest.id })}
              disabled={createMutation.isPending}
              className={btn}
              title={`Скопировать размещение из версии ${latest.version}`}
            >
              <Plus size={13} aria-hidden="true" />
              Новая версия из v{latest.version}
            </button>
          )}
          <button
            onClick={() => createMutation.mutate({})}
            disabled={createMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
          >
            <FileImage size={14} aria-hidden="true" />
            {requireSent ? 'Создать согласование' : 'Создать макет'}
          </button>
        </div>
      </div>

      {coverage.length > 0 && (
        <ul className="space-y-1">
          {coverage.map(({ position, ready, sent, approvals: own }) => {
            const version = own[0];
            return (
              <li
                key={position.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-gray-900">
                  {positionLabel(position)}
                </span>
                {position.quantity > 1 && (
                  <span className="text-gray-500">× {position.quantity}</span>
                )}
                {version && (
                  <span className="text-gray-500">v{version.version}</span>
                )}
                <span
                  className={
                    requireSent && sent
                      ? 'text-emerald-700'
                      : ready
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }
                >
                  {!own.length
                    ? 'макета нет'
                    : !ready
                      ? 'черновик — нажмите «Готово»'
                      : requireSent && !sent
                        ? 'лист готов, клиенту не отправлен'
                        : requireSent
                          ? 'отправлен клиенту'
                          : 'лист готов'}
                </span>
                {/*
                 * Кнопки в строке нет намеренно: синяя кнопка в шапке
                 * делает ровно то же — сервер сам берёт первую позицию
                 * без макета. Две одинаковые кнопки рядом заставляли
                 * выбирать между ними, а выбирать не из чего.
                 */}
              </li>
            );
          })}
        </ul>
      )}

      {coverage.length > 1 && (
        <p
          className={`text-xs ${
            done.length === coverage.length
              ? 'text-emerald-700'
              : 'text-gray-500'
          }`}
        >
          {done.length === coverage.length
            ? `Все ${coverage.length} позиции готовы — заказ можно отправлять исполнителю (ТЗ-файлов нужно ${coverage.length}).`
            : `Макет собран по ${done.length} из ${coverage.length} позиций. Производство откроется, когда лист будет собран по каждой.`}
        </p>
      )}

      {isLoading ? (
        <p className="text-xs text-gray-400">Загрузка…</p>
      ) : approvals.length === 0 ? (
        <p className="text-xs text-gray-500">
          {requireSent
            ? 'Согласований пока нет. Соберите макет, покажите клиенту и только потом отправляйте заказ исполнителю — переделка после начала печати оплачивается заготовкой.'
            : 'Макета пока нет. Соберите его, скачайте лист и приложите к заданию исполнителю: по листу печатник видит цвет, размер, размещение и номер посылки.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {approvals.map((approval) => {
            const sides = Object.entries(approval.sides).filter(
              ([, state]) => state?.printFile,
            );
            /*
             * Сторона, которую требует заказ, но принта на ней нет. Видно
             * прямо в списке: иначе незаполненную спину замечали уже на
             * готовой футболке.
             */
            const missing = approval.strictSides
              ? (approval.requiredSides ?? []).filter(
                  (side) => !approval.sides[side]?.printFile,
                )
              : [];
            return (
              <li
                key={approval.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-gray-200 bg-white px-3 py-2"
              >
                <span className="text-sm font-semibold text-gray-900">
                  v{approval.version}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[approval.status]}`}
                >
                  {STATUS_LABELS[approval.status]}
                </span>
                <span className="text-xs text-gray-500">
                  {new Date(approval.createdAt).toLocaleString('ru-RU', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <span className="text-xs text-gray-500">
                  {approval.clientItem
                    ? 'Печать на изделии клиента'
                    : approval.item
                      ? positionLabel(approval.item as ItemTshirt)
                      : `${approval.shirtColor} · ${approval.shirtSize}`}
                </span>
                {!approval.clientItem &&
                  !approval.itemId &&
                  tshirtItems.length > 1 && (
                    <span className="text-[11px] font-medium text-red-700">
                      не привязан к позиции — соберите макет заново
                    </span>
                  )}
                {sides.map(([side, state]) => (
                  <span key={side} className="text-xs text-gray-500">
                    {side === 'FRONT' ? 'Перед' : 'Спина'}:{' '}
                    {state ? formatSizeCm(state.widthMm, state.heightMm) : '—'}
                  </span>
                ))}
                {missing.length > 0 && (
                  <span className="text-[11px] font-medium text-red-700">
                    нет принта:{' '}
                    {missing
                      .map((side) => (side === 'FRONT' ? 'перед' : 'спина'))
                      .join(', ')}
                  </span>
                )}
                {approval.fileOutdated && (
                  <span className="text-[11px] text-amber-700">
                    файл устарел — нажмите «Готово» заново
                  </span>
                )}

                {approval.telegramDelivery && (
                  <span className="w-full text-xs text-gray-600" role="status">
                    {deliveryText(approval)}
                  </span>
                )}

                <span className="ml-auto flex flex-wrap items-center gap-1.5">
                  {canSend && (
                    <button
                      onClick={() => sendMutation.mutate(approval.id)}
                      disabled={sendMutation.isPending || (!nick && !communicationUrl) || !approval.previewFile || approval.fileOutdated ||
                        !['READY', 'CHANGES_REQUESTED'].includes(approval.status) ||
                        (!!approval.telegramDelivery && approval.telegramDelivery.status !== 'FAILED')}
                      className={`${btn} text-indigo-700`}
                      title={nick
                        ? `Отправить макет клиенту в Telegram: @${nick}`
                        : !communicationUrl
                          ? (communicationPlatform === 'OZON'
                            ? 'Укажите в заказе ссылку на чат с покупателем из кабинета Ozon'
                            : 'Укажите Telegram клиента в заказе')
                          : `Отправить макет клиенту: ${communicationUrl}`}
                    >
                      <Send size={13} aria-hidden="true" />
                      {approval.telegramDelivery?.status === 'FAILED' ? 'Повторить отправку' : 'Отправить клиенту на согласование'}
                    </button>
                  )}
                  <button
                    onClick={() => setEditingId(approval.id)}
                    className={btn}
                  >
                    <Pencil size={13} aria-hidden="true" />
                    Редактировать
                  </button>
                  {approval.previewFile && (
                    <button
                      onClick={() => void handleDownload(approval, 'client')}
                      className={btn}
                    >
                      <Download size={13} aria-hidden="true" />
                      {approval.partnerFile ? 'Скачать для клиента' : 'Скачать'}
                    </button>
                  )}
                  {approval.partnerFile && (
                    <button
                      onClick={() => void handleDownload(approval, 'partner')}
                      title={approval.comment ? `С примечанием: ${approval.comment}` : 'Со стороной печати и размером у принта'}
                      className={`${btn} text-red-700`}
                    >
                      <Download size={13} aria-hidden="true" />
                      Скачать для исполнителя
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (
                        window.confirm(
                          `Удалить согласование v${approval.version}? Файл и загруженные принты этой версии будут удалены.`,
                        )
                      ) {
                        removeMutation.mutate(approval.id);
                      }
                    }}
                    aria-label={`Удалить согласование v${approval.version}`}
                    className={`${btn} text-red-600 hover:bg-red-50`}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {editingId && (
        <ApprovalEditor
          approvalId={editingId}
          orderNumber={orderNumber}
          clientByHand={!marketplace && !canSend}
          onClose={() => setEditingId(null)}
        />
      )}
    </div>
  );
}

/**
 * Состояние отправки словами.
 *
 * Канал меняет не только название места, но и как зовут адресата: в
 * Telegram это ник, а на Ozon — идентификатор переписки, который человеку
 * ничего не говорит и показывать его незачем.
 */
function deliveryText(approval: PrintApproval): string {
  const delivery = approval.telegramDelivery!;
  const ozon = delivery.channel === 'OZON';
  const where = ozon ? 'в чат Ozon' : 'в Telegram';
  const recipient = ozon ? 'покупателю' : `@${delivery.recipient}`;
  if (delivery.status === 'PENDING') return `Ожидает отправки ${where} · ${recipient}`;
  if (delivery.status === 'SENDING') return `Отправляется ${where} · ${recipient}`;
  if (delivery.status === 'SENT') return `Отправлено ${where} · ${recipient} · ${new Date(delivery.sentAt!).toLocaleString('ru-RU')}. Для изменений создайте новую версию.`;
  if (delivery.status === 'UNKNOWN') return `Результат отправки не подтверждён. Проверьте переписку ${ozon ? 'в кабинете Ozon' : `с ${recipient} в Telegram`} перед созданием новой версии.`;
  return `Не отправлено · ${recipient}. ${DELIVERY_ERRORS[delivery.errorCode ?? ''] ?? 'Проверьте контакт и повторите отправку.'}`;
}

const DELIVERY_ERRORS: Record<string, string> = {
  not_found: 'Telegram клиента не найден. Проверьте контакт в заказе.',
  not_user: 'Контакт должен вести на личный аккаунт клиента, а не на группу, канал или бота.',
  privacy: 'Клиент запретил сообщения. Попросите его первым написать в Telegram.',
  blocked: 'Отправка заблокирована клиентом.',
  flood: 'Telegram временно ограничил отправку. Повторите позже.',
  file: 'Не удалось подготовить изображение.',
  unavailable: 'Сервис временно недоступен. Можно повторить отправку.',
  // Чат Ozon. Коды приходят с бэкенда (approval-ozon-chat.service.ts).
  ozon_no_account: 'У заказа не указан кабинет Ozon — писать покупателю нечем.',
  ozon_no_chat: 'Не нашли чат с покупателем: добавьте в заказ ссылку на переписку из кабинета.',
  ozon_chat_closed: 'Ozon закрыл переписку по этому заказу. Напишите покупателю из кабинета.',
  ozon_keys: 'Ozon не принял доступы кабинета. Проверьте ключи в разделе маркетплейсов.',
  ozon_flood: 'Ozon временно ограничил отправку. Повторите через минуту.',
  ozon_unavailable: 'Ozon сейчас недоступен. Можно повторить отправку.',
  ozon_rejected: 'Ozon отклонил сообщение. Проверьте переписку в кабинете.',
  ozon_file: 'Сообщение покупателю ушло, а макет — нет. При повторе текст придёт второй раз.',
};
