import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  Pencil,
  Trash2,
  Flame,
  Clock,
  Copy,
  UserCheck,
  X,
  Send,
  Printer,
  Paperclip,
  AlarmClock,
  Download,
} from "lucide-react";
import { archiveTitle, archiveUrlNamedBy, photosArchiveUrl } from "./photos-archive";
import { WaitingBadge } from "./WaitingBadge";
import { usersApi } from "../../api/users";
import { DELIVERY_LABELS, SOURCE_ORDER_LABELS } from "../../constants";
import { displayOrderNumber, marketplaceNumber } from "../../utils/order-number";
import { prepaymentNeedsAttention } from "../../utils/prepayment";
import { copyPendingText } from "../../utils/clipboard";
import { ClientTextFallback } from "./ClientTextFallback";
import { photosShortfall, pluralPhotos } from "../../utils/photos-shortfall";
import { isMarketplaceTshirt } from "../../utils/marketplace-tshirt";
import { MarketplacePrintStrip } from "./MarketplacePrintStrip";
import { GulianSyncBlock } from './GulianSyncBlock';
import { DispatchToExecutorModal } from './DispatchToExecutorModal';
import { DeleteOrderModal } from './DeleteOrderModal';
import { PrinterTaskBlock } from './PrinterTaskBlock';
import { GreetingCopyButton } from './GreetingCopyButton';
import { UrgentDeliveryButton } from './UrgentDeliveryButton';
import { OrderContact } from './OrderContact';
import { ApprovalsBlock } from '../approval/ApprovalsBlock';
import { approvalsApi } from '../../api/approvals';
import {
  approvalCoverage,
  dispatchBlockers,
} from '../../utils/approval-coverage';
import { SiteCodeField } from './SiteCodeField';

/**
 * Технические строки заявки с сайта — их фиксируем в примечании (данные не
 * теряются), но ни исполнителю, ни в карточке по умолчанию не показываем: для
 * выполнения заказа они не нужны, а место занимают. Опознаём по началу строки.
 */
const LEAD_TECH_PREFIXES = [
  'ID заявки:',
  // Ссылка на архив теперь кнопка ниже — строкой её показывать незачем.
  'Архив фото:',
  'Slug:',
  'yclid:',
  'Yandex ClientID:',
  'Страница:',
  'Отправлено на сайте:',
];

function splitLeadNote(note: string): { visible: string; technical: string } {
  const visible: string[] = [];
  const technical: string[] = [];
  for (const line of note.split('\n')) {
    const isTech = LEAD_TECH_PREFIXES.some((p) => line.trimStart().startsWith(p));
    (isTech ? technical : visible).push(line);
  }
  return {
    visible: visible.join('\n').trim(),
    technical: technical.join('\n').trim(),
  };
}

/**
 * Фотографии клиента — одной кнопкой.
 *
 * Раньше ссылка лежала строкой в примечании: её нужно было найти среди
 * служебных строк, выделить и вставить в адресную строку. Печатник делает
 * это по каждому заказу, поэтому ссылка стала кнопкой.
 *
 * Архив собирается на стороне сайта в момент скачивания, поэтому ссылка
 * живёт ровно до отгрузки: после неё исходники удаляются, а поле пустеет.
 */
function PhotosArchiveButton({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener"
      className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-sky-700"
    >
      <Download size={15} /> Скачать фотографии клиента
    </a>
  );
}

/**
 * Примечание заказа: показываем только полезное. Служебные данные заявки с
 * сайта прячем под раскрытие и только администратору — исполнитель их не видит.
 */
function LeadNoteBlock({ note, isAdmin }: { note: string; isAdmin: boolean }) {
  const { visible, technical } = splitLeadNote(note);
  const [open, setOpen] = useState(false);
  return (
    <div className="sm:col-span-2 lg:col-span-3 space-y-2">
      {visible && <InfoRow label="Примечание" value={visible} />}
      {isAdmin && technical && (
        <div>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="text-xs text-gray-400 hover:text-gray-600"
          >
            {open ? 'Скрыть служебные данные ▴' : 'Служебные данные заявки ▾'}
          </button>
          {open && (
            <pre className="mt-1 text-[11px] text-gray-400 whitespace-pre-wrap break-words bg-gray-50 rounded-lg p-2 border border-gray-100">
              {technical}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

import { getDeadlineInfo, tracksDeadline } from "../../utils/deadline";
import { getStalledDays } from "../../utils/stalled";
import { isHandedOff, shownStatus } from "../../utils/canvas-flow";
import { ordersApi } from "../../api/orders";
import { ozonOrdersApi } from "../../api/ozonOrders";
import { partnerSettingsApi } from "../../api/partnerSettings";
import { computeSettlement } from "../../utils/settlement";
import { computePrepayment } from "../../utils/prepayment";
import { computePaperUsage } from "../../utils/photo-material";
import { StatusStepper } from "./StatusStepper";
import { PaidAtBlock } from "./PaidAtBlock";
import { ItemsTable } from "./ItemsTable";
import { OzonDeliveryBlock } from "./OzonDeliveryBlock";
import { ClientHistoryBanner } from "./ClientHistoryBanner";
import { StatusBadge, statusStripe } from '../ui/StatusBadge';
import { InfoRow } from "../ui/InfoRow";
import { OrderEditForm } from "./OrderEditForm";
import { TshirtItemsTable } from "./TshirtItemsTable";
import { CanvasItemsTable } from "./CanvasItemsTable";
import { useAuth } from "../../context/useAuth";
import type { AppUser, UpdateOrderDto, OrderPhoto } from "../../types/index";
import { getErrorMessage } from "../../utils/get-error-message";

/**
 * Кнопка действия в шапке карточки.
 *
 * Класс общий не ради краткости: кнопки стояли рядом с разной высотой
 * и разной насыщенностью подписи, и ряд выглядел собранным наспех.
 * Одна высота (36px — палец попадает, ряд не распухает), одна рамка,
 * один вес шрифта; отличается только цвет, и он что-то значит: красный —
 * необратимое, зелёный — текст клиенту, синий — печать, серый — правка.
 */
const actionBtn =
  "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-sm font-medium " +
  "whitespace-nowrap transition-colors disabled:opacity-60 " +
  "focus-visible:outline-none focus-visible:ring-2";
const inputCls =
  "w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:border-transparent";

interface AssignPanelProps {
  order: OrderPhoto;
  onAssigned: (updated: OrderPhoto) => void;
}

function AssignPanel({ order, onAssigned }: AssignPanelProps) {
  const [open, setOpen] = useState(false);
  const [executorId, setExecutorId] = useState(order.executorId ?? "");

  const { data: users = [] } = useQuery({
    queryKey: ["users"],
    queryFn: usersApi.getAll,
    staleTime: 60_000,
  });

  // Свободные сверху: назначая заказ, сразу видно, кому есть куда его дать.
  const executors = users
    .filter((u: AppUser) => u.role === "EXECUTOR" && u.isActive !== false)
    .sort((a, b) => (a.activeOrdersCount ?? 0) - (b.activeOrdersCount ?? 0));

  const mutation = useMutation({
    mutationFn: () => ordersApi.assignExecutor(order.id, executorId || null),
    onSuccess: (updated) => {
      onAssigned(updated);
      setOpen(false);
      toast.success(executorId ? "Исполнитель назначен" : "Исполнитель снят");
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, "Ошибка")),
  });

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-dashed border-indigo-300 text-indigo-600 hover:bg-indigo-50 transition-colors"
      >
        <UserCheck size={13} />
        {order.executor
          ? `Исполнитель: ${order.executor.username}`
          : "Назначить исполнителя"}
      </button>
    );
  }

  return (
    <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-3 flex items-center gap-2">
      <select
        value={executorId}
        onChange={(e) => setExecutorId(e.target.value)}
        className={inputCls + " flex-1"}
      >
        <option value="">— без исполнителя —</option>
        {executors.map((u) => (
          <option key={u.id} value={u.id}>
            {u.username} —{" "}
            {(u.activeOrdersCount ?? 0) === 0
              ? "свободен"
              : `${u.activeOrdersCount} в работе`}
            {u.rateBasisPoints === null
              ? " · ставка не назначена"
              : ` · ${(u.rateBasisPoints / 100).toFixed(2)}%`}
          </option>
        ))}
      </select>
      <button
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
        className="px-3 py-1.5 bg-indigo-600 text-white text-sm rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        {mutation.isPending ? "…" : "Назначить"}
      </button>
      <button
        onClick={() => setOpen(false)}
        className="p-1.5 text-gray-400 hover:text-gray-600"
      >
        <X size={14} />
      </button>
    </div>
  );
}

interface Props {
  orderId: string;
  onDeleted: () => void;
}

export function OrderDetail({ orderId, onDeleted }: Props) {
  const { user } = useAuth();
  // Менеджер по оформлению управляет заказами как админ (и видит суммы заказа).
  const isAdmin = user?.role === "ADMIN" || user?.role === "ORDER_MANAGER";
  // Текст клиенту, который не удалось скопировать: показываем окном.
  const [fallback, setFallback] = useState<{ text: string; title: string } | null>(null);
  // Разбивку прибыли владельца (расчёт с партнёром) видит только сам владелец.
  const isOwner = user?.role === "ADMIN";

  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<UpdateOrderDto>({});

  const {
    data: order,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => ordersApi.getById(orderId),
  });

  /*
   * Макеты заказа — тот же запрос, что в блоке согласований (ключ общий,
   * react-query отдаёт один ответ обоим).
   *
   * Нужны здесь для одного: кнопка «Отправить исполнителю» должна быть
   * закрыта, пока не согласована каждая позиция, и причина должна стоять
   * рядом с кнопкой. Сервер откажет и сам, но узнавать об этом из
   * всплывающей ошибки после нажатия — значит узнавать позже, чем нужно.
   */
  const { data: orderApprovals = [] } = useQuery({
    queryKey: ["approvals", orderId],
    queryFn: () => approvalsApi.list(orderId),
    enabled: isAdmin && order?.productCategory === "TSHIRT",
  });

  // Ставка партнёра для разбивки в карточке (только для футболок у админа).
  const { data: partnerSettings } = useQuery({
    queryKey: ["partner-settings"],
    queryFn: partnerSettingsApi.get,
    enabled: isOwner && order?.productCategory === "TSHIRT",
    staleTime: 60_000,
  });

  const [showDispatchModal, setShowDispatchModal] = useState(false);

  const tshirtPayout = useMemo(() => {
    const items = order?.tshirtItems;
    if (!partnerSettings || !items?.length) return null;
    const qty = items.reduce((s, i) => s + i.quantity, 0);
    const s = computeSettlement(items, partnerSettings.partnerRateBasisPoints);
    const totalKopecks = Math.round(s.reward * 100);
    const mode = qty > 0 && totalKopecks % qty === 0 ? 'per_unit' as const : 'order_total' as const;
    const totalPayoutRub = Math.round(s.reward);
    const unitPayoutRub = mode === 'per_unit' ? Math.round(s.reward / qty) : null;
    return { quantity: qty, totalPayoutRub, unitPayoutRub, mode };
  }, [order?.tshirtItems, partnerSettings]);

  // Отправлять исполнителю можно любой заказ, где есть что печатать: как
  // структурные футболки, так и работы, записанные свободной позицией
  // (двухсторонний принт, печать на изделии заказчика и т.п.). Раньше окно
  // отправки открывалось только при наличии tshirtPayout (а он считался
  // ТОЛЬКО из tshirtItems), поэтому заказ из одних свободных позиций отправить
  // было нельзя — кнопка «молчала».
  const canDispatch =
    (order?.tshirtItems?.length ?? 0) > 0 || (order?.items?.length ?? 0) > 0;
  // У свободных позиций точную выплату партнёру фронт не считает (нет
  // термопереноса в данных) — авторитетную сумму собирает сервер в сообщение
  // Telegram. Поэтому в окне для них показываем «по составу», а не число.
  const hasFreePositions = (order?.items?.length ?? 0) > 0;

  /*
    Недобор фотографий: обещано больше, чем доехало до сервера.

    Одно из двух, что красит окно заказа целиком. Строка об этом есть и
    в примечании, но её пролистывали — и заказ уезжал в печать неполным.
  */
  const shortfall = order ? photosShortfall(order) : null;

  const photosCollectedMutation = useMutation({
    mutationFn: () => ordersApi.markPhotosCollected(orderId),
    onSuccess: (updated) => {
      qc.setQueryData(["order", orderId], updated);
      qc.invalidateQueries({ queryKey: ["orders"] });
      toast.success("Отметили: фотографии собраны");
    },
    onError: () => toast.error("Не удалось снять отметку о недоборе"),
  });

  const updateMutation = useMutation({
    mutationFn: (dto: UpdateOrderDto) => ordersApi.update(orderId, dto),
    onSuccess: (updated) => {
      qc.setQueryData(["order", orderId], updated);
      qc.invalidateQueries({ queryKey: ["orders"] });
      // Тот же заказ виден и в списке отправлений маркетплейса:
      // этап там считается по заказу CRM, и без этой строки список
      // показывал старый этап до перезагрузки страницы.
      qc.invalidateQueries({ queryKey: ["ozon-orders"] });
      // «Можно ли создавать отправление» считает сервер по оплате и статусу:
      // после «Оплачено полностью» блок доставки должен перечитать его сразу.
      qc.invalidateQueries({ queryKey: ["ozon-delivery", orderId] });
      setEditing(false);
      toast.success("Заявка обновлена");
    },
    onError: () => toast.error("Ошибка обновления"),
  });

  const toggleUrgent = () => {
    if (!order) return;
    updateMutation.mutate({ isUrgent: !order.isUrgent });
  };

  const uploadPhotoMutation = useMutation({
    mutationFn: (files: File[]) =>
      ordersApi.uploadTechSpecPhotos(orderId, files),
    onSuccess: (updated) => {
      qc.setQueryData(["order", orderId], updated);
      qc.invalidateQueries({ queryKey: ["orders"] });
      // Тот же заказ виден и в списке отправлений маркетплейса:
      // этап там считается по заказу CRM, и без этой строки список
      // показывал старый этап до перезагрузки страницы.
      qc.invalidateQueries({ queryKey: ["ozon-orders"] });
      toast.success("ТЗ-файлы прикреплены");
    },
    onError: (error: unknown) =>
      toast.error(getErrorMessage(error, "Не удалось загрузить ТЗ-файлы")),
  });

  const sendTshirtTelegramMutation = useMutation({
    mutationFn: () => ordersApi.sendTshirtTelegram(orderId),
    onSuccess: (updated) => {
      qc.setQueryData(["order", orderId], updated);
      qc.invalidateQueries({ queryKey: ["orders"] });
      // Тот же заказ виден и в списке отправлений маркетплейса:
      // этап там считается по заказу CRM, и без этой строки список
      // показывал старый этап до перезагрузки страницы.
      qc.invalidateQueries({ queryKey: ["ozon-orders"] });
      if (updated.partnerSyncStatus === "SENT") {
        toast.success("ТЗ отправлено в Telegram");
      } else {
        toast.error(updated.partnerSyncError ?? "Не удалось отправить ТЗ");
      }
    },
    onError: (error: unknown) =>
      toast.error(getErrorMessage(error, "Ошибка отправки в Telegram")),
  });

  const handleViewPhoto = async (index = 0) => {
    try {
      const blob = await ordersApi.getTechSpecPhoto(orderId, index);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(getErrorMessage(error, "Не удалось открыть ТЗ-файл"));
    }
  };

  // Подсветка зоны, когда над ней тащат файл.
  const [techDragOver, setTechDragOver] = useState(false);

  /*
   * Приём файлов, перетащенных мышкой в зону ТЗ.
   *
   * Тот же обработчик, что у выбора через кнопку: фильтруем по типу
   * (картинка/PDF), пустой набор игнорируем. Раньше файл можно было
   * только выбрать кликом — теперь ещё и бросить на область.
   */
  const acceptTechFiles = (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []).filter(
      (f) => f.type.startsWith('image/') || f.type === 'application/pdf',
    );
    if (files.length > 0) uploadPhotoMutation.mutate(files);
  };

  /**
   * Ярлык отправления Ozon.
   *
   * Скачивается файлом, а не открывается в новой вкладке: запрос идёт
   * с токеном, и голая ссылка без него вернула бы 401. Печатают его
   * из просмотрщика PDF, как и любой другой ярлык.
   */
  /*
   * «В чат клиента»: текст ложится в поле ввода Telegram, не уходя клиенту.
   *
   * Кладёт его живой аккаунт (контейнер greeter) — тот же, что пишет
   * первое сообщение. Черновик Telegram синхронизируется между
   * устройствами, поэтому менеджер видит готовый текст и на телефоне.
   */
  const draftMutation = useMutation({
    mutationFn: (text: string) => ordersApi.requestTelegramDraft(orderId, text),
    onSuccess: () =>
      toast.success(
        "Текст кладётся в чат клиента — откройте Telegram и нажмите «Отправить»",
      ),
    onError: (error) =>
      toast.error(getErrorMessage(error, "Не удалось положить текст в чат")),
  });

  const [ozonLabelLoading, setOzonLabelLoading] = useState(false);
  const handleOzonLabel = async () => {
    if (!order?.marketplaceAccountId || !order.marketplacePostingNumber) return;
    setOzonLabelLoading(true);
    try {
      const blob = await ozonOrdersApi.label(
        order.marketplaceAccountId,
        order.marketplacePostingNumber,
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ozon-${order.marketplacePostingNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      // Ярлык готов не сразу: до сборки отправления площадка отвечает
      // ошибкой, и её текст полезнее нашего «не получилось».
      toast.error(getErrorMessage(error, "Ozon не отдал ярлык"));
    } finally {
      setOzonLabelLoading(false);
    }
  };

  const [stickerLoading, setStickerLoading] = useState(false);
  const handlePrintSticker = async () => {
    try {
      setStickerLoading(true);
      const blob = await ordersApi.getStickerPdf(orderId);
      // Открываем PDF в новой вкладке — оттуда удобно отправить на печать.
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(getErrorMessage(error, "Не удалось сформировать стикер"));
    } finally {
      setStickerLoading(false);
    }
  };

  /*
   * Удаление с причиной.
   *
   * Заявка исчезает насовсем, а причина остаётся: по ней потом видно,
   * почему заявки с сайта не доходят до заказа. Сервер без причины
   * откажет — окно спрашивает её до запроса, чтобы человек не узнавал
   * об этом из ошибки.
   */
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: (reason: string) => ordersApi.delete(orderId, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
      // Тот же заказ виден и в списке отправлений маркетплейса:
      // этап там считается по заказу CRM, и без этой строки список
      // показывал старый этап до перезагрузки страницы.
      qc.invalidateQueries({ queryKey: ["ozon-orders"] });
      toast.success("Заявка удалена");
      setDeleteOpen(false);
      onDeleted();
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, "Ошибка удаления")),
  });

  const startEdit = () => {
    if (!order) return;
    // Если Telegram — вернуть @username из https://t.me/username
    const urlComm =
      order.communicationPlatform === "TELEGRAM" &&
      order.urlCommunication.startsWith("https://t.me/")
        ? "@" + order.urlCommunication.replace("https://t.me/", "")
        : order.urlCommunication;
    setForm({
      sourceOrder: order.sourceOrder,
      communicationPlatform: order.communicationPlatform,
      urlCommunication: urlComm,
      deliveryMethod: order.deliveryMethod,
      deliveryCost: order.deliveryCost,
      designDevelopmentCost: order.designDevelopmentCost ?? 0,
      discountAmount: order.discountAmount ?? 0,
      isUrgent: order.isUrgent ?? false,
      urgencyFee: order.urgencyFee ?? 0,
      prepaidAmount: order.prepaidAmount ?? null,
      note: order.note,
      marketplaceOrderNumber: order.marketplaceOrderNumber ?? '',
    });
    setEditing(true);
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <div
          role="status"
          aria-label="Загрузка заявки"
          className="animate-spin rounded-full h-8 w-8 border-b-2 border-amber-500"
        />
      </div>
    );
  }

  if (!order) return null;

  // Ссылка на фотографии клиента: у новых заказов полем, у заведённых
  // раньше — строкой в примечании (колонка появилась позже).
  // Скачиваться архив должен под номером заказа: по нему печатник его
  // и ищет в «Загрузках».
  const archiveUrl = (() => {
    const url = photosArchiveUrl(order);
    return url ? archiveUrlNamedBy(url, archiveTitle(order)) : null;
  })();

  const techSpecPaths =
    order.techSpecPhotoPaths && order.techSpecPhotoPaths.length > 0
      ? order.techSpecPhotoPaths
      : order.techSpecPhotoPath
        ? [order.techSpecPhotoPath]
        : [];
  const hasTechSpecFiles = techSpecPaths.length > 0;
  /*
   * Что держит отправку исполнителю.
   *
   * Правило то же, что на сервере (utils/approval-coverage.ts): по каждой
   * позиции собранный лист и ТЗ-файлов не меньше, чем позиций. Печатник
   * берёт из задания ровно то, что в нём есть, и одного файла на три
   * разных размера ему не хватит.
   */
  const dispatchHold = dispatchBlockers({
    coverage: approvalCoverage(order.tshirtItems ?? [], orderApprovals),
    techSpecCount: techSpecPaths.length,
  });
  /*
   * Заказ с площадки — другой проект внутри CRM.
   *
   * Деньги, доставку и переписку ведёт Ozon, печать — партнёр по своей
   * схеме. Всё это в карточке такого заказа не просто лишнее: показанная
   * «сумма заказа» без выручки и «срочность», которой площадка не знает,
   * заставляют читать карточку и каждый раз вспоминать, что эти поля тут
   * ничего не значат. Поэтому они не прячутся «до лучших времён», а не
   * показываются вовсе.
   */
  const marketplace = order.isMarketplacePrint ?? false;

  return (
    <div className="space-y-6">
      {/*
        Недобор фотографий — первым, до всего остального.

        Окно уже красное целиком (см. tone у Modal), но цвет сам по себе
        не говорит, чего именно не хватает. Здесь — числа и единственное
        действие, которое закрывает вопрос, когда хвост пришёл мимо
        сайта: в переписке или ссылкой на облако. Сервер такого не видит
        никогда, поэтому последнее слово за человеком.
      */}
      {shortfall && (
        <div className="rounded-xl border-2 border-red-300 bg-red-100 p-4">
          <p className="text-base font-bold text-red-900">
            Фотографий доехало меньше, чем в заказе
          </p>
          <p className="mt-1 text-sm text-red-800">
            На сервере {shortfall.arrived} из {shortfall.expected} — не хватает{" "}
            <span className="font-semibold">
              {shortfall.missing} {pluralPhotos(shortfall.missing)}
            </span>
            . Запросите у клиента остальные до печати.
          </p>
          {isAdmin && (
            <button
              onClick={() => photosCollectedMutation.mutate()}
              disabled={photosCollectedMutation.isPending}
              className="mt-3 rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
            >
              {photosCollectedMutation.isPending
                ? "Отмечаем…"
                : "Фотографии собраны"}
            </button>
          )}
        </div>
      )}

      {/*
        Шапка карточки.

        Номер и кнопки стояли в одной строке через justify-between. В окне
        заказа места мало, и строка расползалась: номер ломался посередине
        («#20260917-» и ниже «139»), значки статуса вставали друг под друга,
        а «Удалить» уезжало за край.

        Теперь это всегда два ряда: имя заказа со значками и действия под ним.
        Ставить их рядом на широком экране незачем — окно заказа шире 896px
        не становится, и пять кнопок с номером в одну строку там всё равно
        не помещаются. Один и тот же порядок на телефоне и на ПК читается
        привычнее, чем два разных.
      */}
      {/*
        Цвет этапа заходит в карточку той же полосой, что и в списке:
        человек открывает заказ после списка, и если снаружи он был
        янтарным, а внутри никаким, связь теряется. Источник цвета общий —
        statusStripe, та же функция, что красит строку.
      */}
      <div className={`flex flex-col gap-3 border-l-[3px] pl-3 ${statusStripe(shownStatus(order))}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {/* Заказ с площадки называется её номером: именно он открыт
                в кабинете Ozon и стоит на листе согласования у покупателя.
                Внутренний номер остаётся рядом — на нём зарплата, задачи
                и отчёты, и искать заказ по нему тоже должны уметь. */}
            {/* Номер — одно слово: перенос внутри него превращает его
                в два огрызка, по которым заказ не опознать. */}
            <span className="text-2xl font-bold text-gray-900 whitespace-nowrap leading-tight">
              #{displayOrderNumber(order)}
            </span>
            {marketplaceNumber(order) && (
              <span className="flex items-center gap-2 text-xs text-gray-400">
                <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-600">
                  {SOURCE_ORDER_LABELS[order.sourceOrder] ?? 'Маркетплейс'}
                </span>
                <span className="font-mono">в CRM #{order.numberOrder}</span>
              </span>
            )}
            <StatusBadge
              status={order.status}
              productCategory={order.productCategory} deliveryMethod={order.deliveryMethod}
              marketplacePrint={order.isMarketplacePrint ?? false}
            />
            {/* Дедлайн — для фото, срочность — для любого незакрытого заказа */}
            {(() => {
              if (isHandedOff(order)) return null;
              const tracked = tracksDeadline(order);
              const dl = tracked
                ? getDeadlineInfo(order.deadline, order.createdAt)
                : null;
              return (
                <>
                  {dl?.label && (
                    <span
                      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${dl.badgeClass}`}
                    >
                      <Clock size={10} /> {dl.label}
                    </span>
                  )}
                  {order.isUrgent && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-xs font-semibold border border-red-300 motion-safe:animate-pulse">
                      <Flame size={11} aria-hidden="true" /> Срочно
                    </span>
                  )}
                  {/* Сколько человек ждёт ответа на заявку. Исчезает,
                      как только заявку приняли в работу. */}
                  <WaitingBadge order={order} size="md" />
                  {(() => {
                    const stalled = getStalledDays(order);
                    return stalled === null ? null : (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold border border-red-200"
                        title="Статус не менялся — заказ стоит без движения"
                      >
                        <AlarmClock size={11} aria-hidden="true" /> Завис{" "}
                        {stalled} дн.
                      </span>
                    );
                  })()}
                </>
              );
            })()}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Кнопка Срочно — только для незакрытых заказов. У заказа
              с площадки срочности нет: срок отгрузки ставит Ozon. */}
          {!marketplace &&
            !isHandedOff(order) && (
            <button
              onClick={toggleUrgent}
              disabled={updateMutation.isPending}
              className={`${actionBtn} focus-visible:ring-red-500 ${
                order.isUrgent
                  ? "border-red-500 bg-red-500 text-white hover:bg-red-600"
                  : "border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
              }`}
            >
              <Flame size={13} aria-hidden="true" />
              {order.isUrgent ? "Снять срочность" : "Срочно"}
            </button>
          )}
          {/* «Печать PDF» (наклейка на пакет) убрана 26.11.2026 по просьбе
              владельца. Этикетка Ozon печатается из блока «Доставка Ozon». */}
          {isAdmin && (
            <>
              {/* Копирование текста клиенту: подтверждение при NEW, сообщение
                  готовности при READY. Оба собирает buildClientMessage — одна
                  цепочка на оба сообщения, чтобы состав, суммы и реквизиты
                  не разъезжались между ними. */}
              {(() => {
                // Переписки с покупателем на Ozon у нас нет: подтверждение
                // и готовность отправляет площадка, а не мы.
                if (marketplace) return null;
                // «Обратился» здесь наравне с «Новым»: подтверждение готовят
                // сразу, как заявка пришла, — чтобы к ответу клиента текст
                // уже лежал в чате.
                // Холст на согласовании: клиент одобрил макет — следом как
                // раз идёт подтверждение с суммой, кнопка ещё нужна.
                const isNew =
                  order.status === "NEW" ||
                  order.status === "LEAD" ||
                  (order.productCategory === "CANVAS" &&
                    order.status === "APPROVAL_SENT");
                const isReady = order.status === "READY";
                if (!isNew && !isReady) return null;
                /*
                  Текст собирает сервер и отдаёт по запросу. Раньше его
                  собирал браузер, и поэтому счёт нельзя было отправить
                  без открытой карточки: автомату негде было взять текст.
                  Теперь источник один — и у кнопки, и у автоотправки
                  после ответа «да».
                */
                const kind = isNew ? "CONFIRMATION" : "READY";
                const loadText = () =>
                  ordersApi.getClientMessage(orderId, kind);
                // Короткая подпись: «Скопировать сообщение готовности» — треть
                // ширины окна на телефоне, и ряд кнопок из-за неё ломался.
                // Что именно копируется, договаривает подсказка при наведении.
                const label = isNew ? "Подтверждение" : "Готовность";
                const hint = isNew
                  ? "Скопировать подтверждение заказа для клиента"
                  : "Скопировать сообщение о готовности для клиента";
                const copyText = () => {
                  // Копируем «обещанием» текста, прямо в нажатии: на iPhone
                  // право на буфер живёт только внутри жеста, и прежнее
                  // «сначала загрузить, потом копировать» на телефоне
                  // не работало (25.11.2026). Не вышло — окно с текстом.
                  void copyPendingText(loadText)
                    .catch(() => false)
                    .then((ok) => {
                    if (!ok) {
                      void loadText()
                        .then((text) =>
                          setFallback({ text, title: isNew ? "Подтверждение для клиента" : "Готовность для клиента" }),
                        )
                        .catch(() => toast.error("Не удалось получить текст — откройте заказ ещё раз"));
                      return;
                    }
                    toast.success("Текст скопирован!");
                    // Предупреждение о непроставленной предоплате — менеджеру
                    // и только здесь: в сообщении клиенту стоит ориентир 50%,
                    // обещанный при оформлении, и служебным репликам там
                    // не место.
                    if (isReady && prepaymentNeedsAttention(order)) {
                      toast("Предоплата не записана — проверьте поступление", {
                        icon: "⚠️",
                      });
                    }
                  });
                };
                return (
                  <>
                    <button
                      onClick={copyText}
                      title={hint}
                      className={`${actionBtn} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-500`}
                    >
                      <Copy size={13} aria-hidden="true" /> {label}
                    </button>
                    {/* Тот же текст, но не в буфер, а прямо в поле ввода
                        чата клиента. Отправляет человек сам, когда клиент
                        ответил: три действия (скопировать → переключиться
                        → вставить) превращаются в одно нажатие «Отправить». */}
                    {order.communicationPlatform === "TELEGRAM" && (
                      <button
                        onClick={() => {
                          void loadText()
                            .then((text) => draftMutation.mutate(text))
                            .catch(() =>
                              toast.error("Не удалось собрать текст"),
                            );
                        }}
                        disabled={draftMutation.isPending}
                        title="Положить этот текст в поле ввода чата клиента, не отправляя"
                        className={`${actionBtn} border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 focus-visible:ring-sky-500`}
                      >
                        <Send size={13} aria-hidden="true" />
                        {draftMutation.isPending ? "Кладу…" : "В чат клиента"}
                      </button>
                    )}
                  </>
                );
              })()}
              {/* Срочный заказ: спросить клиента, как он его заберёт. */}
              {!marketplace && (
                <UrgentDeliveryButton
                  order={order}
                  className={`${actionBtn} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-500`}
                />
              )}
              {/* Ярлык площадки: тот самый, который клеят на посылку.
                  Печатаем его, а не свой стикер, — по нему посылку
                  принимает Ozon, и второй наклейки на коробке быть не должно. */}
              {marketplace &&
                order.marketplaceAccountId &&
                order.marketplacePostingNumber && (
                  <button
                    onClick={() => void handleOzonLabel()}
                    disabled={ozonLabelLoading}
                    className={`${actionBtn} border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 focus-visible:ring-indigo-500`}
                  >
                    <Printer size={13} aria-hidden="true" />
                    {ozonLabelLoading ? "Готовим…" : "Стикер Ozon (PDF)"}
                  </button>
                )}
              {/* Наш стикер на пакет — только у своих заказов. */}
              {order.productCategory === "TSHIRT" && !marketplace && (
                <button
                  onClick={handlePrintSticker}
                  disabled={stickerLoading}
                  className={`${actionBtn} border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 focus-visible:ring-indigo-500`}
                >
                  <Printer size={13} aria-hidden="true" />
                  {stickerLoading ? "Готовим…" : "Стикер (PDF)"}
                </button>
              )}
              {!editing && (
                <button
                  onClick={startEdit}
                  className={`${actionBtn} border-gray-200 bg-gray-100 text-gray-600 hover:bg-gray-200 focus-visible:ring-gray-400`}
                >
                  <Pencil size={13} aria-hidden="true" /> Изменить
                </button>
              )}
              {isOwner && <button
                onClick={() => setDeleteOpen(true)}
                disabled={deleteMutation.isPending}
                className={`${actionBtn} border-red-200 bg-red-50 text-red-600 hover:bg-red-100 focus-visible:ring-red-400`}
              >
                <Trash2 size={13} aria-hidden="true" /> Удалить
              </button>}
            </>
          )}
        </div>
      </div>

      {fallback && (
        <ClientTextFallback text={fallback.text} title={fallback.title} onClose={() => setFallback(null)} />
      )}

      {deleteOpen && (
        <DeleteOrderModal
          orderNumber={displayOrderNumber(order)}
          isPending={deleteMutation.isPending}
          onConfirm={(reason) => deleteMutation.mutate(reason)}
          onCancel={() => setDeleteOpen(false)}
        />
      )}

      {/* Status flow */}
      <div className="bg-gray-50 rounded-xl p-4 space-y-3">
        <p className="text-xs font-medium text-gray-500">Прогресс статуса</p>
        <StatusStepper order={order} />
        {/* Дата оплаты: показываем честно, что её нет, и даём указать (D1). */}
        <PaidAtBlock order={order} />
        {/* Внешние продукты печатает подрядчик — своего исполнителя на них не назначаем. */}
        {isAdmin && order.productCategory === "PHOTO" && (
          <AssignPanel
            order={order}
            onAssigned={(updated) => {
              qc.setQueryData(["order", orderId], updated);
              refetch();
            }}
          />
        )}
      </div>

      {/* Задание подрядчику по холстам: текст + файлы в личку Telegram. */}
      {isAdmin && order.productCategory === "CANVAS" && (
        <PrinterTaskBlock orderId={order.id} />
      )}

      {/* ТЗ исполнителю-партнёру — только TSHIRT-заказы, только админ */}
      {/* Заработок по фотозаказу — то же, что по футболкам и холстам:
          оборот сам по себе ничего не говорит, пока из него не вычтены
          бумага и зарплата исполнителя. */}
      {isAdmin &&
        order.productCategory === "PHOTO" &&
        partnerSettings &&
        (order.items?.length ?? 0) > 0 && (
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-3">
            <p className="text-xs font-medium text-gray-500">
              Себестоимость и заработок
            </p>
            {(() => {
              const paper = computePaperUsage(
                order.items ?? [],
                partnerSettings.photoBoxCost,
                partnerSettings.photoSheetsPerBox,
              );
              const photoRevenue = (order.items ?? []).reduce(
                (sum, i) => sum + (i.pricePosition ?? 0),
                0,
              );
              const designRub = order.designDevelopmentCost ?? 0;
              const salary = (order.accruals ?? []).reduce(
                (sum, a) => sum + (a.salaryAmount ?? 0),
                0,
              );
              // Доставка не транзит: клиенту называем одно, перевозчику платим
              // меньше — разница тоже заработок.
              const charged = order.deliveryCost ?? 0;
              const carrier =
                charged > 0
                  ? order.deliveryMethod === "YANDEX_PVZ"
                    ? partnerSettings.deliveryCostYandexPvz
                    : order.deliveryMethod === "OZON_PVZ"
                      ? partnerSettings.deliveryCostOzonPvz
                      : 0
                  : 0;
              const deliveryProfit = charged - carrier;
              // Скидку клиенту вычитаем здесь же: она уменьшила чек, а
              // зарплата уже посчитана от суммы со скидкой — значит остаток
              // скидки лежит на мне.
              const discountRub = order.discountAmount ?? 0;
              const profit =
                photoRevenue +
                designRub -
                paper.cost -
                salary +
                deliveryProfit -
                discountRub;
              const money = (v: number) => `${v.toLocaleString("ru-RU")} ₽`;
              const Row = ({
                l,
                v,
                strong,
              }: {
                l: string;
                v: string;
                strong?: boolean;
              }) => (
                <div
                  className={`flex justify-between ${strong ? "font-semibold text-gray-900" : "text-gray-500"}`}
                >
                  <span>{l}</span>
                  <span className="tabular-nums">{v}</span>
                </div>
              );
              return (
                <div className="rounded-lg bg-white border border-gray-200 p-3 text-sm space-y-1">
                  <Row l="Сумма фото" v={money(photoRevenue)} />
                  {designRub > 0 && (
                    <Row l="+ Разработка дизайна" v={money(designRub)} />
                  )}
                  {discountRub > 0 && (
                    <Row l="Скидка клиенту" v={`− ${money(discountRub)}`} />
                  )}
                  <Row
                    l={`Бумага (${paper.sheets} ${paper.sheets === 1 ? "лист" : "листов"})`}
                    v={`− ${money(paper.cost)}`}
                  />
                  {salary > 0 ? (
                    <Row l="Зарплата исполнителя" v={`− ${money(salary)}`} />
                  ) : (
                    <Row l="Зарплата исполнителя" v="начислится при отправке" />
                  )}
                  {charged > 0 && (
                    <Row
                      l={`Доставка (взял ${money(charged)}, отдал ${money(carrier)})`}
                      v={`+ ${money(deliveryProfit)}`}
                    />
                  )}
                  <div className="pt-1.5 mt-1 border-t border-gray-100">
                    <Row l="Моя прибыль" v={money(profit)} strong />
                  </div>
                  <p className="text-[11px] text-gray-400 pt-1">
                    Бумага считается по формату: 10×15 — лист, Polaroid, Instax
                    и 7,5×10 — половина, 4×4 — шестая часть. Цена листа — из
                    настроек ({partnerSettings.photoBoxCost} ₽ за{" "}
                    {partnerSettings.photoSheetsPerBox} шт).
                  </p>
                </div>
              );
            })()}
          </div>
        )}

      {/*
        Какой макет печатаем — выше согласования и выше всего остального.

        «ПАПА» кириллицей и «papa» латиницей — разные принты с одинаково
        выглядящими кодами. Ответ на этот вопрос приходилось вычитывать
        из примечания, среди номеров и артикулов; теперь он стоит там,
        где взгляд и так останавливается первым.
      */}
      {isAdmin && isMarketplaceTshirt(order) && (
        <MarketplacePrintStrip order={order} />
      )}

      {/* Согласование макета с клиентом. Стоит перед блоком отправки
          исполнителю намеренно: это предыдущий шаг процесса — сначала клиент
          подтверждает макет, потом заказ уходит в печать. */}
      {isAdmin && order.productCategory === "TSHIRT" && (
        <ApprovalsBlock
          orderId={order.id}
          orderNumber={displayOrderNumber(order)}
          tshirtItems={order.tshirtItems ?? []}
          communicationPlatform={order.communicationPlatform}
          communicationUrl={order.urlCommunication}
          marketplace={order.isMarketplacePrint ?? false}
          clientTelegram={order.clientTelegram}
        />
      )}

      {isAdmin && order.productCategory === "TSHIRT" && (
        /*
          Блок передачи исполнителю занимал треть экрана: крупная зона
          перетаскивания с длинной подсказкой, статус и подпись шли друг под
          другом. Смотрят в него раз на заказ, а место он отнимал всегда —
          поэтому отступы и подсказка сжаты, а кнопка с числом файлов стоят
          в одну строку.
        */
        <div
          className={`rounded-xl border p-3 space-y-2 ${
            order.partnerSyncStatus === "SENT"
              ? "bg-emerald-50 border-emerald-200"
              : order.partnerSyncStatus === "FAILED"
                ? "bg-red-50 border-red-200"
                : "bg-gray-50 border-gray-200"
          }`}
        >
          <p className="text-xs font-medium text-gray-500">
            {marketplace
              ? 'Задание исполнителю'
              : 'Исполнитель-партнёр (печать футболок)'}
          </p>

          {/* Разбивка расчёта с партнёром — сколько он зарабатывает и моя
              прибыль. У заказа с площадки её нет: деньги считает площадка,
              и своя «прибыль» здесь всегда уходила бы в минус. Остаются
              ТЗ-файлы и отправка исполнителю — работа, которая есть. */}
          {partnerSettings &&
            !marketplace &&
            (order.tshirtItems?.length ?? 0) > 0 &&
            (() => {
              const s = computeSettlement(
                order.tshirtItems ?? [],
                partnerSettings.partnerRateBasisPoints,
              );
              // Партнёр делит только печать футболок. Разработка дизайна и
              // свободные позиции (кружки, баннеры, доп. услуги) — полностью
              // ваши: они в чеке клиента, но в делёж с партнёром не входят.
              // Без них «Моя прибыль» была занижена ровно на эти суммы.
              const designRub = order.designDevelopmentCost ?? 0;
              const extraRub = (order.items ?? []).reduce(
                (sum, i) => sum + (i.pricePosition ?? 0),
                0,
              );
              const ownerTotal = s.ownerProfit + designRub + extraRub;
              const money = (v: number) => `${v.toLocaleString("ru-RU")} ₽`;
              const Row = ({
                l,
                v,
                strong,
              }: {
                l: string;
                v: string;
                strong?: boolean;
              }) => (
                <div
                  className={`flex justify-between ${strong ? "font-semibold text-gray-900" : "text-gray-500"}`}
                >
                  <span>{l}</span>
                  <span className="tabular-nums">{v}</span>
                </div>
              );
              return (
                <div className="rounded-lg bg-white border border-gray-200 p-3 text-sm space-y-1">
                  <Row l="Сумма футболок" v={money(s.tshirtRevenue)} />
                  <Row
                    l="Материалы (термо + футболка)"
                    v={money(s.materials)}
                  />
                  <Row l="Делимая маржа" v={money(s.margin)} />
                  <Row
                    l={`Заработок партнёра (${partnerSettings.partnerRateBasisPoints / 100}%)`}
                    v={money(s.partnerProfit)}
                  />
                  <Row
                    l={`Плачу ${partnerSettings.partnerName}`}
                    v={money(s.reward)}
                    strong
                  />

                  <div className="pt-1.5 mt-1 border-t border-gray-100 space-y-1">
                    <Row l="Прибыль с футболок" v={money(s.ownerProfit)} />
                    {designRub > 0 && (
                      <Row l="+ Разработка дизайна" v={money(designRub)} />
                    )}
                    {extraRub > 0 && (
                      <Row l="+ Доп. позиции" v={money(extraRub)} />
                    )}
                    <Row l="Моя прибыль" v={money(ownerTotal)} strong />
                  </div>

                  <p className="text-[11px] text-gray-400 pt-1">
                    Расход «Вознаграждение партнёру» на {money(s.reward)}{" "}
                    создаётся при статусе «Оплачен». Доставка сюда не входит —
                    она транзитная.
                  </p>
                </div>
              );
            })()}

          {/* ТЗ-файлы (согласованный макет и уточнения).
              Зона принимает файл и кликом по кнопке, и перетаскиванием мышкой. */}
          <div
            onDragOver={(e) => { e.preventDefault(); setTechDragOver(true); }}
            onDragLeave={(e) => { e.preventDefault(); setTechDragOver(false); }}
            onDrop={(e) => {
              e.preventDefault();
              setTechDragOver(false);
              acceptTechFiles(e.dataTransfer.files);
            }}
            className={`rounded-lg border border-dashed p-2 transition-colors ${
              techDragOver
                ? 'border-indigo-500 bg-indigo-50'
                : 'border-gray-200 bg-gray-50/40'
            }`}
          >
          {/* Подсказка про перетаскивание — только когда файл уже тащат:
              в покое она занимала строку, объясняя очевидное. */}
          {techDragOver && (
            <p className="mb-1.5 text-xs text-indigo-600">
              Отпустите — файл прикрепится
            </p>
          )}
          <div className="flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer transition-colors">
              <Paperclip size={13} aria-hidden="true" />
              {hasTechSpecFiles ? "Заменить ТЗ-файлы" : "Прикрепить ТЗ-файлы"}
              <input
                type="file"
                accept="image/*,application/pdf"
                multiple
                className="hidden"
                disabled={uploadPhotoMutation.isPending}
                onChange={(e) => {
                  acceptTechFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
            {hasTechSpecFiles && (
              <div className="flex items-center gap-2 flex-wrap text-xs">
                <span className="text-gray-500">
                  Прикреплено: {techSpecPaths.length}
                </span>
                {techSpecPaths.map((path, index) => (
                  <button
                    key={`${path}-${index}`}
                    onClick={() => handleViewPhoto(index)}
                    className="text-indigo-700 underline hover:text-indigo-900"
                  >
                    {techSpecPaths.length === 1
                      ? "Открыть ТЗ"
                      : `Открыть ТЗ ${index + 1}`}
                  </button>
                ))}
              </div>
            )}
            {uploadPhotoMutation.isPending && (
              <span className="text-xs text-gray-500">Загрузка…</span>
            )}
          </div>
          </div>

          {/* Статус Telegram-отправки */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              {order.partnerSyncStatus === "SENT" ? (
                <p className="text-sm font-semibold text-emerald-700">
                  ТЗ отправлено исполнителю в Telegram
                  {order.partnerSyncAt && (
                    <span className="font-normal text-emerald-600">
                      {" "}
                      ({new Date(order.partnerSyncAt).toLocaleString("ru-RU")})
                    </span>
                  )}
                </p>
              ) : order.partnerSyncStatus === "FAILED" ? (
                <>
                  <p className="text-sm font-semibold text-red-700">
                    Ошибка отправки в Telegram
                  </p>
                  {order.partnerSyncError && (
                    <p className="text-xs text-red-600 mt-0.5 break-words">
                      {order.partnerSyncError}
                    </p>
                  )}
                </>
              ) : order.partnerSyncStatus === "PENDING" ? (
                <p className="text-sm font-semibold text-gray-600">
                  Отправляется…
                </p>
              ) : (
                <p className="text-sm text-gray-600">
                  Нажмите «Отправить исполнителю»: CRM проверит ТЗ-файлы,
                  поставит статус «Отправлен» и отправит заказ в Telegram.
                </p>
              )}
              {!hasTechSpecFiles && (
                <p className="text-xs text-gray-400 mt-0.5">
                  Сначала прикрепите ТЗ-файл — без него статус «Отправлен» не
                  поставится.
                </p>
              )}
              {dispatchHold.length > 0 && (
                <ul className="mt-1 space-y-0.5">
                  {dispatchHold.map((reason) => (
                    <li key={reason} className="text-xs text-amber-700">
                      {reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {order.status !== "PAID" && (
              <button
                onClick={() => setShowDispatchModal(true)}
                disabled={
                  sendTshirtTelegramMutation.isPending ||
                  order.partnerSyncStatus === "PENDING" ||
                  dispatchHold.length > 0
                }
                title={
                  dispatchHold.length > 0
                    ? dispatchHold.join('\n')
                    : 'Отправить задание исполнителю'
                }
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <Send size={13} aria-hidden="true" />
                {sendTshirtTelegramMutation.isPending
                  ? "Отправка…"
                  : order.executorSentAt
                    ? "Повторно отправить исполнителю"
                    : "Отправить заказ исполнителю"}
              </button>
            )}
          </div>
          {order.executorSentAt && (
            <GulianSyncBlock orderId={order.id} order={order} />
          )}
        </div>
      )}

      {showDispatchModal && order && canDispatch && (
        <DispatchToExecutorModal
          orderNumber={displayOrderNumber(order)}
          payout={tshirtPayout}
          hasFreePositions={hasFreePositions}
          marketplace={marketplace}
          isResend={order.executorSentAt != null}
          isPending={sendTshirtTelegramMutation.isPending}
          onConfirm={() => { setShowDispatchModal(false); sendTshirtTelegramMutation.mutate(); }}
          onCancel={() => setShowDispatchModal(false)}
        />
      )}

      {/* Details */}
      {isAdmin && editing ? (
        <OrderEditForm
          form={form}
          onChange={setForm}
          onSave={() => updateMutation.mutate(form)}
          onCancel={() => setEditing(false)}
          isPending={updateMutation.isPending}
          productCategory={order.productCategory}
          orderTotal={order.totalOrder ?? 0}
          marketplacePrint={order.isMarketplacePrint ?? false}
          marketplacePostingNumber={order.marketplacePostingNumber}
        />
      ) : (
        // Три колонки на широком экране вместо двух: пары «подпись —
        // значение» короткие, и в двух колонках половина строки оставалась
        // пустой, а карточка от этого росла вниз. На телефоне колонка одна:
        // «Доставка производства (Москва)» в половину ширины не помещается.
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {/* Контакт клиента с действием: Telegram — кликабельный ник (сразу
              в чат), MAX — телефон + «Скопировать номер». */}
          <OrderContact
            orderId={order.id}
            platform={order.communicationPlatform}
            url={order.urlCommunication}
            clientTelegram={order.clientTelegram}
            reviewRequestStatus={order.reviewRequestStatus}
          />
          {/* Постоянный клиент и его отзыв — узнаётся по нику, телефону,
              MAX, Авито или почте из любого прошлого заказа. */}
          {isAdmin && (
            <div className="sm:col-span-2 lg:col-span-3">
              <ClientHistoryBanner orderId={order.id} />
            </div>
          )}
          {/* Приветственное сообщение. Бот шлёт его сам в Telegram; здесь
              менеджер копирует ровно тот же текст и отправляет руками — так
              клиент на MAX получает то же, что клиент на Telegram. */}
          {!marketplace && (
            <div className="sm:col-span-2 lg:col-span-3">
              <GreetingCopyButton orderId={order.id} />
            </div>
          )}
          {/* Строки, которые правятся, открывают правку сами. Кнопка
              «Изменить» стоит в шапке карточки, а эти поля — под списком
              позиций: доскроллив сюда, приходилось искать дорогу обратно
              наверх. Способ получения и сумма доставки меняются чаще всего,
              и они же дальше всего от кнопки. */}
          {/* Откуда заказ взялся. Для заявок сайта это ставит сервер, для
              ручных — сотрудник при создании; видно всем, правит администратор. */}
          <InfoRow
            label="Источник заказа"
            value={SOURCE_ORDER_LABELS[order.sourceOrder] ?? order.sourceOrder}
            onEdit={isAdmin ? startEdit : undefined}
          />
          {/* Заказ из переписки: код из сообщения клиента связывает его
              с рекламным переходом на сайте (SiteCodeField). */}
          {isAdmin && !marketplace && (
            <div className="sm:col-span-2 lg:col-span-3">
              <SiteCodeField order={order} />
            </div>
          )}
          {/* Доставку заказа с площадки ведёт сама площадка: ни способа,
              ни стоимости у нас нет, и показывать «Самовывоз · 0 ₽» —
              значит утверждать неправду. */}
          {!marketplace && (
            <InfoRow
              label="Способ доставки"
              value={DELIVERY_LABELS[order.deliveryMethod]}
              onEdit={isAdmin ? startEdit : undefined}
            />
          )}
          {/* ПВЗ Ozon: пункт, получатель, отправление и этикетка — без кабинета Ozon. */}
          {isAdmin && !marketplace && order.deliveryMethod === "OZON_PVZ" && (
            // Во всю ширину сетки: в узкой колонке поля и цифры обрезались.
            <div className="sm:col-span-2 lg:col-span-3">
              <OzonDeliveryBlock
                orderId={order.id}
                // Внесли доплату, сменили статус или сумму — блок сам
                // перепроверит, можно ли создавать отправление.
                revision={[
                  order.status,
                  order.prepaidAmount ?? "",
                  order.clientPaidAt ?? "",
                  order.totalOrder ?? "",
                ].join("|")}
              />
            </div>
          )}
          {isAdmin && (
            <>
              {!marketplace && (
                <InfoRow
                  label="Доставка"
                  value={`${(order.deliveryCost ?? 0).toLocaleString()} ₽`}
                  onEdit={startEdit}
                />
              )}
              {(order.urgencyFee ?? 0) > 0 && (
                <InfoRow
                  label="Срочность"
                  value={`${(order.urgencyFee ?? 0).toLocaleString()} ₽`}
                  onEdit={startEdit}
                />
              )}
              {(order.discountAmount ?? 0) > 0 && (
                <InfoRow
                  label="Скидка клиенту"
                  value={`− ${(order.discountAmount ?? 0).toLocaleString()} ₽`}
                  onEdit={startEdit}
                />
              )}
              {(order.designDevelopmentCost ?? 0) > 0 && (
                <InfoRow
                  label="Разработка дизайна"
                  value={`${(order.designDevelopmentCost ?? 0).toLocaleString()} ₽`}
                  onEdit={startEdit}
                />
              )}
              {archiveUrl && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <PhotosArchiveButton url={archiveUrl} />
                </div>
              )}
              {order.note && <LeadNoteBlock note={order.note} isAdmin />}
              {order.productCategory === "CANVAS" && (
                <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-cyan-100 bg-cyan-50/50 p-3 grid grid-cols-3 gap-3 text-sm">
                  {(() => {
                    const totals = (order.canvasItems ?? []).reduce(
                      (acc, item) => {
                        acc.revenue += item.pricePosition ?? 0;
                        acc.cost += item.contractorCostPosition ?? 0;
                        acc.profit += item.profitPosition ?? 0;
                        return acc;
                      },
                      { revenue: 0, cost: 0, profit: 0 },
                    );
                    const money = (value: number) =>
                      `${value.toLocaleString("ru-RU")} ₽`;
                    return (
                      <>
                        <div>
                          <p className="text-xs text-gray-500">Холсты клиенту</p>
                          <p className="font-semibold text-gray-900">{money(totals.revenue)}</p>
                        </div>
                        <div>
                          <p className="text-xs text-gray-500">Подрядчик</p>
                          <p className="font-semibold text-gray-900">{money(totals.cost)}</p>
                        </div>
                        <div>
                          <p className="text-xs text-gray-500">Маржа</p>
                          <p className={`font-semibold ${totals.profit >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                            {money(totals.profit)}
                          </p>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
              {/* Оплата: сумма, внесённая предоплата и остаток. Показываем прямо
                  в карточке, чтобы фичу было видно без входа в «Изменить».
                  Остаток считается от реальной предоплаты (см. computePrepayment):
                  при правках заказа он не «уезжает» на 50% от новой суммы. */}
              {(() => {
                // Деньги по заказу с площадки считает она сама: в CRM выручки
                // нет, и «сумма заказа» тут означала бы ноль или чужое число.
                if (marketplace) return null;
                const total = order.totalOrder ?? 0;
                const { prepaid, balanceDue, recorded } = computePrepayment(
                  total,
                  order.prepaidAmount,
                );
                return (
                  <div className="sm:col-span-2 lg:col-span-3 pt-3 border-t border-gray-100">
                    <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-3 space-y-1.5 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-gray-500">Сумма заказа</span>
                        <span className="text-xl font-bold text-gray-900">
                          {total.toLocaleString("ru-RU")} ₽
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-500">
                          {recorded ? "Предоплата внесена" : "Предоплата (ориентир 50%)"}
                        </span>
                        <span className={`font-semibold ${recorded ? "text-emerald-700" : "text-gray-400"}`}>
                          {prepaid.toLocaleString("ru-RU")} ₽
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-500">
                          {balanceDue < 0 ? "К возврату клиенту" : "Остаток к доплате"}
                        </span>
                        <span
                          className={`font-semibold ${
                            balanceDue < 0
                              ? "text-red-600"
                              : balanceDue === 0
                                ? "text-emerald-700"
                                : "text-gray-900"
                          }`}
                        >
                          {balanceDue === 0
                            ? "оплачен полностью"
                            : `${Math.abs(balanceDue).toLocaleString("ru-RU")} ₽`}
                        </span>
                      </div>
                      {!recorded && (
                        /* Заказ готов, а фактическая предоплата не записана —
                           это надо проверить до выдачи. Раньше предупреждение
                           попадало в текст, который копируют клиенту; теперь
                           оно здесь, а клиент получает ориентир 50%, который
                           ему и обещали при оформлении. */
                        order.status === "READY" ? (
                          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-1">
                            Фактическая предоплата не записана. В сообщении клиенту стоит
                            ориентир 50% — {prepaid.toLocaleString("ru-RU")} ₽. Проверьте
                            поступление до выдачи и запишите реальную сумму:
                            «Изменить» → «Клиент внёс предоплату».
                          </p>
                        ) : (
                          <p className="text-xs text-gray-400 pt-1">
                            Нажмите «Изменить» → «Клиент внёс предоплату», чтобы записать
                            реальную сумму. Тогда остаток перестанет пересчитываться на 50%.
                          </p>
                        )
                      )}
                    </div>
                  </div>
                );
              })()}
            </>
          )}
          {!isAdmin && archiveUrl && (
            <div className="sm:col-span-2 lg:col-span-3">
              <PhotosArchiveButton url={archiveUrl} />
            </div>
          )}
          {!isAdmin && order.note && (
            <LeadNoteBlock note={order.note} isAdmin={false} />
          )}
        </div>
      )}

      {/*
        Items — исполнители видят только фото-позиции.

        У заказа с площадки таблицы позиций нет вовсе. Деньги там считает
        маркетплейс, поэтому в ней стояли одни нули, а состав — цвет,
        размер, тираж — целиком выведен из артикула и уже показан полосой
        макета выше. Таблица повторяла известное и прятала за собой то,
        ради чего карточку открывают.
      */}
      {order.productCategory === "TSHIRT" && isAdmin ? (
        isMarketplaceTshirt(order) ? null : order.isFreePrice ? (
          <ItemsTable order={order} />
        ) : (
          <TshirtItemsTable order={order} />
        )
      ) : order.productCategory === "CANVAS" && isAdmin ? (
        <CanvasItemsTable order={order} />
      ) : order.productCategory === "PHOTO" ? (
        <ItemsTable order={order} />
      ) : null}
    </div>
  );
}
