import type { ComponentType, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { EyesLayout, LayoutKind } from '../../api/eyesLayouts';
import type { EnumApprovalSide, ItemTshirt } from '../../types/index';

/** Что получает любой редактор макета из карточки заказа. */
export interface LayoutEditorProps {
  layout: EyesLayout;
  orderNumber: string;
  /** Папка и имя готового файла: номер заказа, который знает клиент. */
  output: { folder: string; name: string };
  /** Футболка, под которую макет; у макета без позиции её нет. */
  item: ItemTshirt | undefined;
  /** Кнопка «Запросить данные у клиента» — в шапку. */
  ask: ReactNode;
  onClose: () => void;
  /** Отдаёт готовую картинку на лист согласования. */
  onToApproval: (png: Blob) => Promise<void>;
}

/**
 * Дизайн, который собирает редактор: «Глаза», «Папа».
 *
 * Карточка заказа одна на все: список макетов, кнопки и лист согласования
 * общие, а отличия дизайна описаны здесь.
 */
export interface LayoutDesign {
  kind: LayoutKind;
  name: string;
  Icon: LucideIcon;
  /** Этот ли дизайн заказан — по артикулу площадки. */
  isOrdered: (item: ItemTshirt) => boolean;
  /** Строка в списке макетов: как назвать и чего не хватает. */
  describe: (layout: EyesLayout) => { title: string; lack: string | null };
  /** Обычная сторона печати. Другую берём, только если в заказе её нет. */
  side: EnumApprovalSide;
  sheet: { widthMm: number; heightMm: number };
  Editor: ComponentType<LayoutEditorProps>;
}
