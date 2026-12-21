import { canvasProductionApi } from '../../api/canvasProduction';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import type { UpdateOrderDto } from '../../types/index';
import { MKAD_KM_PRICE } from '../../utils/mkad';
import { computePrepayment } from '../../utils/prepayment';
import { partnerSettingsApi } from '../../api/partnerSettings';
import { SOURCE_ORDER_LABELS, SOURCE_ORDER_OPTIONS } from '../../constants';

interface Props {
  form: UpdateOrderDto;
  onChange: (form: UpdateOrderDto) => void;
  onSave: () => void;
  onCancel: () => void;
  isPending: boolean;
  /** Дизайн — отдельная сумма у футболок и холстов. */
  productCategory: 'PHOTO' | 'TSHIRT' | 'CANVAS';
  /** Текущая сумма заказа — чтобы сразу показать остаток от внесённой предоплаты. */
  orderTotal: number;
  /** Предоплата, названная клиенту в счёте: её и подставляем в галочку. */
  prepayAsked?: number | null;
  /**
   * Заказ с маркетплейса: только у такого есть номер площадки. У обычного
   * заказа поле не показывается — принести туда чужой номер нельзя.
   */
  marketplacePrint?: boolean;
  /**
   * Номер отправления Ozon, если заказ заведён из него, а не руками.
   *
   * Отличает две разные вещи, которые раньше были одной. Заказ, приехавший
   * из отправления, получил номер площадки от самого Ozon — править его
   * здесь незачем и вредно: в кабинете номер один, и расхождение сделало бы
   * заказ ненаходимым ровно тогда, когда его ищут. А заказ, заведённый
   * руками (артикул не разобрался, и оператор оформлял его сам), номер
   * получил от человека — значит в нём бывает опечатка, и её надо дать
   * исправить.
   */
  marketplacePostingNumber?: string | null;
}

const inputCls = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent';
const labelCls = 'text-xs text-gray-500 mb-1';

export function OrderEditForm({ form, onChange, onSave, onCancel, isPending, productCategory, orderTotal, prepayAsked = null, marketplacePrint = false, marketplacePostingNumber = null }: Props) {
  const set = (patch: Partial<UpdateOrderDto>) => onChange({ ...form, ...patch });
  // Цена доставки Яндекс ПВЗ из настроек — та же, что подставляется при
  // оформлении новой заявки. Нужна, чтобы при смене способа на «Яндекс ПВЗ»
  // стоимость подтянулась сама, а не осталась 0.
  const { data: settings } = useQuery({
    queryKey: ['partner-settings'],
    queryFn: partnerSettingsApi.get,
    staleTime: 60_000,
  });

  // При смене способа получения применяем его тариф; старую сумму не переносим.
  const { data: canvasPricing } = useQuery({ queryKey: ['canvas-production-pricing'], queryFn: canvasProductionApi.pricing, enabled: productCategory === 'CANVAS' });
  const changeDelivery = (method: UpdateOrderDto['deliveryMethod']) => {
    set({ deliveryMethod: method, deliveryCost: method === 'YANDEX_PVZ' ? (settings?.deliveryPriceYandexPvz ?? 0) : method === 'OZON_PVZ' ? (settings?.deliveryPriceOzonPvz ?? 300) : method === 'PRODUCTION_MSK' ? (canvasPricing?.delivery.price ?? 0) + (form.deliveryMkadKm ?? 0) * MKAD_KM_PRICE : 0 });
  };
  // «Нужен дизайн» — включён, если у заказа уже есть сумма дизайна. Выключение
  // обнуляет сумму, чтобы дизайн ушёл из чека.
  const [designEnabled, setDesignEnabled] = useState((form.designDevelopmentCost ?? 0) > 0);
  // Предоплата зафиксирована реальной суммой? Если да — остаток считаем от неё,
  // а не от «50% суммы», и он не «уезжает» при правках заказа.
  const prepaidRecorded = form.prepaidAmount !== null && form.prepaidAmount !== undefined;
  const prepay = computePrepayment(orderTotal, form.prepaidAmount, prepayAsked);
  const fullyPaid = prepaidRecorded && orderTotal > 0 && prepay.balanceDue <= 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className={labelCls}>Платформа общения</p>
          <select className={inputCls} value={form.communicationPlatform}
            onChange={e => set({ communicationPlatform: e.target.value as UpdateOrderDto['communicationPlatform'] })}>
            <option value="AVITO">Авито</option>
            <option value="TELEGRAM">Telegram</option>
            <option value="MAX">MAX</option>
            <option value="OZON">Ozon</option>
          </select>
        </div>
        {/* Источник заказа. Значение, которое поставил сервер (заявка сайта) или
            история (происхождение не доказано), остаётся в списке: иначе правка
            соседнего поля молча переписала бы происхождение на «Авито». */}
        <div>
          <p className={labelCls}>Источник заказа</p>
          <select className={inputCls} value={form.sourceOrder ?? 'AVITO'} aria-label="Источник заказа"
            onChange={e => set({ sourceOrder: e.target.value as UpdateOrderDto['sourceOrder'] })}>
            {[...SOURCE_ORDER_OPTIONS, ...(form.sourceOrder && !SOURCE_ORDER_OPTIONS.includes(form.sourceOrder as (typeof SOURCE_ORDER_OPTIONS)[number]) ? [form.sourceOrder] : [])].map(value => (
              <option key={value} value={value}>{SOURCE_ORDER_LABELS[value] ?? value}</option>
            ))}
          </select>
        </div>
      </div>

      {/*
          Номер заказа на площадке.

          Пришёл из отправления — показываем и не даём трогать: его выдал
          Ozon, и любая правка здесь разводит наш номер с тем, что стоит
          в кабинете. Заведён руками — оставляем поле: номер вводил человек,
          в момент оформления его знают не всегда, а опечатка делает заказ
          ненаходимым со стороны кабинета. Пустое поле возвращает заказу
          внутренний номер.
      */}
      {marketplacePrint && (
        <div>
          <p className={labelCls}>Номер заказа на площадке</p>
          {marketplacePostingNumber ? (
            <>
              <p
                aria-label="Номер заказа на площадке"
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm tabular-nums text-gray-700"
              >
                {form.marketplaceOrderNumber?.trim() || '—'}
              </p>
              <p className="mt-1 text-xs text-gray-400">
                Пришёл от Ozon вместе с отправлением {marketplacePostingNumber}.
                Здесь не правится: в кабинете номер один.
              </p>
            </>
          ) : (
            <input
              className={inputCls}
              aria-label="Номер заказа на площадке"
              placeholder="например 0123-4567-8901"
              value={form.marketplaceOrderNumber ?? ''}
              onChange={e => set({ marketplaceOrderNumber: e.target.value })}
            />
          )}
        </div>
      )}

      <div>
        <p className={labelCls}>
          {form.communicationPlatform === 'TELEGRAM' ? 'Username в Telegram' : 'Ссылка на переписку'}
        </p>
        <input
          className={inputCls}
          placeholder={
            form.communicationPlatform === 'TELEGRAM'
              ? '@username'
              : form.communicationPlatform === 'MAX'
                ? 'https://max.ru/...'
                : 'https://www.avito.ru/...'
          }
          value={form.urlCommunication ?? ''}
          onChange={e => set({ urlCommunication: e.target.value })}
        />
      </div>

      {/*
          Деньги заказа с площадки считает Ozon, не мы.

          В таком заказе позиции заведены без цены, доставку организует
          площадка, а оплату она берёт с покупателя сама. Поэтому доставка,
          платный дизайн, срочность, скидка и предоплата здесь не просто
          бесполезны — они опасны: проставленная вручную сумма попала бы
          в чек и в базу зарплаты, и заказ Ozon начал бы отличаться
          по деньгам от того, что видит площадка.
      */}
      {!marketplacePrint ? (
        <>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className={labelCls}>Способ доставки</p>
            <select className={inputCls} value={form.deliveryMethod} aria-label="Способ доставки"
              onChange={e => changeDelivery(e.target.value as UpdateOrderDto['deliveryMethod'])}>
              <option value="PICKUP">Самовывоз</option>
              {productCategory === 'CANVAS' && <option value="PRODUCTION_MSK">Доставка до двери</option>}
              <option value="YANDEX_PVZ">Яндекс ПВЗ</option>
              <option value="OZON_PVZ">Ozon ПВЗ</option>
              <option value="OZON_SELLER">Ozon Продавец</option>
              <option value="WB_SELLER">WB Продавец</option>
            </select>
          </div>
          <div>
            <p className={labelCls}>Стоимость доставки, ₽</p>
            <input type="number" min={0} readOnly={form.deliveryMethod === 'PICKUP'} className={inputCls} value={form.deliveryCost}
              onChange={e => set({ deliveryCost: Number(e.target.value) })} />
          </div>
          {form.deliveryMethod === 'PRODUCTION_MSK' && (
            <div>
              <p className={labelCls}>Км за МКАД (внутри — 0)</p>
              {/* Меняем цену на разницу километров: сумму, которую менеджер
                  вписал сам, пересчёт не затирает. */}
              <input type="number" min={0} max={300} step={1} aria-label="Км за МКАД" className={inputCls}
                value={form.deliveryMkadKm ?? ''}
                onChange={e => {
                  const km = e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value)));
                  const delta = ((km ?? 0) - (form.deliveryMkadKm ?? 0)) * MKAD_KM_PRICE;
                  set({ deliveryMkadKm: km, deliveryCost: Math.max(0, (form.deliveryCost ?? 0) + delta) });
                }} />
              <p className="mt-1 text-xs text-gray-500">+{MKAD_KM_PRICE} ₽ за километр</p>
            </div>
          )}
        </div>

        {/* Дизайн — только футболки. Кнопка «Нужен дизайн» раскрывает сумму;
            её можно менять и добавлять к уже созданному заказу. */}
        {(productCategory === 'TSHIRT' || productCategory === 'CANVAS') && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-2">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={designEnabled}
                onChange={e => {
                  const on = e.target.checked;
                  setDesignEnabled(on);
                  // Выключили — сумма дизайна уходит из чека; включили — база под ввод.
                  set({ designDevelopmentCost: on ? (form.designDevelopmentCost ?? 0) : 0 });
                }}
                className="w-4 h-4 accent-amber-600"
              />
              <span className="text-sm font-medium text-gray-800">Нужен дизайн</span>
            </label>
            {designEnabled && (
              <div>
                <p className={labelCls}>Стоимость разработки дизайна, ₽</p>
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  placeholder="1000"
                  value={form.designDevelopmentCost ?? 0}
                  onChange={e => set({ designDevelopmentCost: Number(e.target.value) })}
                />
                <p className="text-xs text-gray-500 mt-1">
                  Входит в чек клиента отдельной суммой. От неё считается премия менеджера по оформлению.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Срочность и плата за неё. Плата входит в чек клиента, но не в базу
            зарплаты — ни исполнителю, ни менеджеру. */}
        <div className="rounded-xl border border-red-200 bg-red-50/50 p-3 space-y-2">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isUrgent ?? false}
              onChange={e => {
                const on = e.target.checked;
                // Сняли срочность — снимается и плата за неё.
                set({ isUrgent: on, urgencyFee: on ? (form.urgencyFee ?? 0) : 0 });
              }}
              className="w-4 h-4 accent-red-600"
            />
            <span className="text-sm font-medium text-gray-800">Срочный заказ</span>
          </label>
          {form.isUrgent && (
            <div>
              <p className={labelCls}>Стоимость срочности, ₽</p>
              <input
                type="number"
                min={0}
                className={inputCls}
                placeholder="500"
                value={form.urgencyFee ?? 0}
                onChange={e => set({ urgencyFee: Number(e.target.value) })}
              />
            </div>
          )}
        </div>

        {/* Скидка клиенту. Отдельной суммой, а не правкой цены позиции: иначе
            через месяц не понять, был ли заказ дешёвым сам по себе или его
            продали со скидкой. Уменьшает чек и базу зарплаты исполнителя. */}
        <div>
          <p className={labelCls}>Скидка клиенту, ₽</p>
          <input
            type="number"
            min={0}
            className={inputCls}
            placeholder="0"
            aria-label="Скидка клиенту"
            value={form.discountAmount ?? 0}
            onChange={e => set({ discountAmount: Math.max(0, Number(e.target.value) || 0) })}
          />
          <p className="mt-1 text-xs text-gray-400">
            Доставку и срочность не уменьшает; больше суммы товара с дизайном
            сервер не примет.
          </p>
        </div>

        {/* Предоплата. Записываем реальную внесённую сумму один раз; дальше
            остаток считается как «сумма заказа − предоплата» и не пересчитывается
            на 50% при каждой правке. Работает для всех категорий одинаково. */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={prepaidRecorded}
              onChange={e => {
                // Включили — подставляем сумму из счёта клиенту (счёта не было —
                // половину), её можно поправить. Выключили — запись снята.
                set({ prepaidAmount: e.target.checked ? prepay.prepaid : null });
              }}
              className="w-4 h-4 accent-emerald-600"
            />
            <span className="text-sm font-medium text-gray-800">Клиент внёс предоплату</span>
          </label>
          {/* Одним нажатием — «оплачено полностью»: предоплата = вся сумма
              заказа (просьба владельца 06.12.2026). Повторное нажатие
              возвращает ориентир 50%. */}
          <button
            type="button"
            role="switch"
            aria-checked={fullyPaid}
            onClick={() =>
              set({
                prepaidAmount: fullyPaid
                  ? computePrepayment(orderTotal, null, prepayAsked).prepaid
                  : orderTotal,
              })
            }
            className={
              'flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ' +
              (fullyPaid
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm hover:bg-emerald-700'
                : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100')
            }
          >
            <span
              className={
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ' +
                (fullyPaid ? 'border-white bg-white text-emerald-600' : 'border-emerald-400')
              }
            >
              {fullyPaid && <Check size={13} strokeWidth={3} />}
            </span>
            Оплачено полностью
            <span className={'ml-auto text-xs ' + (fullyPaid ? 'text-emerald-50' : 'text-emerald-700/70')}>
              {orderTotal.toLocaleString('ru-RU')} ₽
            </span>
          </button>
          {prepaidRecorded ? (
            <div>
              <p className={labelCls}>Внесённая предоплата, ₽</p>
              <input
                type="number"
                min={0}
                className={inputCls}
                value={form.prepaidAmount ?? 0}
                onChange={e => set({ prepaidAmount: Math.max(0, Number(e.target.value)) })}
              />
              <p className="text-xs mt-1 font-medium">
                {prepay.balanceDue < 0 ? (
                  <span className="text-red-600">
                    Переплата к возврату: {Math.abs(prepay.balanceDue).toLocaleString('ru-RU')} ₽
                  </span>
                ) : prepay.balanceDue === 0 ? (
                  <span className="text-emerald-700">Заказ оплачен полностью</span>
                ) : (
                  <span className="text-gray-600">
                    Останется доплатить: {prepay.balanceDue.toLocaleString('ru-RU')} ₽
                    <span className="text-gray-400"> (сумма заказа {orderTotal.toLocaleString('ru-RU')} ₽)</span>
                  </span>
                )}
              </p>
            </div>
          ) : (
            <p className="text-xs text-gray-500">
              {prepayAsked === prepay.prepaid
                ? `Пока не отмечено — считаем предоплату по счёту: ${prepay.prepaid.toLocaleString('ru-RU')} ₽.`
                : `Пока не отмечено — остаток считается как 50% от суммы заказа (${prepay.prepaid.toLocaleString('ru-RU')} ₽).`}
            </p>
          )}
        </div>
        </>
      ) : (
        <p className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-500">
          Доставку, оплату и стоимость по этому заказу ведёт Ozon. Суммы
          берутся из кабинета площадки, поэтому доставки, дизайна, срочности,
          скидки и предоплаты здесь нет.
        </p>
      )}

      <div>
        <p className={labelCls}>Примечание</p>
        <textarea rows={2} className={inputCls + ' resize-none'} value={form.note ?? ''}
          onChange={e => set({ note: e.target.value })} />
      </div>

      <div className="flex gap-2">
        <button onClick={onCancel}
          className="flex items-center gap-1 px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200">
          <X size={13} /> Отмена
        </button>
        <button onClick={onSave} disabled={isPending}
          className="flex items-center gap-1 px-4 py-2 text-sm text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-60">
          <Check size={13} /> {isPending ? 'Сохранение...' : 'Сохранить'}
        </button>
      </div>
    </div>
  );
}
