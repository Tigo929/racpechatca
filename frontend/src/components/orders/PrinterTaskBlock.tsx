import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Copy, FolderOpen, Paperclip, Printer, Send, X } from "lucide-react";
import {
  printerTaskApi,
  type ContractorDetails,
  type PrinterTask,
  type PrinterTaskOverview,
} from "../../api/printerTask";
import {
  contractorMeetsClient,
  contractorTaskText,
  missingForDelivery,
  money,
} from "../../utils/contractor-task";
import { getErrorMessage } from "../../utils/get-error-message";

/**
 * Задание подрядчику по холстам (10.12.2026). Только в заказах холстов.
 *
 * Одна кнопка: окно с заданием (номер, размер, количество, материал,
 * лак/багет), полями для подрядчика (адрес, получатель, когда удобно, сколько
 * взять с клиента) и файлами для печати. «Отправить» — всё уходит подрядчику
 * в личку Telegram с нашего аккаунта (через greeter), а заказ сразу
 * становится «У подрядчика» (19.12.2026).
 * «Скопировать» — на случай, если удобнее отправить руками.
 */

const STATUS_LABELS: Record<string, string> = {
  queued: "в очереди на отправку…",
  sent: "отправлено",
  flood: "Telegram попросил подождать — повторим сами",
  not_found: "не ушло: такого ника нет",
  privacy: "не ушло: подрядчик не принимает сообщения от незнакомых",
  blocked: "не ушло: подрядчик заблокировал отправителя",
  error: "не ушло: Telegram отказал",
};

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

export function PrinterTaskBlock({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ["printer-task", orderId],
    queryFn: () => printerTaskApi.overview(orderId),
    // Пока задание в очереди — следим, как greeter его отправит.
    refetchInterval: (q) =>
      q.state.data?.tasks.some((t) => t.status === "queued" || t.status === "flood")
        ? 4000
        : false,
  });
  if (!data) return null;
  const last: PrinterTask | undefined = data.tasks[0];

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-xs font-medium text-gray-500">
            Подрядчик по холстам @{data.recipient}
          </p>
          {last ? (
            <p
              className={`text-sm ${
                last.status === "sent"
                  ? "text-emerald-700"
                  : last.status === "queued" || last.status === "flood"
                    ? "text-gray-600"
                    : "text-red-700"
              }`}
            >
              {new Date(last.sentAt ?? last.createdAt).toLocaleString("ru-RU")}:{" "}
              {STATUS_LABELS[last.status] ?? last.status}
              {last.fileCount > 0 && `, файлов: ${last.fileCount}`}
            </p>
          ) : (
            <p className="text-sm text-gray-600">Задание подрядчику ещё не отправляли.</p>
          )}
          {last && data.contractorCollect !== null && (
            <p className="text-sm text-gray-600">
              {data.contractorCollect > 0
                ? `С клиента возьмёт: ${money(data.contractorCollect)}`
                : "С клиента ничего не берёт — всё оплачено"}
            </p>
          )}
        </div>
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors"
        >
          <Printer size={14} aria-hidden="true" />
          {last ? "Отправить подрядчику ещё раз" : "Отправить подрядчику"}
        </button>
      </div>
      {open && (
        <PrinterTaskModal
          orderId={orderId}
          data={data}
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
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
  onClose,
  onSent,
}: {
  orderId: string;
  data: PrinterTaskOverview;
  onClose: () => void;
  onSent: () => void;
}) {
  const { recipient, deliveryMethod } = data;
  const [items, setItems] = useState(data.draftText);
  const [details, setDetails] = useState<ContractorDetails>(data.details);
  // Подрядчик видится с клиентом — нужны контакты и сумма. В пункт выдачи
  // отправляем сами, и знать ему это незачем.
  const meets = contractorMeetsClient(deliveryMethod);
  const delivers = deliveryMethod === "PRODUCTION_MSK";
  const text = contractorTaskText(items, deliveryMethod, details, data.deliveryMkadKm);
  const missing = missingForDelivery(deliveryMethod, details);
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
      await navigator.clipboard.writeText(text);
      toast.success("Текст задания скопирован");
    } catch {
      toast.error("Не удалось скопировать");
    }
  };

  const send = async () => {
    if (!items.trim() || sendingRef.current) return;
    sendingRef.current = true;
    try {
      setProgress("Создаю задание…");
      const { id } = await printerTaskApi.create(
        orderId,
        text,
        meets ? details : undefined,
      );
      for (let i = 0; i < files.length; i++) {
        setProgress(`Загружаю файлы: ${i + 1} из ${files.length}`);
        await printerTaskApi.addFile(id, files[i]);
      }
      setProgress("Ставлю в очередь…");
      await printerTaskApi.submit(id);
      toast.success(`Отправляем @${recipient}. Заказ — «У подрядчика»`);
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
            Задание подрядчику по холстам @{recipient}
          </h2>
          <button onClick={onClose} disabled={busy} aria-label="Закрыть" className="text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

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
            <p className="text-xs text-gray-500 sm:col-span-2">{collectHint(data)}</p>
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
            {text}
          </pre>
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
              : "Файлы для печати не выбраны — уйдёт только текст."}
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
            disabled={busy || !items.trim()}
            className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
          >
            <Send size={14} /> Отправить
          </button>
        </div>
      </div>
    </div>
  );
}
