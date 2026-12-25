import type { EnumPrintLocation, TshirtTemplate } from '../../types/index';
import {
  TEMPLATE_LABELS,
  TSHIRT_TEMPLATES,
  templateByArticle,
} from '../../utils/tshirt-template';

/** Где печатают этот принт; вместе с шаблоном ставится само. */
const PRINT_LOCATION: Record<TshirtTemplate, EnumPrintLocation> = {
  eyes: 'BACK',
  'papa-ru': 'FRONT',
  'papa-en': 'FRONT',
  custom: 'FRONT',
};

/** В обычном заказе пока только «Глаза»: остальное — принт клиента. */
const DIRECT_TEMPLATES: readonly TshirtTemplate[] = ['eyes'];

export interface TemplateChoice {
  template: TshirtTemplate | null;
  /** Нет, если шаблон сняли: сторону, выбранную раньше, не трогаем. */
  printLocation?: EnumPrintLocation;
}

/**
 * Шаблон принта у футболки.
 *
 * В заказе с площадки он уже выбран по артикулу, и менять его нужно, только
 * если покупатель заказал одно, а печатать просит другое. В обычном заказе
 * артикула нет — шаблон выбирает человек.
 *
 * Новый шаблон — строка в TSHIRT_TEMPLATES здесь (utils/tshirt-template.ts)
 * и на сервере (order-photo/tshirt-template.ts), сам макет — в LayoutsBlock.
 */
export function TemplateSelect({
  value,
  article,
  onChange,
  disabled,
  className,
  label = 'Шаблон',
}: {
  value: TshirtTemplate | null | undefined;
  /** Артикул площадки; у обычного заказа его нет. */
  article?: string | null;
  onChange: (choice: TemplateChoice) => void;
  disabled?: boolean;
  className?: string;
  /** Имя поля для чтения с экрана. */
  label?: string;
}) {
  const ordered = templateByArticle(article);
  return (
    <select
      aria-label={label}
      className={className}
      value={value ?? ordered ?? ''}
      disabled={disabled}
      onChange={(e) => {
        const chosen = TSHIRT_TEMPLATES.find((t) => t === e.target.value);
        if (chosen) {
          onChange({
            // Вернули то, что в артикуле, — ручной выбор больше не нужен.
            template: chosen === ordered ? null : chosen,
            printLocation: PRINT_LOCATION[chosen],
          });
        } else {
          onChange(
            article
              ? { template: null, printLocation: 'FRONT' }
              : { template: null },
          );
        }
      }}
    >
      {!ordered && (
        <option value="">
          {article ? 'Как в артикуле' : 'Без шаблона (принт клиента)'}
        </option>
      )}
      {(article ? TSHIRT_TEMPLATES : DIRECT_TEMPLATES).map((t) => (
        <option key={t} value={t}>
          {TEMPLATE_LABELS[t]}
          {t === ordered && ' — по артикулу'}
        </option>
      ))}
    </select>
  );
}
