import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ordersApi } from "../../api/orders";
import { copyPendingText } from "../../utils/clipboard";
import { UrgentDeliveryButton } from "./UrgentDeliveryButton";

vi.mock("../../utils/clipboard", () => ({ copyPendingText: vi.fn() }));

const urgent = { id: "o1", isUrgent: true, status: "LEAD", productCategory: "PHOTO" };
const name = "Уточнить доставку";

beforeEach(() => {
  vi.restoreAllMocks();
});

it("срочный заказ: нажали — скопирован вопрос о доставке", async () => {
  const load = vi
    .spyOn(ordersApi, "getClientMessage")
    .mockResolvedValue("Как удобнее получить?");
  vi.mocked(copyPendingText).mockImplementation(async (get) => Boolean(await get()));
  render(<UrgentDeliveryButton order={urgent} className="" />);
  fireEvent.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(load).toHaveBeenCalledWith("o1", "URGENT_DELIVERY"));
});

it("буфер недоступен — показывает текст окном", async () => {
  vi.spyOn(ordersApi, "getClientMessage").mockResolvedValue("Как удобнее получить?");
  vi.mocked(copyPendingText).mockResolvedValue(false);
  render(<UrgentDeliveryButton order={urgent} className="" />);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(await screen.findByDisplayValue("Как удобнее получить?")).toBeInTheDocument();
});

it("обычному, отправленному и холсту кнопка не нужна", () => {
  for (const patch of [
    { isUrgent: false },
    { status: "SENT" },
    { productCategory: "CANVAS" },
  ]) {
    const { container } = render(
      <UrgentDeliveryButton order={{ ...urgent, ...patch }} className="" />,
    );
    expect(container).toBeEmptyDOMElement();
  }
});
