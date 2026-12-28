import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Copy, FolderCheck, FolderOpen, FolderX, Paperclip, Printer, Send, X } from "lucide-react";
import {
  printerTaskApi,
  type CanvasFolder,
  type ContractorDetails,
  type PrinterTask,
  type PrinterTaskChannel,
  type PrinterTaskOverview,
} from "../../api/printerTask";
import {
  contractorMeetsClient,
  contractorTaskText,
  missingForDelivery,
  money,
} from "../../utils/contractor-task";
import { getErrorMessage } from "../../utils/get-error-message";
import { moneySignature } from "../../hooks/useOrderMoney";
import type { OrderPhoto } from "../../types/index";
import { ContractorDealPanel } from "./ContractorDealPanel";

/**
 * Задание подрядчику по холстам (10.12.2026). Только в заказах холстов.
 *
 * Одна кнопка: окно с заданием (номер, размер, количество, материал,
 * лак/багет), полями для подрядчика (адрес, получатель, когда удобно, сколько
 * взять с клиента) и макетами. Макеты — ссылкой на папку заказа в «4холсты»
 * на Яндекс.Диске (23.12.2026): CRM сама находит папку по номеру заказа,
 * открывает её по ссылке и дописывает ссылку в текст. Номер не совпал или
 * папка пустая — отправить нельзя, пока не приложены файлы руками. «Отправить» — всё уходит подрядчику
 * в личку Telegram с нашего аккаунта (через greeter), а заказ сразу
 * становится «У подрядчика» (19.12.2026).
 * С 24.12.2026 заказ может уйти и в беседу с подрядчиком: там бот ставит под
 * ним кнопки, а ответы видны здесь же (ContractorDealPanel).
 * «Скопировать» — на случай, если удобнее отправить руками.
 */

const STATUS_LABELS: Record<string, string> = {
  queued: "в очереди на отправку…",
  sending: "заказ в беседе, бот досылает файлы…",
  sent: "отправлено",
  flood: "Telegram попросил подождать — повторим сами",
  not_found: "не ушло: такого ника нет",
  privacy: "не ушло: подрядчик не принимает сообщения от незнакомых",
  blocked: "не ушло: подрядчик заблокировал отправителя",
  error: "не ушло: Telegram отказал",
};

const IN_PROGRESS = ["queued", "flood", "sending"];

/** Куда можно отправить. Проверка — никогда не выбор по умолчанию. */
function destinations(data: PrinterTaskOverview): { channel: PrinterTaskChannel; label: string }[] {
  const title = (mode: "LIVE" | "TEST") => data.chats?.find((c) => c.mode === mode)?.title;
  const live = title("LIVE");
  const test = title("TEST");
  return [
    ...(live ? [{ channel: "chat" as const, label: `Беседа «${live}»` }] : []),
    { channel: "direct", label: `Лично @${data.recipient}` },
    ...(test ? [{ channel: "test" as const, label: `🧪 Проверка: беседа «${test}»` }] : []),
  ];
}

function mb(bytes: number) {
  return (bytes / 1024 / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + " МБ";
}

function byName(a: File, b: File) {
  return a.name.localeCompare(b.name, "ru", { numeric: true });
}

/** Папка из того же выбора: путь внутри неё, иначе имя и размер. */
function fileKey(f: File) {
  return `${f.webkitRelativePath || f.name}|${f.size}`;
}

/**
 * Предел одного файла. Сервер принимает 30 МБ на запрос вместе с обвязкой
 * формы — оставляем запас, чтобы nginx не отказал непонятной ошибкой.
 */
const MAX_FILE_BYTES = 29 * 1024 * 1024;

export function PrinterTaskBlock({ order }: { order: OrderPhoto }) {
  const orderId = order.id;
  const qc = useQueryClient();
  // С чем открыли окно. null — закрыто.
  const [task, setTask] = useState<PrinterTaskOverview | null>(null);
  const [opening, setOpening] = useState(false);
  const open = task !== null;
  const { data, refetch } = useQuery({
    // Заказ поменялся (позиции, допы, доставка, оплата) — спрашиваем заново:
    // 28.12.2026 окно открылось со старой суммой, хотя доставку уже сменили.
    queryKey: ["printer-task", orderId, moneySignature(order)],
    placeholderData: (previous, query) =>
      query?.queryKey[1] === orderId ? previous : undefined,
    queryFn: () => printerTaskApi.overview(orderId),
    // Пока задание в очереди — следим, как оно уйдёт. Заказ в беседе — ждём
    // ответов подрядчика: он нажал кнопку, и это видно без перезагрузки.
    refetchInterval: (q) =>
      q.state.data?.tasks.some((t) => IN_PROGRESS.includes(t.status))
        ? 4000
        : q.state.data?.deal
          ? 15_000
          : false,
  });
  const folderQuery = useQuery({
    queryKey: ["canvas-folder", orderId],
    queryFn: () => printerTaskApi.folder(orderId),
    // Окно открыто, а папки ещё нет: создали на Диске — увидим сами.
    refetchInterval: (q) =>
      open && q.state.data?.state !== "ready" ? 10_000 : false,
  });
  if (!data) return null;
  const last: PrinterTask | undefined = data.tasks[0];
  const folder = folderQuery.data;

  /** Окно — только со свежими суммами: по нему подрядчик берёт деньги. */
  const openTask = async () => {
    setOpening(true);
    void folderQuery.refetch();
    const fresh = await refetch();
    setOpening(false);
    if (fresh.isError || !fresh.data) {
      toast.error(getErrorMessage(fresh.error, "Не удалось получить суммы заказа. Попробуйте ещё раз"));
      return;
    }
    setTask(fresh.data);
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-xs font-medium text-gray-500">
            Подрядчик по холстам{" "}
            {last?.channel === "chat" ? `· беседа «${last.recipient}»` : `@${data.recipient}`}
          </p>
          {last ? (
            <p
              className={`text-sm ${
                last.status === "sent"
                  ? "text-emerald-700"
                  : IN_PROGRESS.includes(last.status)
                    ? "text-gray-600"
                    : "text-red-700"
              }`}
            >
              {new Date(last.sentAt ?? last.createdAt).toLocaleString("ru-RU")}:{" "}
              {STATUS_LABELS[last.status] ?? last.status}
              {last.folderUrl && ", со ссылкой на папку"}
              {last.fileCount > 0 && `, файлов: ${last.fileCount}`}
            </p>
          ) : (
            <p className="text-sm text-gray-600">Задание подрядчику ещё не отправляли.</p>
          )}
          {last && !data.deal && data.contractorCollect !== null && (
            <p className="text-sm text-gray-600">
              {data.contractorCollect > 0
                ? `С клиента возьмёт: ${money(data.contractorCollect)}`
                : "С клиента ничего не берёт — всё оплачено"}
            </p>
          )}
          {last && !data.deal && <CollectChanged data={data} />}
          {/* Заказ уже у подрядчика или закрыт — про папку не напоминаем. */}
          {folder && (folder.state === "ready" || data.beforeContractor) && (
            <FolderStatus folder={folder} />
          )}
        </div>
        <button
          onClick={() => void openTask()}
          disabled={opening}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60 transition-colors"
        >
          <Printer size={14} aria-hidden="true" />
          {last ? "Отправить подрядчику ещё раз" : "Отправить подрядчику"}
        </button>
      </div>
      {data.deal && (
        <ContractorDealPanel
          orderId={orderId}
          deal={data.deal}
          pickup={data.deliveryMethod === "PICKUP"}
        />
      )}
      {task && (
        <PrinterTaskModal
          orderId={orderId}
          data={task}
          folder={folder}
          folderChecking={folderQuery.isFetching}
          onCheckFolder={() => void folderQuery.refetch()}
          onClose={() => setTask(null)}
          onSent={() => {
            setTask(null);
            void qc.invalidateQueries({ queryKey: ["printer-task", orderId] });
            // Статус сменился сам — обновляем карточку и список.
            void qc.invalidateQueries({ queryKey: ["order", orderId] });
            void qc.invalidateQueries({ queryKey: ["orders"] });
          }}
        />
      )}
    </div>
  );
}

/**
 * Заказ поменяли уже после задания: подрядчик возьмёт с клиента прежнюю
 * сумму. Ноль не трогаем — это решение владельца «брать ничего не нужно».
 */
function CollectChanged({ data }: { data: PrinterTaskOverview }) {
  const { contractorCollect: told, rest } = data;
  if (!told || !rest || told === rest || !contractorMeetsClient(data.deliveryMethod)) return null;
  return (
    <p className="text-sm text-amber-800">
      По заказу остаток сейчас {money(rest)}. Если сумма поменялась, отправьте
      подрядчику ещё раз.
    </p>
  );
}

/** Найдена ли папка заказа на Диске — одной строкой. */
function FolderStatus({ folder }: { folder: CanvasFolder }) {
  if (folder.state !== "ready") {
    return (
      <p className="flex items-start gap-1.5 text-sm text-amber-800">
        <FolderX size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{folder.problem}</span>
      </p>
    );
  }
  return (
    <p className="flex items-start gap-1.5 text-sm text-emerald-700">
      <FolderCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">
        Папка на Диске: «{folder.name}», файлов: {folder.files.length}, {mb(folder.bytes)}
        {folder.url && (
          <>
            {" · "}
            <a href={folder.url} target="_blank" rel="noreferrer" className="underline">
              открыть
            </a>
          </>
        )}
      </span>
    </p>
  );
}

const inputClass =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-50";

function Field({
  label,
  hint,
  wide = false,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={`block space-y-1 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="text-xs font-medium text-gray-600">{label}</span>
      {children}
      {hint && <span className="block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

/** Откуда взялась сумма — чтобы её можно было проверить, не закрывая окно. */
function collectHint({ totalOrder, prepaidAmount, prepayAsked }: PrinterTaskOverview) {
  const total = `Заказ ${money(totalOrder)}`;
  if (prepaidAmount === null && prepayAsked && prepayAsked < totalOrder)
    return `${total}, предоплата по счёту ${money(prepayAsked)} — проверьте, что она пришла. Оплачено всё — поставьте 0.`;
  return prepaidAmount === null
    ? `${total}. Предоплата в заказе не записана — посчитали половину. Оплачено всё — поставьте 0.`
    : `${total}, вам клиент внёс ${money(prepaidAmount)}.`;
}

function PrinterTaskModal({
  orderId,
  data,
  folder,
  folderChecking,
  onCheckFolder,
  onClose,
  onSent,
}: {
  orderId: string;
  data: PrinterTaskOverview;
  folder: CanvasFolder | undefined;
  folderChecking: boolean;
  onCheckFolder: () => void;
  onClose: () => void;
  onSent: () => void;
}) {
  const { recipient, deliveryMethod } = data;
  const places = destinations(data);
  const [channel, setChannel] = useState<PrinterTaskChannel>(places[0].channel);
  const testing = channel === "test";
  const [items, setItems] = useState(data.draftText);
  const [details, setDetails] = useState<ContractorDetails>(data.details);
  // Подрядчик видится с клиентом — нужны контакты и сумма. В пункт выдачи
  // отправляем сами, и знать ему это незачем.
  const meets = contractorMeetsClient(deliveryMethod);
  const delivers = deliveryMethod === "PRODUCTION_MSK";
  const text = contractorTaskText(items, deliveryMethod, details, data.deliveryMkadKm);
  const missing = missingForDelivery(deliveryMethod, details);
  const withFolder = folder?.state === "ready";
  const set = (patch: Partial<ContractorDetails>) =>
    setDetails((prev) => ({ ...prev, ...patch }));
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  // Состояние обновляется не сразу: быстрый двойной клик успел бы создать
  // два задания, и подрядчик получил бы заказ дважды.
  const sendingRef = useRef(false);
  const busy = progress !== null;
  const total = files.reduce((s, f) => s + f.size, 0);
  // Без макетов задание не отправляем: номер папки не сошёлся с заказом
  // или папка пустая — подрядчику нечего печатать.
  // Проверке макеты не нужны: смотрим на кнопки, печатать никто не будет.
  const canSend = items.trim() !== "" && (testing || withFolder || files.length > 0);

  const pick = (list: FileList | null) => {
    if (!list) return;
    // Из папки берём только картинки и PDF: служебные файлы (Thumbs.db,
    // desktop.ini) подрядчику не нужны.
    const images = Array.from(list).filter((f) =>
      /\.(jpe?g|png|tiff?|pdf|psd|webp|heic)$/i.test(f.name),
    );
    // Слишком большой файл сервер не примет — говорим сразу, а не после
    // того, как половина заказа уже загрузилась.
    const tooBig = images.filter((f) => f.size > MAX_FILE_BYTES);
    if (tooBig.length > 0) {
      toast.error(
        `Больше ${mb(MAX_FILE_BYTES)} не отправить: ${tooBig
          .slice(0, 3)
          .map((f) => f.name)
          .join(", ")}${tooBig.length > 3 ? ` и ещё ${tooBig.length - 3}` : ""}`,
      );
    }
    // Пустой файл Telegram не принимает: 19.12.2026 по заказу 189 ушёл
    // текст без картинки. Обычно файл ещё не скачался с облачного диска.
    const empty = images.filter((f) => f.size === 0);
    if (empty.length > 0) {
      toast.error(
        `Файл пустой (0 байт), не добавили: ${empty
          .slice(0, 3)
          .map((f) => f.name)
          .join(", ")}. Откройте его на компьютере и сохраните заново.`,
        { duration: 8000 },
      );
    }
    const picked = images.filter((f) => f.size > 0 && f.size <= MAX_FILE_BYTES);
    setFiles((prev) => {
      // Одну и ту же папку выбрали дважды — дубли подрядчику не нужны.
      const seen = new Set(prev.map(fileKey));
      return [...prev, ...picked.filter((f) => !seen.has(fileKey(f)))].sort(byName);
    });
  };

  const copy = async () => {
    try {
      // Папку открываем по ссылке в ту же минуту: иначе в скопированном
      // тексте ссылки ещё не было бы.
      const link = withFolder ? await printerTaskApi.folderLink(orderId) : null;
      await navigator.clipboard.writeText(link ? `${text}\n\n${link.line}` : text);
      toast.success(link ? "Текст со ссылкой на папку скопирован" : "Текст скопирован — без ссылки на макеты");
    } catch (error) {
      toast.error(getErrorMessage(error, "Не удалось скопировать"));
    }
  };

  const send = async () => {
    if (!canSend || sendingRef.current) return;
    sendingRef.current = true;
    try {
      setProgress("Создаю задание…");
      const { id } = await printerTaskApi.create(
        orderId,
        text,
        meets ? details : undefined,
        withFolder,
        ...(channel === "direct" ? [] : [channel]),
      );
      for (let i = 0; i < files.length; i++) {
        setProgress(`Загружаю файлы: ${i + 1} из ${files.length}`);
        await printerTaskApi.addFile(id, files[i]);
      }
      setProgress(channel === "direct" ? "Ставлю в очередь…" : "Отправляю в беседу…");
      await printerTaskApi.submit(id);
      toast.success(
        testing
          ? "Ушло в беседу для проверки. Статус заказа не изменился"
          : channel === "chat"
            ? "Заказ в беседе с подрядчиком. Статус — «У подрядчика»"
            : `Отправляем @${recipient}. Заказ — «У подрядчика»`,
      );
      onSent();
    } catch (error) {
      toast.error(getErrorMessage(error, "Не удалось отправить задание"));
      setProgress(null);
      sendingRef.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div
        role="dialog"
        aria-label="Задание подрядчику по холстам"
        className="bg-white rounded-2xl shadow-xl p-5 sm:p-6 w-full max-w-lg mx-4 space-y-4 max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-bold text-gray-900">
            Задание подрядчику по холстам{places.length === 1 && ` @${recipient}`}
          </h2>
          <button onClick={onClose} disabled={busy} aria-label="Закрыть" className="text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

        {places.length > 1 && (
          <fieldset className="space-y-1.5" disabled={busy}>
            <legend className="text-xs font-medium text-gray-600">Куда отправить</legend>
            {places.map((place) => (
              <label key={place.channel} className="flex items-center gap-2 text-sm text-gray-800">
                <input
                  type="radio"
                  name="contractor-channel"
                  checked={channel === place.channel}
                  onChange={() => setChannel(place.channel)}
                />
                {place.label}
              </label>
            ))}
            {testing && (
              <p className="text-xs text-gray-500">
                Подрядчик этого не увидит, статус и суммы заказа не изменятся.
              </p>
            )}
          </fieldset>
        )}

        <Field label="Что печатать">
          <textarea
            value={items}
            onChange={(e) => setItems(e.target.value)}
            rows={Math.min(9, Math.max(4, items.split("\n").length + 1))}
            disabled={busy}
            className={inputClass}
          />
        </Field>

        {meets && (
          <div className="grid gap-3 sm:grid-cols-2">
            {delivers && (
              <Field label="Адрес доставки" wide>
                <input
                  value={details.address}
                  onChange={(e) => set({ address: e.target.value })}
                  disabled={busy}
                  placeholder="Улица, дом, подъезд, этаж, квартира, домофон"
                  className={inputClass}
                />
              </Field>
            )}
            <Field label={delivers ? "Кто получает" : "Кто заберёт"}>
              <input
                value={details.name}
                onChange={(e) => set({ name: e.target.value })}
                disabled={busy}
                placeholder="Имя"
                className={inputClass}
              />
            </Field>
            <Field label="Телефон клиента">
              <input
                type="tel"
                value={details.phone}
                onChange={(e) => set({ phone: e.target.value })}
                disabled={busy}
                placeholder="+7"
                className={inputClass}
              />
            </Field>
            <Field label="Когда удобно клиенту">
              <input
                value={details.wish}
                onChange={(e) => set({ wish: e.target.value })}
                disabled={busy}
                placeholder="Например: 22.12 после 18:00"
                className={inputClass}
              />
            </Field>
            <Field label="Взять с клиента, ₽">
              <input
                type="number"
                min={0}
                inputMode="numeric"
                value={details.collect}
                onChange={(e) =>
                  set({ collect: Math.max(0, Math.round(Number(e.target.value) || 0)) })
                }
                disabled={busy}
                className={inputClass}
              />
            </Field>
            <p className="text-xs text-gray-500 sm:col-span-2">
              {collectHint(data)}
              {data.rest !== undefined && details.collect !== data.rest && (
                <span className="block text-amber-700">
                  По заказу остаток {money(data.rest)} ·{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => set({ collect: data.rest })}
                    className="underline underline-offset-2 hover:text-amber-900"
                  >
                    подставить
                  </button>
                </span>
              )}
            </p>
          </div>
        )}

        {missing.length > 0 && (
          <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800">
            Не заполнено: {missing.join(" и ")}. Отправить можно, но подрядчик
            не сможет довезти холст, пока вы это не уточните.
          </p>
        )}

        <div className="space-y-1">
          <p className="text-xs font-medium text-gray-600">Подрядчик получит</p>
          <pre
            data-testid="contractor-preview"
            className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 border border-gray-200 p-3 text-sm font-sans text-gray-800"
          >
            {withFolder ? `${text}\n\n${folder.line}` : text}
          </pre>
        </div>

        <div className="space-y-2 rounded-lg border border-gray-200 p-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-gray-600">Макеты с Яндекс.Диска</p>
            <button
              type="button"
              onClick={onCheckFolder}
              disabled={busy || folderChecking}
              className="text-xs text-gray-500 underline disabled:no-underline"
            >
              {folderChecking ? "Проверяю…" : "Проверить ещё раз"}
            </button>
          </div>
          {folder ? (
            <FolderStatus folder={folder} />
          ) : (
            <p className="text-sm text-gray-600">
              {folderChecking ? "Ищу папку заказа…" : "Не удалось проверить папку на Диске."}
            </p>
          )}
          {withFolder && (
            <ul className="max-h-32 overflow-y-auto text-xs text-gray-600">
              {folder.files.map((name) => (
                <li key={name} className="break-words">{name}</li>
              ))}
            </ul>
          )}
          {withFolder && (
            <p className="text-xs text-gray-500">
              Подрядчик увидит всё, что лежит в этой папке. Добавите файл позже —
              он появится по той же ссылке.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex gap-2 flex-wrap">
            <button
              type="button"
              disabled={busy}
              onClick={() => folderRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border border-gray-300 hover:bg-gray-50"
            >
              <FolderOpen size={14} /> Выбрать папку
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => filesRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border border-gray-300 hover:bg-gray-50"
            >
              <Paperclip size={14} /> Выбрать файлы
            </button>
            {files.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setFiles([])}
                className="text-sm text-gray-500 underline"
              >
                убрать все
              </button>
            )}
          </div>
          <input
            ref={filesRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={folderRef}
            type="file"
            hidden
            // Выбор целой папки «На печать» — Chrome/Edge/Firefox это умеют.
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
          <p className="text-xs text-gray-500">
            {files.length > 0
              ? `Файлов: ${files.length}, ${mb(total)}. Уйдут документами — без сжатия.`
              : withFolder
                ? "Прикладывать файлы не нужно — макеты уйдут ссылкой."
                : "Нет папки на Диске — приложите файлы здесь (до 29 МБ каждый), иначе отправить нельзя."}
          </p>
        </div>

        {progress && <p className="text-sm text-indigo-700">{progress}</p>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={copy}
            disabled={busy}
            className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg border border-gray-300 hover:bg-gray-50"
          >
            <Copy size={14} /> Скопировать текст
          </button>
          <button
            type="button"
            onClick={send}
            disabled={busy || !canSend}
            className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
          >
            <Send size={14} /> {testing ? "Отправить на проверку" : "Отправить"}
          </button>
        </div>
      </div>
    </div>
  );
}
