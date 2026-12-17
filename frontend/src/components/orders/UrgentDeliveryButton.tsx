import { useState } from "react";
import { Copy } from "lucide-react";
import toast from "react-hot-toast";
import { ordersApi } from "../../api/orders";
import { copyPendingText } from "../../utils/clipboard";
import { ClientTextFallback } from "./ClientTextFallback";

/** Заказ закрыт или уже уехал: спрашивать о доставке поздно. */
const CLOSED = ["PAID", "SENT", "DONE", "COMPLETED", "CANCELLED"];

/**
 * «Уточнить доставку» — вопрос срочному клиенту, как он заберёт заказ.
 *
 * На сайте при срочной печати способ получения не выбирают, поэтому его
 * спрашивает менеджер. Работает как «Подтверждение»: нажал — текст в буфере.
 * Холсту кнопка не нужна: у него свои способы, их спрашивает приветствие.
 */
export function UrgentDeliveryButton({
  order,
  className,
}: {
  order: {
    id: string;
    isUrgent?: boolean;
    status: string;
    productCategory?: string | null;
  };
  className: string;
}) {
  const [fallback, setFallback] = useState<string | null>(null);

  if (
    !order.isUrgent ||
    order.productCategory === "CANVAS" ||
    CLOSED.includes(order.status)
  ) {
    return null;
  }

  const loadText = () => ordersApi.getClientMessage(order.id, "URGENT_DELIVERY");

  async function copy() {
    try {
      // Копируем «обещанием» внутри нажатия — иначе не сработает на iPhone.
      if (await copyPendingText(loadText)) {
        toast.success("Вопрос о доставке скопирован!");
        return;
      }
      setFallback(await loadText());
    } catch {
      toast.error("Не удалось получить текст — откройте заказ ещё раз");
    }
  }

  return (
    <>
      {fallback && (
        <ClientTextFallback
          text={fallback}
          title="Уточнить доставку"
          onClose={() => setFallback(null)}
        />
      )}
      <button
        type="button"
        onClick={() => void copy()}
        title="Скопировать вопрос клиенту: самовывоз, ПВЗ Ozon или курьер"
        className={className}
      >
        <Copy size={13} aria-hidden="true" /> Уточнить доставку
      </button>
    </>
  );
}
