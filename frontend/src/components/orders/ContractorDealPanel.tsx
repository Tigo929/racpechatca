import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  printerTaskApi,
  type ContractorDeal,
  type ContractorDealPatch,
} from "../../api/printerTask";
import { money } from "../../utils/contractor-task";
import { getErrorMessage } from "../../utils/get-error-message";

/**
 * Что подрядчик отметил кнопками в беседе и сколько ему платить (24.12.2026).
 *
 * Считает сервер (contractor-chat-text.ts), здесь только показ. Правки
 * уходят туда же: бот сам меняет сумму в беседе и пишет об этом подрядчику.
 */

function stamp(at: string, by: string | null) {
  const time = new Date(at).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  return by ? `${time}, ${by}` : time;
}

function paidText(deal: ContractorDeal): string {
  const amount = money(deal.paidAmount ?? 0);
  if (deal.paidTo === "CONTRACTOR") return `взял подрядчик — ${amount}`;
  if (deal.paidTo === "OWNER") return `клиент перевёл вам — ${amount}`;
  if (deal.paidTo === "NONE") return "клиент не оплатил";
  return deal.due > 0 ? `подрядчик возьмёт ${money(deal.due)}` : "брать нечего, всё оплачено";
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-x-2 text-sm">
      <dt className="w-28 shrink-0 text-gray-500">{label}</dt>
      <dd className="min-w-0 flex-1 text-gray-800">{children}</dd>
    </div>
  );
}

/** Сумма, которую можно поправить на месте. */
function AmountEdit({
  label,
  value,
  busy,
  onSave,
  onCancel,
}: {
  label: string;
  value: number;
  busy: boolean;
  onSave: (value: number) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const amount = Number(draft);
  const valid = draft.trim() !== "" && Number.isInteger(amount) && amount >= 0;
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave(amount);
      }}
    >
      <input
        type="number"
        min={0}
        inputMode="numeric"
        aria-label={label}
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        className="w-28 rounded-lg border border-gray-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
      />
      <button
        type="submit"
        disabled={busy || !valid}
        className="rounded-lg bg-indigo-600 px-2.5 py-1 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
      >
        Сохранить
      </button>
      <button type="button" onClick={onCancel} className="text-sm text-gray-500 underline">
        отмена
      </button>
    </form>
  );
}

const linkButton = "text-sm text-indigo-700 underline disabled:opacity-60";

export function ContractorDealPanel({
  orderId,
  deal,
  pickup,
}: {
  orderId: string;
  deal: ContractorDeal;
  /** Клиент забирает холст у подрядчика сам. */
  pickup: boolean;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<"collect" | "delivery" | null>(null);
  const save = useMutation({
    mutationFn: (patch: ContractorDealPatch) => printerTaskApi.patchDeal(orderId, patch),
    onSuccess: () => {
      setEditing(null);
      toast.success("Записал. В беседе бот поправит сам");
      void qc.invalidateQueries({ queryKey: ["printer-task", orderId] });
      void qc.invalidateQueries({ queryKey: ["order", orderId] });
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error) => toast.error(getErrorMessage(error, "Не удалось сохранить")),
  });
  const { bill } = deal;
  const waitsMoney = deal.handsOver && !deal.paidTo && deal.due > 0;

  return (
    <div
      className={`rounded-lg border p-3 space-y-2 ${
        deal.test ? "border-amber-200 bg-amber-50" : "border-gray-200 bg-white"
      }`}
    >
      <p className="text-xs font-medium text-gray-600">
        {deal.test ? "🧪 Проверка" : "В беседе"} «{deal.chatTitle}»
        {deal.messageUrl && (
          <>
            {" · "}
            <a href={deal.messageUrl} target="_blank" rel="noreferrer" className="underline">
              открыть заказ
            </a>
          </>
        )}
      </p>
      {deal.test && (
        <p className="text-xs text-amber-800">
          Кнопки в этой беседе статус и суммы заказа не меняют.
        </p>
      )}

      <dl className="space-y-1">
        <Row label="Готов">
          {deal.readyAt ? stamp(deal.readyAt, deal.readyBy) : "ещё нет"}
          {deal.photoCount > 0 && (
            <>
              {" · "}
              {deal.photoUrl ? (
                <a href={deal.photoUrl} target="_blank" rel="noreferrer" className="underline">
                  фото: {deal.photoCount}
                </a>
              ) : (
                `фото: ${deal.photoCount}`
              )}
            </>
          )}
        </Row>
        {deal.handsOver && (
          <>
            <Row label={pickup ? "Забрали" : "Доставлен"}>
              {deal.deliveredAt ? stamp(deal.deliveredAt, deal.deliveredBy) : "ещё нет"}
            </Row>
            <Row label="Оплата клиента">
              {editing === "collect" ? (
                <AmountEdit
                  label="Взять с клиента, ₽"
                  value={deal.due}
                  busy={save.isPending}
                  onSave={(collect) => save.mutate({ collect })}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <span className="flex flex-wrap gap-x-3">
                  <span className={deal.paidTo === "NONE" ? "text-red-700" : undefined}>
                    {paidText(deal)}
                  </span>
                  {!deal.paidTo && (
                    <button type="button" className={linkButton} onClick={() => setEditing("collect")}>
                      изменить
                    </button>
                  )}
                  {waitsMoney && (
                    <button
                      type="button"
                      className={linkButton}
                      disabled={save.isPending}
                      onClick={() => save.mutate({ paidInFull: true })}
                    >
                      клиент оплатил нам
                    </button>
                  )}
                </span>
              )}
            </Row>
          </>
        )}
        <Row label={bill.owed < 0 ? "Должен вам" : "Подрядчику"}>
          <span className="font-semibold">{money(Math.abs(bill.owed))}</span>
          <span className="text-gray-500">
            {" "}
            = холст {money(bill.cost)}
            {bill.delivery > 0 && ` + доставка ${money(bill.delivery)}`}
            {bill.taken > 0 && ` − взял с клиента ${money(bill.taken)}`}
          </span>
          {bill.paid && <span className="text-emerald-700"> · оплачено</span>}
          {!bill.paid && (bill.delivery > 0 || bill.deliveryOverride !== null) && editing !== "delivery" && (
            <>
              {" "}
              <button type="button" className={linkButton} onClick={() => setEditing("delivery")}>
                другая доставка
              </button>
            </>
          )}
        </Row>
        {editing === "delivery" && (
          <Row label="Доставка">
            <AmountEdit
              label="Доставка подрядчику, ₽"
              value={bill.delivery}
              busy={save.isPending}
              onSave={(deliveryCost) => save.mutate({ deliveryCost })}
              onCancel={() => setEditing(null)}
            />
          </Row>
        )}
      </dl>
    </div>
  );
}
