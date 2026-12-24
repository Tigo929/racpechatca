import type { EnumPrintLocation, TshirtTemplate } from '../../types/index';

/**
 * Шаблоны принта для обычного заказа футболки. У заказа с площадки дизайн
 * виден по артикулу, а здесь его выбирает человек.
 *
 * Новый шаблон — строка здесь и в TSHIRT_TEMPLATES на сервере
 * (create-tshirt-item.dto.ts), сам макет — в LayoutsBlock.
 */
const TEMPLATES: {
  value: TshirtTemplate;
  label: string;
  /** Где печатают этот принт; вместе с шаблоном ставится само. */
  printLocation: EnumPrintLocation;
}[] = [{ value: 'eyes', label: 'Глаза', printLocation: 'BACK' }];

export interface TemplateChoice {
  template: TshirtTemplate | null;
  /** Нет, если шаблон сняли: сторону, выбранную раньше, не трогаем. */
  printLocation?: EnumPrintLocation;
}

export function TemplateSelect({
  value,
  onChange,
  disabled,
  className,
  label = 'Шаблон',
}: {
  value: TshirtTemplate | null | undefined;
  onChange: (choice: TemplateChoice) => void;
  disabled?: boolean;
  className?: string;
  /** Имя поля для чтения с экрана. */
  label?: string;
}) {
  return (
    <select
      aria-label={label}
      className={className}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => {
        const chosen = TEMPLATES.find((t) => t.value === e.target.value);
        onChange(
          chosen
            ? { template: chosen.value, printLocation: chosen.printLocation }
            : { template: null },
        );
      }}
    >
      <option value="">Без шаблона (принт клиента)</option>
      {TEMPLATES.map((t) => (
        <option key={t.value} value={t.value}>
          {t.label}
        </option>
      ))}
    </select>
  );
}
